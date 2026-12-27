"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { readResponsePayload } from "@/lib/client-api";

const emptyData = { jobs: [], reviews: [], artifacts: [], settings: { enabled: true } };
const activeStates = new Set(["queued", "running", "retrying"]);
const stateLabels = { queued: "Queued", running: "Working", retrying: "Retrying", succeeded: "Completed", failed: "Failed", blocked: "Needs attention", needs_review: "Needs review" };
function idOf(item) { return String(item?.id || item?._id || ""); }
function dateLabel(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleString("en-GB", { timeZone: "UTC", dateStyle: "medium", timeStyle: "short" }) + " UTC";
}
function textFor(value) {
  if (typeof value === "string") return value;
  if (value == null) return "";
  if (typeof value === "object") {
    if (value.message || value.summary) return String(value.message || value.summary);
    const effectLabels = { task_created: "Ticket created", task_updated: "Ticket updated", existing_task: "Existing ticket retained", report_generated: "Report draft generated", schedule_updated: "Report schedule updated", knowledge_note_saved: "Knowledge note saved", artifact_created: "Output saved", review_requested: "Review requested" };
    if (effectLabels[value.kind]) return `${effectLabels[value.kind]}${value.title || value.question ? `: ${value.title || value.question}` : ""}${value.status ? ` · ${String(value.status).replaceAll("_", " ")}` : ""}`;
    return String(value.title || value.label || value.description || value.action || value.type || JSON.stringify(value));
  }
  return String(value);
}
function safeHref(href, workspaceSlug) {
  if (typeof href !== "string") return undefined;
  const base = `/dashboard/${encodeURIComponent(workspaceSlug)}`;
  if (href === base || href.startsWith(`${base}/`) || href.startsWith(`${base}#`)) return href;
  if (/^\/api\/workspace-files\/[a-f\d]{24}\/download(?:\?download=1)?$/i.test(href)) return href;
  if (/^\/api\/workspace-reports\/[a-f\d]{24}\/export\?format=(pdf|docx)$/i.test(href)) return href;
  return undefined;
}
function MarkdownContent({ text, workspaceSlug }) {
  return <div className="break-words text-sm leading-7 [&_h1]:mb-3 [&_h1]:mt-5 [&_h1]:text-xl [&_h2]:mb-2 [&_h2]:mt-4 [&_h2]:text-lg [&_h3]:mb-2 [&_h3]:mt-4 [&_h3]:font-semibold [&_p]:my-3 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5 [&_pre]:overflow-x-auto [&_pre]:rounded-xl [&_pre]:bg-base-200 [&_pre]:p-4 [&_table]:block [&_table]:overflow-x-auto [&_td]:border [&_td]:border-base-300 [&_td]:p-2 [&_th]:border [&_th]:border-base-300 [&_th]:p-2">
    <ReactMarkdown remarkPlugins={[remarkGfm]} components={{
      // Generated images must not fetch third-party URLs containing workspace data.
      img: ({ alt }) => <span className="text-base-content/55">{alt || "Image"}</span>,
      a: ({ href, children }) => { const destination = safeHref(href, workspaceSlug); return destination ? <a className="text-primary underline underline-offset-4" href={destination}>{children}</a> : <span>{children}</span>; }
    }}>{String(text || "")}</ReactMarkdown>
  </div>;
}
function downloadArtifact(artifact) {
  const json = artifact.format === "json";
  const filename = String(artifact.title || "workspace-output").replace(/[^a-zA-Z0-9 _-]/g, "").trim().slice(0, 100) || "workspace-output";
  const url = URL.createObjectURL(new Blob([String(artifact.content || "")], { type: json ? "application/json;charset=utf-8" : "text/markdown;charset=utf-8" }));
  const link = document.createElement("a"); link.href = url; link.download = `${filename}.${json ? "json" : "md"}`; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function ReviewCard({ item, workspaceBase, answer, setAnswer, busy, submit }) {
  const reviewId = idOf(item);
  const proposal = item.proposal || item.proposed;
  const needsAnswer = proposal?.action === "clarify" || item.kind === "clarification";
  const applying = item.state === "applying" && (!item.reviewLeaseUntil || new Date(item.reviewLeaseUntil) > new Date());
  const fields = proposal ? [
    ["Action", { create: "Create ticket", update: "Update ticket", clarify: "Clarify the intended action" }[proposal.action] || proposal.action],
    ["Title", proposal.title], ["Status", { open: "Open", in_progress: "In progress", done: "Done" }[proposal.status] || proposal.status],
    ["Assignee", proposal.assigneeEmail], ["Due date", proposal.dueDate]
  ].filter(([, value]) => value) : [];
  return <article className="simple-panel p-5">
    <h3 className="font-semibold">{item.question || "Review this proposed change"}</h3>
    {item.reason && <p className="mt-2 text-sm leading-7 text-base-content/65">{item.reason}</p>}
    {fields.length > 0 && <dl className="mt-4 grid gap-x-6 gap-y-3 rounded-xl bg-base-200 p-4 text-sm sm:grid-cols-2">{fields.map(([label, value]) => <div key={label}><dt className="text-xs text-base-content/55">{label}</dt><dd className="mt-1 break-words font-medium">{value}</dd></div>)}</dl>}
    {proposal?.description && <p className="mt-3 whitespace-pre-wrap break-words text-sm leading-7 text-base-content/75">{proposal.description}</p>}
    {proposal?.evidenceQuote && <blockquote className="mt-4 border-l-2 border-primary/30 pl-4 text-sm leading-7 text-base-content/65">“{proposal.evidenceQuote}”</blockquote>}
    {item.sourceUpdateId && <Link className="mt-3 inline-block text-xs text-primary underline underline-offset-4" href={`${workspaceBase}/knowledge#evidence-update-${encodeURIComponent(item.sourceUpdateId)}`}>{item.sourceLabel || "View source update"}</Link>}
    <label className="mt-4 block text-xs font-medium" htmlFor={`review-${reviewId}`}>Your clarification <span className="font-normal text-base-content/50">{needsAnswer ? "(required)" : "(optional)"}</span></label>
    <textarea id={`review-${reviewId}`} className="textarea textarea-bordered mt-2 w-full text-sm" rows={2} maxLength={4000} value={answer} onChange={event => setAnswer(event.target.value)} placeholder="Add the missing detail or explain the correct action." disabled={Boolean(busy) || applying} />
    {applying ? <p className="mt-3 text-sm text-base-content/60" role="status">This review is being applied…</p> : <div className="mt-3 flex flex-wrap gap-2"><button type="button" className="btn btn-primary btn-sm" disabled={Boolean(busy) || needsAnswer && !answer.trim()} onClick={() => submit(item, "approve")}>{busy === `review:${reviewId}` ? "Submitting…" : needsAnswer ? "Save clarification" : "Confirm and apply"}</button><button type="button" className="btn btn-ghost btn-sm" disabled={Boolean(busy)} onClick={() => submit(item, "dismiss")}>Dismiss</button></div>}
  </article>;
}

export function AutomationWorkbench({ workspace }) {
  const [data, setData] = useState(emptyData);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [draft, setDraft] = useState("");
  const [submission, setSubmission] = useState(null);
  const [answers, setAnswers] = useState({});
  const mounted = useRef(false);
  const refreshing = useRef(false);
  const base = `/dashboard/${encodeURIComponent(workspace.slug)}`;
  const enabled = data.settings?.enabled !== false;
  const hasActiveJobs = data.jobs.some(job => activeStates.has(job.state)) || data.reviews.some(item => item.state === "applying");

  const load = useCallback(async ({ quiet = false } = {}) => {
    if (refreshing.current) return;
    refreshing.current = true;
    try {
      const response = await fetch(`/api/workspace-automation?workspaceSlug=${encodeURIComponent(workspace.slug)}`, { cache: "no-store" });
      const result = await readResponsePayload(response);
      if (!response.ok) throw new Error(result.error || "Could not load the workbench.");
      if (mounted.current) {
        setData({ ...emptyData, ...result, jobs: result.jobs || [], reviews: result.reviews || [], artifacts: result.artifacts || [] });
        if (!quiet) setError("");
      }
    } catch (failure) { if (mounted.current) setError(failure.message || "Could not load the workbench."); }
    finally { refreshing.current = false; if (mounted.current) setLoading(false); }
  }, [workspace.slug]);

  useEffect(() => {
    mounted.current = true; setData(emptyData); setLoading(true); setDraft(""); setSubmission(null); setAnswers({});
    void load();
    const refreshVisible = () => { if (document.visibilityState === "visible") void load({ quiet: true }); };
    document.addEventListener("visibilitychange", refreshVisible);
    return () => { mounted.current = false; document.removeEventListener("visibilitychange", refreshVisible); };
  }, [load]);
  useEffect(() => {
    if (!hasActiveJobs) return;
    const timer = setInterval(() => void load({ quiet: true }), 4000);
    return () => clearInterval(timer);
  }, [hasActiveJobs, load]);

  async function mutate(action, payload = {}, busyKey = action) {
    if (busy) return null;
    setBusy(busyKey); setError(""); setMessage("");
    try {
      const response = await fetch("/api/workspace-automation", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ workspaceSlug: workspace.slug, action, ...payload }) });
      const result = await readResponsePayload(response);
      if (!response.ok) {
        const failure = new Error(result.error || "Could not complete that action."); failure.status = response.status; throw failure;
      }
      await load();
      return result;
    } catch (failure) { setError(failure.message || "Could not complete that action."); throw failure; }
    finally { setBusy(""); }
  }
  async function ask(event) {
    event.preventDefault();
    if (!draft.trim() && !submission) return;
    const request = submission || { message: draft.trim(), requestKey: crypto.randomUUID() };
    setSubmission(request);
    try {
      const result = await mutate("ask", request, "ask");
      if (!result) return;
      setSubmission(null); setDraft("");
      setMessage(result.job?.state === "succeeded" ? "Your request is complete. The result is below." : "Request queued. Its status and results appear below.");
    } catch (failure) {
      // Preserve the exact retry key after a lost response. A rejected request
      // can be edited; an unknown network outcome must not produce duplicates.
      if ([400, 403, 404].includes(failure.status)) setSubmission(null);
    }
  }
  async function run() {
    try { const result = await mutate("run"); if (result) setMessage("Processing finished for this run. Check each job’s status below."); } catch { /* Error shown by mutate. */ }
  }
  async function retry(job) {
    try { const result = await mutate("retry", { jobId: idOf(job) }, `retry:${idOf(job)}`); if (result) setMessage("Job queued for another attempt."); } catch { /* Error shown by mutate. */ }
  }
  async function setEnabled() {
    try { const result = await mutate("settings", { enabled: !enabled }, "settings"); if (result) setMessage(enabled ? "Automatic processing paused. New evidence stays saved." : "Automatic processing enabled."); } catch { /* Error shown by mutate. */ }
  }
  async function review(item, decision) {
    const reviewId = idOf(item);
    try {
      const result = await mutate("review", { reviewId, decision, answer: answers[reviewId] || "" }, `review:${reviewId}`);
      if (result) { setAnswers(current => { const next = { ...current }; delete next[reviewId]; return next; }); setMessage(decision === "approve" ? "Review submitted. Check the resulting work below." : "Suggestion dismissed."); }
    } catch { /* Error shown by mutate. */ }
  }

  return <div className="mt-7 space-y-6">
    {!workspace.isPersonal && <section className="simple-panel p-5 sm:p-6" aria-label="Ask Collato to do work">
      <div className="flex flex-wrap items-start justify-between gap-4"><div><h2 className="text-xl font-semibold">What do you need?</h2><p className="mt-2 max-w-2xl text-sm leading-7 text-base-content/65">Ask for a grounded answer, an action plan, ticket changes, a report draft, or a saved brief. Actions stay inside this workspace.</p></div><Link href={`${base}/chat`} className="text-xs font-medium text-primary underline underline-offset-4">Evidence Q&amp;A</Link></div>
      <form onSubmit={ask} className="mt-5"><label htmlFor="automation-request" className="sr-only">Ask the AI to do work</label><textarea id="automation-request" className="textarea textarea-bordered min-h-28 w-full text-sm leading-7" maxLength={12000} placeholder="For example: Review this week’s updates, create tasks for the unresolved blockers, and save a short handover brief." value={draft} onChange={event => setDraft(event.target.value)} disabled={loading || Boolean(busy) || Boolean(submission)} /><div className="mt-3 flex flex-wrap items-center justify-between gap-3"><p className="max-w-xl text-xs leading-6 text-base-content/55">Collato can read evidence, update tasks, draft reports, save notes and create workspace outputs. It does not send messages or operate external services.</p><button className="btn btn-primary btn-sm" disabled={loading || Boolean(busy) || (!draft.trim() && !submission) || !enabled}>{busy === "ask" ? "Queuing…" : submission ? "Retry request" : "Ask Collato"}</button></div></form>
    </section>}

    <section className="simple-panel p-5 sm:p-6" aria-label="Automation controls"><div className="flex flex-wrap items-start justify-between gap-4"><div><h2 className="text-lg font-semibold">Automatic work</h2><p className="mt-2 text-sm leading-7 text-base-content/65">{enabled ? "New field updates can create and update tickets. Uncertain changes wait for your review." : "Automatic processing is paused. Captured evidence is still retained."}</p><p className="mt-1 text-xs leading-6 text-base-content/55">Queued work runs on the configured schedule. You can process it now without waiting.</p></div><div className="flex flex-wrap gap-2"><button type="button" className="btn btn-outline btn-sm" disabled={loading || Boolean(busy)} onClick={setEnabled}>{busy === "settings" ? "Saving…" : enabled ? "Pause automation" : "Enable automation"}</button><button type="button" className="btn btn-primary btn-sm" disabled={loading || Boolean(busy) || !enabled} onClick={run}>{busy === "run" ? "Processing…" : "Run queued work"}</button><button type="button" className="btn btn-ghost btn-sm" disabled={loading || Boolean(busy)} onClick={() => load()}>Refresh</button></div></div></section>
    {message && <p className="notice-success" role="status">{message}</p>}
    {error && <p className="rounded-2xl border border-error/25 bg-error/5 p-4 text-sm text-error" role="alert">{error}</p>}
    {loading && <p className="text-sm text-base-content/55" role="status">Loading workspace work…</p>}

    {data.reviews.length > 0 && <section aria-label="Work needing review"><h2 className="text-lg font-semibold">A few details need your judgment</h2><p className="mt-2 text-sm text-base-content/65">No uncertain change is silently applied. Review its source and proposed action first.</p><div className="mt-4 space-y-4">{data.reviews.map(item => <ReviewCard key={idOf(item)} item={item} workspaceBase={base} answer={answers[idOf(item)] || ""} setAnswer={value => setAnswers(current => ({ ...current, [idOf(item)]: value }))} busy={busy} submit={review} />)}</div></section>}

    <section aria-label="Automation jobs"><div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-semibold">Recent work</h2><div className="flex gap-4 text-xs text-primary"><Link className="underline underline-offset-4" href={`${base}/tasks`}>View progress</Link>{!workspace.isPersonal && <Link className="underline underline-offset-4" href={`${base}/report`}>View reports</Link>}</div></div><p className="mt-2 text-xs text-base-content/55">{workspace.isPersonal ? "Check each update to see which tasks changed." : "Completed means that job’s recorded actions finished. Review report drafts before using them externally."}</p><div className="mt-4 space-y-4">{data.jobs.map(job => {
      const result = job.result || {}; const effects = Array.isArray(result.effects) ? result.effects : []; const sources = Array.isArray(result.sources) ? result.sources : [];
      return <article className="simple-panel min-w-0 p-5" key={idOf(job)}><div className="flex flex-wrap items-start justify-between gap-3"><div className="min-w-0"><h3 className="break-words font-semibold">{job.message ? String(job.message).slice(0, 220) + (job.message.length > 220 ? "…" : "") : job.title || (job.kind === "capture" ? "Process a field update" : job.kind === "report" ? "Generate a report draft" : "AI workspace request")}</h3><p className="mt-1 text-xs text-base-content/50">{dateLabel(job.createdAt)}{job.attempts ? ` · ${job.attempts} attempt${job.attempts === 1 ? "" : "s"}` : ""}</p></div><span className={`rounded-md px-2 py-1 text-xs font-medium ${job.state === "succeeded" ? "bg-success/10 text-success" : ["failed", "blocked"].includes(job.state) ? "bg-error/10 text-error" : "bg-base-200 text-base-content/65"}`}>{stateLabels[job.state] || job.state || "Queued"}</span></div>
        {job.message?.length > 220 && <details className="mt-3 text-sm"><summary className="cursor-pointer text-base-content/55">Full instruction</summary><p className="mt-2 whitespace-pre-wrap break-words leading-7">{job.message}</p></details>}
        {result.answer && <div className="mt-4 border-t border-base-300 pt-2"><MarkdownContent text={result.answer} workspaceSlug={workspace.slug} /></div>}
        {effects.length > 0 && <ul className="mt-4 list-inside list-disc space-y-2 text-sm leading-6 text-base-content/75">{effects.map((effect, index) => { const href = safeHref(effect?.href, workspace.slug); return <li className="break-words" key={index}>{href ? <a className="text-primary underline underline-offset-4" href={href}>{textFor(effect)}</a> : textFor(effect)}</li>; })}</ul>}
        {result.reportId && <a className="mt-3 inline-block text-sm text-primary underline underline-offset-4" href={`${base}/report`}>Review saved report draft</a>}
        {sources.length > 0 && <details className="mt-3 text-xs"><summary className="cursor-pointer text-base-content/55">Sources</summary><ul className="mt-2 space-y-2">{sources.map((source, index) => { const href = safeHref(source.href, workspace.slug); return <li key={index}>{href ? <a className="text-primary underline underline-offset-4" href={href}>{source.label || `Source ${index + 1}`}</a> : textFor(source.label || source)}</li>; })}</ul></details>}
        {job.error && <p className="mt-3 break-words text-sm text-error">{textFor(job.error)}</p>}
        {["failed", "blocked"].includes(job.state) && <button type="button" className="btn btn-outline btn-sm mt-3" disabled={Boolean(busy)} onClick={() => retry(job)}>{busy === `retry:${idOf(job)}` ? "Queuing…" : "Retry this job"}</button>}
      </article>;
    })}{!loading && data.jobs.length === 0 && <div className="rounded-2xl border border-dashed border-base-300 px-5 py-10 text-center text-sm leading-7 text-base-content/60">{workspace.isPersonal ? "Send an update to Collato to start tracking progress." : "No work queued yet. Give an update or ask Collato for something above."}</div>}</div></section>

    {data.artifacts.length > 0 && <section aria-label="Saved AI outputs"><h2 className="text-lg font-semibold">Saved outputs</h2><p className="mt-2 text-sm text-base-content/65">Briefs, plans, and structured outputs created for this workspace.</p><div className="mt-4 space-y-3">{data.artifacts.map(artifact => <details key={idOf(artifact)} className="simple-panel p-5"><summary className="cursor-pointer font-semibold">{artifact.title || "Workspace output"}<span className="ml-3 text-xs font-normal text-base-content/50">{dateLabel(artifact.createdAt)}</span></summary><div className="mt-4 border-t border-base-300 pt-3">{artifact.format === "json" ? <pre className="max-h-[32rem] overflow-auto whitespace-pre-wrap break-words text-xs leading-6">{artifact.content}</pre> : <MarkdownContent text={artifact.content} workspaceSlug={workspace.slug} />}<button type="button" className="btn btn-outline btn-sm mt-4" onClick={() => downloadArtifact(artifact)}>Download {artifact.format === "json" ? "JSON" : "Markdown"}</button></div></details>)}</div></section>}
  </div>;
}
