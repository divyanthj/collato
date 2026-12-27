"use client";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { buildEvidenceFeed, filterEvidenceFeed } from "@/lib/evidence-utils";
import { trackDatafastGoal } from "@/lib/client-analytics";

export function EvidenceFeed({ workspace, files = [], updates = [], canReview, canManageAiPrivacy }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState("all");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [uploadOpen, setUploadOpen] = useState(false);
  const items = useMemo(() => filterEvidenceFeed(buildEvidenceFeed(files, updates), { query, kind }), [files, updates, query, kind]);

  async function review(item, summary) {
    setBusy(true); setMessage("");
    try {
      const response = await fetch("/api/workspace-evidence", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ workspaceSlug: workspace.slug, id: item.id, kind: item.kind, summary }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not save the interpretation.");
      trackDatafastGoal("evidence_reviewed", { source: "evidence", action: "accept" });
      router.refresh(); setMessage("Interpretation saved. The original is unchanged.");
    } catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  }

  async function upload(event) {
    event.preventDefault();
    const input = event.currentTarget.elements.namedItem("files");
    const selected = Array.from(input.files || []);
    if (!selected.length) return;
    setBusy(true); setMessage("");
    const failures = [];
    let saved = 0;
    for (const file of selected) {
      try {
        const data = new FormData();
        data.append("workspaceSlug", workspace.slug); data.append("file", file); data.append("manualNotes", "");
        const response = await fetch("/api/workspace-files", { method: "POST", body: data });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Upload failed");
        saved += 1;
        trackDatafastGoal("evidence_saved", { source: "evidence", input_method: "file_upload" });
      } catch (error) { failures.push(`${file.name}: ${error.message}`); }
    }
    input.value = "";
    setMessage(`${saved} file${saved === 1 ? "" : "s"} saved.${failures.length ? ` ${failures.join("; ")} Choose the failed files to try again.` : ""}`);
    router.refresh(); setBusy(false);
  }

  async function togglePrivacy(item) {
    setBusy(true); setMessage("");
    try {
      const response = await fetch(`/api/${item.kind === "file" ? "workspace-files" : "workspace-updates"}/${item.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ workspaceSlug: workspace.slug, aiPrivate: !item.aiPrivate }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not update AI access.");
      trackDatafastGoal("ai_privacy_changed", { scope: item.kind, ai_private: item.aiPrivate ? "no" : "yes" });
      router.refresh(); setMessage("AI access updated.");
    } catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  }

  return <section className="mt-10" aria-label="Workspace knowledge">
    <div className="flex flex-wrap items-center gap-3">
      <label className="relative min-w-0 flex-1"><span className="sr-only">Search knowledge</span><input className="input input-bordered w-full" placeholder="Search this workspace" value={query} onChange={event => setQuery(event.target.value)} /></label>
      {!workspace.isPersonal && <select aria-label="Knowledge type" className="select select-bordered" value={kind} onChange={event => setKind(event.target.value)}><option value="all">Everything</option><option value="update">Updates</option><option value="file">Files</option></select>}
      {!workspace.isPersonal && <button type="button" className="btn btn-outline" aria-expanded={uploadOpen} onClick={() => setUploadOpen(!uploadOpen)}>Add files</button>}
    </div>
    {uploadOpen && <form onSubmit={upload} className="glass-panel mt-4 rounded-2xl p-5"><label className="block text-sm font-medium">Reference files<input type="file" name="files" multiple required disabled={busy} className="mt-3 block w-full text-sm" /></label><p className="mt-3 text-xs leading-6 text-base-content/60">Add documents or images to this workspace. New field updates belong on the record screen.</p><button className="btn btn-primary btn-sm mt-4" disabled={busy}>{busy ? "Saving…" : "Save files"}</button></form>}
    {message && <p role="status" className="mt-4 text-sm leading-6">{message}</p>}
    <p className="mt-4 text-xs text-base-content/50">{items.length} shown from the latest {!workspace.isPersonal && <>{files.length} files and </>}{updates.length} updates.</p>
    <div className="mt-5 space-y-4">
      {items.map(item => <article id={item.anchor} key={`${item.kind}:${item.id}`} className="glass-panel rounded-2xl p-5 sm:p-6">
        <div className="flex items-start justify-between gap-4"><h2 className="min-w-0 break-words font-medium leading-6">{item.kind === "file" ? item.title : item.summary || item.title}</h2><span className="shrink-0 text-xs text-base-content/45">{item.kind === "file" ? "File" : item.inputMethod === "voice" ? "Voice" : item.inputMethod === "chatgpt" ? "ChatGPT" : "Update"}</span></div>
        <p className="mt-2 text-xs text-base-content/50">{item.contributor || "Team member"} · {new Date(item.date).toLocaleDateString("en-GB")}{item.aiPrivate ? " · AI excluded" : ""}</p>
        {item.kind === "file" && <p className="mt-4 whitespace-pre-wrap break-words text-sm leading-7 text-base-content/75">{item.summary}</p>}
        {item.structured?.keyPoints?.length > 0 && <ul className="mt-4 list-inside list-disc space-y-2 text-sm leading-6 text-base-content/75">{item.structured.keyPoints.map((point, index) => <li key={index}>{point}</li>)}</ul>}
        <details className="mt-4 border-t border-base-300 pt-3 text-sm"><summary className="cursor-pointer text-base-content/60">View original</summary><p className="mt-3 whitespace-pre-wrap break-words leading-7">{item.originalText || item.text || "Original file available below."}</p>{item.kind === "file" && <a className="link mt-3 inline-block" href={`/api/workspace-files/${item.id}/download`}>Download original file</a>}{item.externalProvider === "sharepoint" && item.externalWebUrl?.startsWith("https://") && <a className="link ml-4 inline-block" href={item.externalWebUrl} target="_blank" rel="noreferrer">Open in SharePoint</a>}</details>
        {canReview && <details className="mt-3 text-sm"><summary className="cursor-pointer text-base-content/60">{item.reviewState === "needs_review" ? "Review AI interpretation" : "Edit interpretation"}</summary><form className="mt-3" onSubmit={event => { event.preventDefault(); review(item, new FormData(event.currentTarget).get("summary")); }}><label className="block text-sm">{item.kind === "file" ? "Extracted source text" : "Summary"}<textarea name="summary" defaultValue={item.kind === "file" ? item.text : item.summary} required maxLength={item.kind === "file" ? 30000 : 4000} rows={4} className="textarea textarea-bordered mt-2 w-full" /></label><button className="btn btn-sm mt-3" disabled={busy}>Save interpretation</button></form></details>}
        {canManageAiPrivacy && <details className="mt-3 text-sm"><summary className="cursor-pointer text-base-content/60">AI access</summary><button type="button" className="btn btn-xs btn-outline mt-3" disabled={busy} onClick={() => togglePrivacy(item)}>{item.aiPrivate ? "Allow AI access" : "Exclude from AI"}</button></details>}
        {item.reviewState === "reviewed" && <p className="mt-3 text-xs text-base-content/45">Reviewed</p>}
      </article>)}
      {!items.length && <div className="rounded-2xl border border-dashed border-base-300 px-5 py-14 text-center text-sm text-base-content/60">{query ? "No matching knowledge in the loaded items." : workspace.isPersonal ? "Updates you save in ChatGPT will appear here." : "Team updates and reference files will appear here."}</div>}
    </div>
  </section>;
}
