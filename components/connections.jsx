"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { checkDeployment } from "@/lib/mcp/deployment-check";

const labels = { "collato:read": "Read personal board", "collato:write": "Update personal board", "collato:reports": "Read team reports" };
const names = { whatsapp: "WhatsApp", telegram: "Telegram" };
const trialPrompt = "@Collato, I’ve started fixing mobile checkout for my shop. Track that and show my Kanban board.";

function CopyButton({ value, children }) {
  const [message, setMessage] = useState("");
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(""), 3000);
    return () => clearTimeout(timer);
  }, [message]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setMessage("Copied");
    } catch { setMessage("Select and copy manually"); }
  }
  return <button type="button" className="btn btn-sm" onClick={copy} aria-live="polite">{message || children}</button>;
}

function ConnectionCheck({ endpoint }) {
  const [origin, setOrigin] = useState("");
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState(null);
  useEffect(() => setOrigin(window.location.origin), []);
  const mismatch = origin && endpoint !== origin + "/api/mcp";

  async function check() {
    if (!origin || mismatch || checking) return;
    setChecking(true);
    setResult(null);
    try {
      const { ok, local, checks } = await checkDeployment(origin);
      const errors = [...new Set(checks.map(item => item.error).filter(Boolean))];
      setResult({ ok, local, errors });
    } catch {
      setResult({ ok: false, errors: ["Couldn’t check the public endpoints. Confirm the MCP URL and try again."] });
    } finally { setChecking(false); }
  }

  return <div className="py-5">
    {mismatch ? (
      <p className="text-sm leading-6 text-base-content/80" role="status">This page and the MCP URL use different origins. Open Connections on the domain shown above to run the check.</p>
    ) : (
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="btn btn-outline btn-sm" onClick={check} disabled={!origin || checking}>
          {checking ? "Checking…" : "Check connection"}
        </button>
        <p className="min-w-0 flex-1 basis-52 text-xs leading-5 text-base-content/70">Checks public OAuth discovery and the MCP sign-in challenge without using your session.</p>
      </div>
    )}
    <div role="status" aria-live="polite" className="break-words leading-6">
      {result?.ok && <p className="mt-3 text-primary">{result.local
        ? "Local checks passed. ChatGPT needs a public HTTPS URL."
        : "Public discovery passed. Sign in through your assistant and try an update to verify board access."}</p>}
      {result?.errors.map(error => <p key={error} className="mt-3 text-error">{error}</p>)}
    </div>
    <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-semibold">Try it in ChatGPT</h3>
      <CopyButton value={trialPrompt}>Copy prompt</CopyButton>
    </div>
    <p className="mt-2 select-all leading-6">{trialPrompt}</p>
    <p className="mt-2 text-xs leading-5 text-base-content/70">Replace the example with your own task. Sending it saves a real update to your personal board.</p>
  </div>;
}

