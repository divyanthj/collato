import { getDatabase } from "@/lib/mongodb";
import { ObjectId } from "mongodb";
import { getAuthorizedOwnerWorkspace } from "@/lib/data";
import { normalizeDateOnly, normalizeReportPeriod } from "@/lib/evidence-utils";
import { enqueueAutomationJob, isWorkspaceAutomationEnabled } from "@/lib/automation-jobs";
import { generateWorkspaceReport } from "@/lib/report-generation";
import { findReportByAutomationKey } from "@/lib/workspace-reports";

const templates = new Set(["default-progress", "collato-monthly-report"]);
const cadences = new Set(["weekly", "monthly"]);
const day = date => date.toISOString().slice(0, 10);
const utc = value => new Date(`${value}T00:00:00.000Z`);
const shifted = (value, days) => { const date = utc(value); date.setUTCDate(date.getUTCDate() + days); return day(date); };
const revisionOf = schedule => schedule?.revision || (schedule?.updatedAt ? new Date(schedule.updatedAt).toISOString() : "legacy");
const scheduleMatches = (schedule, date, revision) => Boolean(schedule && cadences.has(schedule.cadence) && schedule.nextReportDate === date && revisionOf(schedule) === revision);

export function scheduledReportPeriod(nextReportDate, cadence) {
  if (!normalizeDateOnly(nextReportDate) || !cadences.has(cadence)) throw new Error("Invalid report schedule");
  if (cadence === "weekly") return { periodStart: shifted(nextReportDate, -7), periodEnd: shifted(nextReportDate, -1), reportDate: nextReportDate };
  const due = utc(nextReportDate);
  return { periodStart: day(new Date(Date.UTC(due.getUTCFullYear(), due.getUTCMonth() - 1, 1))), periodEnd: day(new Date(Date.UTC(due.getUTCFullYear(), due.getUTCMonth(), 0))), reportDate: nextReportDate };
}

export function nextScheduledReportDate(value, cadence, dayOfMonth) {
  if (cadence === "weekly") return shifted(value, 7);
  if (cadence !== "monthly" || !normalizeDateOnly(value)) throw new Error("Invalid report schedule");
  const date = utc(value);
  const anchor = Number.isInteger(dayOfMonth) && dayOfMonth >= 1 && dayOfMonth <= 31 ? dayOfMonth : date.getUTCDate();
  const nextMonth = date.getUTCMonth() + 1;
  const lastDay = new Date(Date.UTC(date.getUTCFullYear(), nextMonth + 1, 0)).getUTCDate();
  return day(new Date(Date.UTC(date.getUTCFullYear(), nextMonth, Math.min(anchor, lastDay))));
}

async function ownerForWorkspace(db, workspaceSlug) {
  const workspace = await db.collection("workspaces").findOne({ slug: workspaceSlug });
  if (!workspace) return null;
  const organization = await db.collection("organizations").findOne({ slug: workspace.organizationSlug });
  const email = String(organization?.ownerEmail || "").trim().toLowerCase();
  if (!email || !await getAuthorizedOwnerWorkspace(workspaceSlug, email)) return null;
  return email;
}

/** Cron only enqueues work; each due occurrence is durable and idempotent. */
export async function configureReportSchedule({ workspaceSlug, ownerEmail, cadence, nextReportDate = "", templateId = "default-progress", periodMode = "previous_period", automationKey = null }) {
  if (!["none", "weekly", "monthly"].includes(cadence) || (cadence !== "none" && !normalizeDateOnly(nextReportDate)) || !templates.has(templateId) || periodMode !== "previous_period") throw Object.assign(new Error("Choose a valid cadence, template and UTC reporting date."), { status: 400 });
  const email = String(ownerEmail || "").trim().toLowerCase();
  if (!await getAuthorizedOwnerWorkspace(workspaceSlug, email)) throw Object.assign(new Error("Only organization owners can set the reporting schedule"), { status: 403 });
  const db = await getDatabase();
  const date = normalizeDateOnly(nextReportDate) || "";
  if (automationKey !== null && (typeof automationKey !== "string" || !automationKey.trim() || automationKey.length > 500)) throw Object.assign(new Error("Invalid schedule automation key."), { status: 400 });
  const collection = db.collection("workspace_report_schedules");
  const fingerprint = JSON.stringify({ cadence, nextReportDate: date, templateId, periodMode });
  function serialize(stored) {
    if (automationKey && stored.lastAutomationKey === automationKey && stored.lastAutomationFingerprint !== fingerprint) throw Object.assign(new Error("This schedule request key belongs to another configuration."), { status: 409 });
    return { ...stored, _id: undefined, updatedAt: new Date(stored.updatedAt).toISOString() };
  }
  const existing = await collection.findOne({ _id: workspaceSlug });
  if (automationKey && existing?.lastAutomationKey === automationKey) return serialize(existing);
  const schedule = { cadence, nextReportDate: date, templateId, periodMode, dayOfMonth: date ? Number(date.slice(-2)) : null, revision: new ObjectId().toString(), ownerEmail: email, updatedAt: new Date(), updatedBy: email, lastAutomationKey: automationKey, lastAutomationFingerprint: automationKey ? fingerprint : null };
  try {
    // A conditional write plus the unique workspace _id fences concurrent
    // replays after the caller crashes before journaling its tool result.
    await collection.updateOne({ _id: workspaceSlug, ...(automationKey ? { lastAutomationKey: { $ne: automationKey } } : {}) }, { $set: schedule }, { upsert: true });
  } catch (error) { if (error.code !== 11000 || !automationKey) throw error; }
  const persisted = await collection.findOne({ _id: workspaceSlug });
  if (!persisted) throw new Error("The reporting schedule could not be read back.");
  return serialize(persisted);
}

