"use client";
import { useState } from "react";
import { readResponsePayload } from "@/lib/client-api";
import { trackDatafastGoal } from "@/lib/client-analytics";

export function AuthEntryPanel({ mode = "hero", redirectTo = "/dashboard" }) {
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const source = mode === "compact" ? "dashboard_sidebar" : "hero_panel";
  async function signIn(event) {
    event.preventDefault(); setError(""); setStatus(""); setBusy(true);
    trackDatafastGoal("auth_started", { method: "email_magic_link", source });
    try {
      const response = await fetch("/api/auth/email-signin", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: email.trim(), redirectTo }) });
      const result = await readResponsePayload(response);
      if (!response.ok) throw new Error(result.error || "Could not send your sign-in link.");
      trackDatafastGoal("auth_link_sent", { method: "email_magic_link", source });
      setStatus(`Check ${email.trim()} for your sign-in link. You can close this page once it arrives.`);
    } catch (error) {
      trackDatafastGoal("auth_failed", { method: "email_magic_link", source });
      setError(error.message);
    } finally { setBusy(false); }
  }
  return <div className="space-y-4">
    {mode !== "compact" && <div><h2 className="text-xl font-semibold">Sign in to Collato</h2><p className="mt-2 text-sm leading-7 text-base-content/60">Use your invited email to join your team, or get started with your own organization.</p></div>}
    <form onSubmit={signIn} className="space-y-3"><label className="block text-sm font-medium">Email<input type="email" autoComplete="email" required maxLength={254} value={email} onChange={event => setEmail(event.target.value)} className="input input-bordered mt-2 w-full" placeholder="you@company.com" disabled={busy} /></label><button className="btn btn-primary w-full" disabled={busy || !email.trim()}>{busy ? "Sending link…" : "Email me a sign-in link"}</button></form>
    {status && <p role="status" className="notice-success text-sm leading-6">{status}</p>}{error && <p role="alert" className="text-sm leading-6 text-error">{error}</p>}
  </div>;
}