export function Connections({ assistants, channels, endpoint, account }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState(null);
  const [zone, setZone] = useState("");
  useEffect(() => setZone(Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"), []);

  async function change(input, name) {
    setPending(true);
    setStatus(null);
    try {
      const response = await fetch("/api/dashboard/connections", {
        method: "POST", headers: { "Content-Type": "application/json", "x-collato-account": account },
        body: JSON.stringify(input)
      });
      const result = await response.json();
      if (!response.ok || !result.ok) throw new Error(result.error || "Couldn’t update this connection.");
      setStatus({ text: name + (input.action === "connect" ? " connected. Send a direct text message to log your first update." : " disconnected. Your saved updates are still on your board.") });
      router.refresh();
    } catch (error) { setStatus({ error: true, text: error.message }); }
    finally { setPending(false); }
  }

  const disconnect = (provider, name, id) => (
    <button type="button" disabled={pending} aria-label={"Disconnect " + name} className="btn btn-outline btn-sm"
      onClick={() => change({ action: "disconnect", provider, id }, name)}>Disconnect</button>
  );
  return <>
    {status && <p role="status" className={"sticky top-3 z-10 mt-5 rounded-xl border bg-base-100 p-3 text-sm shadow-sm " + (status.error ? "border-error text-error" : "border-base-300 text-primary")}>{status.text}</p>}
    <section className="mt-8">
      <h2 className="text-xl font-semibold">AI assistants</h2>
      <div className="simple-panel mt-3 divide-y divide-base-300 px-5 text-sm">
        {assistants.map(item => (
          <div key={item.id} className="flex flex-wrap items-center justify-between gap-3 py-4">
            <div className="min-w-0 flex-1 basis-56">
              <p className="break-words font-semibold">{item.name}</p>
              <p className="mt-1 text-base-content/70">{item.scopes.map(scope => labels[scope]).filter(Boolean).join(" · ")}</p>
              <p className="mt-1 text-xs text-base-content/60">Expires {item.expiresAt.slice(0, 10)}</p>
            </div>
            {disconnect("assistant", item.name, item.id)}
          </div>
        ))}
        <div className="py-5">
          {endpoint ? <>
            <p className="leading-6">Add this MCP URL in ChatGPT, Claude or another approved assistant. Choose OAuth, sign in to Collato and review the permissions.</p>
            <div className="mt-3 flex items-center gap-3 rounded-xl bg-base-200 px-3 py-2">
              <code className="min-w-0 flex-1 select-all break-all text-xs">{endpoint}</code>
              <CopyButton value={endpoint}>Copy URL</CopyButton>
            </div>
            <p className="mt-3 text-xs leading-5 text-base-content/65">Organization owners can grant separate read access for team reports.</p>
          </> : <p>Assistant connections are unavailable on this deployment.</p>}
        </div>
        {endpoint && <ConnectionCheck key={endpoint} endpoint={endpoint} />}
      </div>
    </section>
    <section className="mt-8">
      <h2 className="text-xl font-semibold">Messaging</h2>
      <p className="mt-2 text-sm leading-6 text-base-content/75">Once linked, direct text messages to the Collato bot are saved and analyzed for tasks and events. Send STOP to disconnect.</p>
      <div className="simple-panel mt-3 divide-y divide-base-300 px-5 text-sm">
        {channels.map(({ provider, href, linkedAt, timeZone }) => (
          <div className="py-5" key={provider}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="font-semibold">{names[provider]}</h3>
              {linkedAt ? disconnect(provider, names[provider]) : href
                ? <a href={href} className="font-medium text-primary hover:underline" rel="noopener noreferrer" target="_blank">Open {names[provider]} <svg className="inline-block" width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M4 12 12 4M5 4h7v7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg></a>
                : <span className="text-xs text-base-content/60">Not configured</span>}
            </div>
            {linkedAt ? <p className="mt-2 text-base-content/70">Connected · {timeZone}{!href && " · Currently unavailable"}</p> : href && <>
              <p className="mt-3 leading-6 text-base-content/75">Send <strong>CONNECT</strong> to the bot, then paste its code here within 10 minutes. Only use a code from your own chat.</p>
              <form className="mt-3 flex flex-wrap gap-2" onSubmit={event => {
                event.preventDefault();
                const code = new FormData(event.currentTarget).get("code").trim();
                change({ action: "connect", provider, code, timeZone: zone }, names[provider]);
              }}>
                <input aria-label={names[provider] + " connection code"} name="code" className="input input-bordered h-10 min-w-0 flex-1 basis-52 text-sm"
                  placeholder="Connection code" autoComplete="off" autoCapitalize="none" spellCheck={false} required maxLength={40} />
                <button className="btn btn-primary h-10 min-h-0" disabled={pending || !zone}>Link {names[provider]}</button>
              </form>
              <p className="mt-2 text-xs text-base-content/65">Updates use your current time zone{zone && " · " + zone}</p>
            </>}
          </div>
        ))}
      </div>
    </section>
  </>;
}