export async function scheduleDueReports({ limit = 25, now = new Date(), workspaceSlug = null } = {}) {
  const db = await getDatabase();
  const today = day(new Date(now));
  const cap = Math.min(100, Math.max(1, Math.floor(limit) || 25));
  const query = { cadence: { $in: [...cadences] }, nextReportDate: { $lte: today, $gte: "0001-01-01" } };
  if (workspaceSlug) query._id = workspaceSlug;
  const schedules = await db.collection("workspace_report_schedules").find(query).sort({ nextReportDate: 1 }).limit(cap).toArray();
  const result = { due: schedules.length, enqueued: 0, skipped: 0, failed: 0 };
  for (const schedule of schedules) {
    try {
      const slug = String(schedule._id);
      if (!normalizeDateOnly(schedule.nextReportDate) || !await isWorkspaceAutomationEnabled(slug)) { result.skipped += 1; continue; }
      const ownerEmail = await ownerForWorkspace(db, slug);
      if (!ownerEmail || (schedule.ownerEmail && schedule.ownerEmail !== ownerEmail) || (schedule.updatedBy && schedule.updatedBy !== ownerEmail)) { result.skipped += 1; continue; }
      const templateId = templates.has(schedule.templateId) ? schedule.templateId : "default-progress";
      const revision = revisionOf(schedule);
      await enqueueAutomationJob({ workspaceSlug: slug, kind: "report", key: `report:${slug}:${schedule.nextReportDate}:${revision}`, requestedBy: ownerEmail, payload: { ...scheduledReportPeriod(schedule.nextReportDate, schedule.cadence), templateId, scheduledDate: schedule.nextReportDate, scheduleRevision: revision, periodMode: "previous_period" } });
      result.enqueued += 1;
    } catch { result.failed += 1; }
  }
  return result;
}

/** Produce a saved draft, then advance only the schedule occurrence we claimed. */
export async function processReportAutomation(job, { assertLease = async () => {} } = {}) {
  const db = await getDatabase();
  const ownerEmail = await ownerForWorkspace(db, job.workspaceSlug);
  if (!ownerEmail || String(job.requestedBy || "").toLowerCase() !== ownerEmail) throw Object.assign(new Error("Report automation requires the current organization owner."), { status: 403 });
  if (!await isWorkspaceAutomationEnabled(job.workspaceSlug)) throw Object.assign(new Error("Workspace automation is paused."), { code: "AUTOMATION_PAUSED" });
  const payload = job.payload || {};
  const period = normalizeReportPeriod(payload);
  if (!templates.has(payload.templateId)) throw new Error("Unsupported report template.");
  const scheduledDate = normalizeDateOnly(payload.scheduledDate);
  const automationKey = job.key || `report:${job.workspaceSlug}:${job.id}`;
  let schedule = null;
  const schedules = db.collection("workspace_report_schedules");
  if (scheduledDate) {
    schedule = await schedules.findOne({ _id: job.workspaceSlug });
    if (!scheduleMatches(schedule, scheduledDate, payload.scheduleRevision)) {
      const existing = await findReportByAutomationKey(job.workspaceSlug, automationKey);
      return existing ? { reportId: existing.id, recovered: true, state: "draft" } : { skipped: true, reason: "The reporting schedule changed." };
    }
    const expected = scheduledReportPeriod(scheduledDate, schedule.cadence);
    if (period.start !== expected.periodStart || period.end !== expected.periodEnd || period.reportDate !== expected.reportDate) throw new Error("Scheduled reporting period does not match its occurrence.");
  }
  async function fence() {
    await assertLease();
    if (!await isWorkspaceAutomationEnabled(job.workspaceSlug)) throw Object.assign(new Error("Workspace automation is paused."), { code: "AUTOMATION_PAUSED" });
    if (scheduledDate && !scheduleMatches(await schedules.findOne({ _id: job.workspaceSlug }), scheduledDate, payload.scheduleRevision)) throw Object.assign(new Error("The reporting schedule changed."), { code: "REPORT_SCHEDULE_CHANGED" });
  }
  let report;
  try {
    report = await generateWorkspaceReport({ workspaceSlug: job.workspaceSlug, userEmail: ownerEmail, ...payload, automationKey, scheduledDate, assertLease: fence });
    await fence();
  } catch (error) {
    if (error.code === "REPORT_SCHEDULE_CHANGED") return { skipped: true, reason: "The reporting schedule changed." };
    throw error;
  }
  if (scheduledDate) {
    const filter = { _id: job.workspaceSlug, nextReportDate: scheduledDate };
    if (schedule.revision) filter.revision = schedule.revision;
    else if (schedule.updatedAt) filter.updatedAt = schedule.updatedAt;
    await schedules.updateOne(filter, { $set: { nextReportDate: nextScheduledReportDate(scheduledDate, schedule.cadence, schedule.dayOfMonth), lastReportDate: scheduledDate, lastReportId: report.id, lastGeneratedAt: new Date(), lastPeriod: report.period } });
  }
  return { reportId: report.id, templateId: report.templateId, period: report.period, state: report.state || "draft", scheduledDate };
}
