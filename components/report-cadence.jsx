"use client";

import { useEffect, useState } from "react";
import { readResponsePayload } from "@/lib/client-api";

const defaults = { cadence: "none", nextReportDate: "", templateId: "default-progress", periodMode: "previous_period" };
export function ReportCadence({ workspaceSlug }) {
  const [schedule, setSchedule] = useState(defaults);
  const [canEdit, setCanEdit] = useState(false);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    setLoading(true); setCanEdit(false); setSchedule(defaults); setMessage(""); setError("");
    fetch(`/api/workspace-report-schedule?workspaceSlug=${encodeURIComponent(workspaceSlug)}`, { cache: "no-store" }).then(async response => {
      const result = await readResponsePayload(response);
      if (!response.ok) throw new Error(result.error || "Could not load the report schedule.");
      return result;
    }).then(result => { if (active) { setSchedule({ ...defaults, ...result.schedule }); setCanEdit(result.canEdit === true); } }).catch(failure => { if (active) setError(failure.message); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [workspaceSlug]);
  async function save(event) {
    event.preventDefault(); setBusy(true); setError(""); setMessage("");
    try {
      const response = await fetch("/api/workspace-report-schedule", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ workspaceSlug, cadence: schedule.cadence, nextReportDate: schedule.cadence === "none" ? "" : schedule.nextReportDate, templateId: schedule.templateId, periodMode: "previous_period" }) });
      const result = await readResponsePayload(response);
      if (!response.ok) throw new Error(result.error || "Could not save the schedule.");
      if (result.schedule) setSchedule({ ...defaults, ...result.schedule });
      setMessage(schedule.cadence === "none" ? "Scheduled report generation is off." : "Schedule saved. A draft will be generated when the report becomes due and automation runs.");
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
  const due = schedule.cadence !== "none" && schedule.nextReportDate && schedule.nextReportDate <= new Date().toISOString().slice(0, 10);
  return <div className="mt-4">
    <p className="text-sm leading-6 text-base-content/70">{loading ? "Loading schedule…" : schedule.cadence === "none" ? "Scheduled generation is off." : `${due ? "Draft due" : "Next draft"}: ${schedule.nextReportDate} · ${schedule.cadence}`}</p>
    {due && <p className="mt-2 text-xs leading-6 text-base-content/60">The report is ready to be queued. Use Run queued work in the AI workbench for immediate processing.</p>}
    {schedule.lastReportDate && <p className="mt-2 text-xs text-base-content/55">Last scheduled draft: {schedule.lastReportDate}</p>}
    {canEdit && <details className="mt-4 text-sm"><summary className="cursor-pointer font-medium text-primary">Change reporting schedule</summary>
      <form onSubmit={save} className="mt-4 space-y-4">
        <div className="grid gap-4 sm:grid-cols-3"><label className="block text-xs font-medium">Cadence<select className="select select-bordered mt-2 w-full text-sm" value={schedule.cadence} disabled={busy} onChange={event => setSchedule(current => ({ ...current, cadence: event.target.value }))}><option value="none">Off</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option></select></label>
          <label className="block text-xs font-medium">Next report date (UTC)<input type="date" required={schedule.cadence !== "none"} disabled={busy || schedule.cadence === "none"} className="input input-bordered mt-2 w-full text-sm" value={schedule.nextReportDate || ""} onChange={event => setSchedule(current => ({ ...current, nextReportDate: event.target.value }))} /></label>
          <label className="block text-xs font-medium">Report format<select className="select select-bordered mt-2 w-full text-sm" value={schedule.templateId} disabled={busy} onChange={event => setSchedule(current => ({ ...current, templateId: event.target.value }))}><option value="default-progress">Progress summary</option><option value="collato-monthly-report">Monthly report</option></select></label>
        </div>
        <p className="text-xs leading-6 text-base-content/60">Weekly drafts cover the seven UTC days before the report date. Monthly drafts cover the previous calendar month. Generated reports remain drafts; nothing is emailed or published automatically. Workspace automation must be enabled.</p>
        <button className="btn btn-outline btn-sm" disabled={busy || loading}>{busy ? "Saving…" : "Save schedule"}</button>
      </form>
    </details>}
    {message && <p role="status" className="mt-3 text-sm text-success">{message}</p>}
    {error && <p role="alert" className="mt-3 text-sm text-error">{error}</p>}
  </div>;
}
