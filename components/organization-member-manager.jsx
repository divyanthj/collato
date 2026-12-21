"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { readResponsePayload } from "@/lib/client-api";
import { trackDatafastGoal } from "@/lib/client-analytics";

export function OrganizationMemberManager({ organization, canManageMembers }) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("member");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const members = organization.currentMembers ?? organization.members ?? [];
  if (!canManageMembers) return null;

  async function change(method, memberEmail, nextRole) {
    setBusy(true); setError(""); setMessage("");
    try {
      const response = await fetch("/api/organization-members", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ organizationSlug: organization.slug, memberEmail, ...(nextRole ? { role: nextRole } : {}) }) });
      const result = await readResponsePayload(response);
      if (!response.ok) throw new Error(result.error || "Could not update this person.");
      if (method === "POST") {
        setEmail(""); setRole("member");
        setMessage(result.inviteEmailWarning ? `Invitation saved. Email delivery failed: ${result.inviteEmailWarning}` : "Invitation sent.");
        trackDatafastGoal("member_invited", { scope: "organization", role: nextRole });
      } else if (method === "DELETE") {
        setMessage("Person removed."); trackDatafastGoal("member_removed", { scope: "organization" });
      } else setMessage("Role updated.");
      router.refresh();
    } catch (error) { setError(error.message); }
    finally { setBusy(false); }
  }

  return <section aria-label="Organization people">
    <div className="mb-6"><h2 className="text-xl font-semibold">People</h2><p className="mt-2 text-sm leading-6 text-base-content/60">Admins can read knowledge. Contributors only send updates. Add people to the workspaces they need below.</p></div>
    <form onSubmit={event => { event.preventDefault(); change("POST", email, role); }} className="flex flex-wrap items-end gap-3">
      <label className="min-w-0 flex-1 text-sm">Email<input type="email" required maxLength={254} value={email} onChange={event => setEmail(event.target.value)} placeholder="teammate@company.com" disabled={busy} className="input input-bordered mt-2 w-full" /></label>
      <label className="text-sm">Role<select value={role} onChange={event => setRole(event.target.value)} disabled={busy} className="select select-bordered mt-2 block"><option value="member">Contributor</option><option value="admin">Admin</option></select></label>
      <button className="btn btn-primary" disabled={busy || !email.trim()}>{busy ? "Saving…" : "Invite person"}</button>
    </form>
    {error && <p role="alert" className="mt-4 text-sm text-error">{error}</p>}{message && <p role="status" className="mt-4 text-sm">{message}</p>}
    <ul className="mt-6 divide-y divide-base-300">{members.map(member => <li key={member.email} className="flex flex-wrap items-center justify-between gap-3 py-4"><div className="min-w-0"><p className="break-all text-sm font-medium">{member.email}</p><p className="mt-1 text-xs text-base-content/50">{member.status === "invited" ? "Invited" : "Active"}</p></div><div className="flex items-center gap-2">{member.role === "owner" ? <span className="text-sm text-base-content/60">Owner</span> : <><select aria-label={`Role for ${member.email}`} className="select select-bordered select-sm" value={member.role === "admin" ? "admin" : "member"} disabled={busy || member.status !== "active"} onChange={event => change("PATCH", member.email, event.target.value)}><option value="member">Contributor</option><option value="admin">Admin</option></select><button type="button" className="btn btn-ghost btn-sm text-base-content/55" disabled={busy} onClick={() => change("DELETE", member.email)}>Remove</button></>}</div></li>)}</ul>
  </section>;
}
