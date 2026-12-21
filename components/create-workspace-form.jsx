"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { readResponsePayload } from "@/lib/client-api";
import { trackDatafastGoal } from "@/lib/client-analytics";

export function CreateWorkspaceForm({ isAuthenticated, canCreateWorkspaces, organizationName, organizationSlug }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const enabled = isAuthenticated && canCreateWorkspaces;
  async function create(event) {
    event.preventDefault(); setBusy(true); setError("");
    trackDatafastGoal("workspace_create_started", { source: "workspace_create", has_description: description.trim() ? "yes" : "no", has_invites: "no" });
    try {
      const response = await fetch("/api/workspaces", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, description, organizationSlug, memberEmails: [] }) });
      const result = await readResponsePayload(response);
      if (!response.ok) throw new Error(result.error || "Could not create workspace.");
      trackDatafastGoal("workspace_created", { source: "workspace_create", has_description: description.trim() ? "yes" : "no", has_invites: "no" });
      router.push(result.slug ? `/dashboard/${encodeURIComponent(result.slug)}/knowledge` : `/dashboard/organization?org=${encodeURIComponent(organizationSlug)}`);
      router.refresh();
    } catch (error) {
      setError(error.message); setBusy(false);
      trackDatafastGoal("workspace_create_failed", { source: "workspace_create", stage: "workspace" });
    }
  }
  return <form onSubmit={create} className="space-y-5">
    <label className="block text-sm font-medium">Workspace name<input autoFocus required maxLength={160} value={name} onChange={event => setName(event.target.value)} disabled={!enabled || busy} className="input input-bordered mt-2 w-full" placeholder="e.g. Riverside project" /></label>
    <label className="block text-sm font-medium">What happens here? <span className="font-normal text-base-content/45">Optional</span><textarea value={description} onChange={event => setDescription(event.target.value)} disabled={!enabled || busy} rows={3} maxLength={3000} className="textarea textarea-bordered mt-2 w-full" placeholder="Project, location, team or work that belongs in this workspace." /><span className="mt-2 block text-xs font-normal leading-6 text-base-content/55">A short description helps Collato place updates in the right workspace.</span></label>
    <p className="text-xs text-base-content/50">In {organizationName}. You can add people after creating it.</p>
    {error && <p role="alert" className="text-sm text-error">{error}</p>}
    <button className="btn btn-primary" disabled={!enabled || busy || !name.trim()}>{busy ? "Creating…" : "Create workspace"}</button>
  </form>;
}
