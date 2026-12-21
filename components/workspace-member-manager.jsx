"use client";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { readResponsePayload } from "@/lib/client-api";
import { trackDatafastGoal } from "@/lib/client-analytics";

export function WorkspaceMemberManager({ workspace, canManageMembers, organizationMembers = [] }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const members = useMemo(() => workspace.currentMembers ?? workspace.members ?? [], [workspace.currentMembers, workspace.members]);
  const available = useMemo(() => organizationMembers.filter(member => (member.status === "active" || member.status === "invited") && !members.some(current => current.email === member.email)), [organizationMembers, members]);
  if (!canManageMembers) return null;

  async function change(method, memberEmail, role) {
    setBusy(true); setError(""); setMessage("");
    try {
      const response = await fetch("/api/workspace-members", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ workspaceSlug: workspace.slug, memberEmail, ...(role ? { role } : {}) }) });
      const result = await readResponsePayload(response);
      if (!response.ok) throw new Error(result.error || "Could not update workspace access.");
      if (method === "POST") {
        trackDatafastGoal("member_invited", { scope: "workspace", role: "member" });
        setMessage(result.inviteEmailWarning ? `Person added. Email delivery failed: ${result.inviteEmailWarning}` : "Person added to this workspace.");
      } else if (method === "DELETE") {
        trackDatafastGoal("member_removed", { scope: "workspace" }); setMessage("Person removed from this workspace.");
      } else setMessage("Role updated.");
      router.refresh();
    } catch (error) { setError(error.message); }
    finally { setBusy(false); }
  }

  return <section aria-label="Workspace people"><h2 className="text-lg font-semibold">Workspace people</h2><p className="mt-2 text-sm leading-6 text-base-content/60">Choose who can contribute here and who can read its knowledge.</p>
    <ul className="mt-4 divide-y divide-base-300">{members.map(member => {
      const orgAdmin = organizationMembers.some(person => person.email === member.email && person.role === "admin" && person.status === "active");
      return <li key={member.email} className="flex flex-wrap items-center justify-between gap-3 py-4"><div className="min-w-0"><p className="break-all text-sm font-medium">{member.name || member.email}</p>{member.name && <p className="mt-1 break-all text-xs text-base-content/50">{member.email}</p>}<p className="mt-1 text-xs text-base-content/50">{member.status === "invited" ? "Invited" : "Active"}</p></div><div className="flex items-center gap-2">{member.role === "owner" ? <span className="text-sm text-base-content/60">Owner</span> : <>{orgAdmin ? <span className="text-xs text-base-content/60">Organization admin</span> : <select aria-label={`Workspace role for ${member.email}`} className="select select-bordered select-sm" value={member.role === "admin" ? "admin" : "member"} disabled={busy || member.status !== "active"} onChange={event => change("PATCH", member.email, event.target.value)}><option value="member">Contributor</option><option value="admin">Admin</option></select>}<button type="button" className="btn btn-ghost btn-sm text-base-content/55" disabled={busy} onClick={() => change("DELETE", member.email)}>Remove</button></>}</div></li>;
    })}</ul>
    {available.length > 0 ? <form className="mt-5 flex flex-wrap gap-3" onSubmit={event => { event.preventDefault(); change("POST", new FormData(event.currentTarget).get("memberEmail")); }}><label className="min-w-0 flex-1"><span className="sr-only">Organization person to add</span><select name="memberEmail" className="select select-bordered w-full" disabled={busy}>{available.map(member => <option key={member.email} value={member.email}>{member.name || member.email}</option>)}</select></label><button className="btn btn-primary" disabled={busy}>{busy ? "Saving…" : "Add person"}</button></form> : <p className="mt-4 text-xs text-base-content/50">Invite people to the organization to add them here.</p>}
    {error && <p role="alert" className="mt-4 text-sm text-error">{error}</p>}{message && <p role="status" className="mt-4 text-sm">{message}</p>}
  </section>;
}
