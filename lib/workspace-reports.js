import { ObjectId } from "mongodb";
import { createHash } from "node:crypto";
import { getDatabase } from "@/lib/mongodb";
import { buildWorkspaceProgressReportHtml } from "@/lib/report-html";
import { validateWorkspaceReportResult } from "@/lib/client-report-validation";
import { sanitizeReportCitations } from "@/lib/report-citations";

export function reportSections(report) {
  const keys = report.templateId === "collato-monthly-report" ? ["overview", "reportDate", "preparedBy", "reportNo", "monthOf", "projectAssociate", "statusSummary", "queryContacts", "generalInstructions", "projectOverviewRows", "otherInfoRows", "sourceHighlights"] : ["overview", "accomplishments", "currentFocus", "risks", "nextSteps", "sourceHighlights"];
  return keys.map(key => ({ key, title: key.replace(/([A-Z])/g, " $1").replace(/^./, char => char.toUpperCase()), text: Array.isArray(report[key]) ? report[key].map(item => typeof item === "string" ? item : `${item.date}: ${item.description}`).join("\n") : String(report[key] || "") }));
}

function automationReportId(workspaceSlug, key) {
  if (typeof key !== "string" || !key.trim() || key.length > 500) throw new Error("Invalid report automation key");
  return new ObjectId(createHash("sha256").update(`report:${workspaceSlug}:${key}`).digest("hex").slice(0, 24));
}

function serializeReport(document) {
  return { ...document, _id: undefined, id: String(document._id), status: "ready", createdAt: new Date(document.createdAt).toISOString(), approvedAt: document.approvedAt ? new Date(document.approvedAt).toISOString() : null };
}

export async function findReportByAutomationKey(workspaceSlug, automationKey) {
  const db = await getDatabase();
  const report = await db.collection("workspace_reports").findOne({ _id: automationReportId(workspaceSlug, automationKey), workspaceSlug, automationKey });
  return report ? serializeReport(report) : null;
}

export async function saveReportVersion({ workspace, report, email, parent = null, automationKey = null, scheduledDate = null }) {
  validateWorkspaceReportResult({ ...report, status: "ready", html: "server-generated" }, report.templateId);
  const rawContent = Object.fromEntries(reportSections(report).map(({ key }) => [key, report[key]]));
  const sources = parent?.sources || report.sources || [];
  const { content, unmatched } = sanitizeReportCitations(rawContent, sources);
  const generatedAt = new Date();
  const workspaceSnapshot = parent?.workspaceSnapshot || workspace;
  const document = { workspaceSlug: workspace.slug, organizationSlug: workspace.organizationSlug, templateId: report.templateId, ...content, period: parent?.period || report.period, sources: parent?.sources || report.sources || [], coverage: parent?.coverage || report.coverage, workspaceSnapshot, state: "draft", createdBy: email, createdAt: generatedAt, parentId: parent ? String(parent._id) : null, seriesId: parent?.seriesId || new ObjectId().toString() };
  if (automationKey || parent?.generatedByAutomation) {
    document.generatedByAutomation = true;
    document.scheduledDate = parent?.scheduledDate || scheduledDate || null;
  }
  if (automationKey) { document._id = automationReportId(workspace.slug, automationKey); document.automationKey = automationKey; }
  document.html = buildWorkspaceProgressReportHtml({ workspace: workspaceSnapshot, report: document, generatedAt });
  if (unmatched) {
    document.coverage += " Unmatched citations were marked as unavailable. Verify and correct these statements before approval.";
    document.html = buildWorkspaceProgressReportHtml({ workspace: workspaceSnapshot, report: document, generatedAt });
  }
  const db = await getDatabase();
  if (automationKey) {
    // The deterministic _id makes this atomic even if a worker dies after the
    // draft write and another worker repeats the same model request later.
    const collection = db.collection("workspace_reports");
    await collection.updateOne({ _id: document._id }, { $setOnInsert: document }, { upsert: true });
    const persisted = await collection.findOne({ _id: document._id, workspaceSlug: workspace.slug });
    if (!persisted) throw new Error("The generated report could not be read back.");
    return serializeReport(persisted);
  }
  const result = await db.collection("workspace_reports").insertOne(document);
  return { ...document, _id: undefined, id: String(result.insertedId), status: "ready", createdAt: generatedAt.toISOString() };
}

export async function canReadSavedReport(report, data) {
  if (report.workspaceSlug !== data.workspace.slug) return false;
  if (data.permissions.organizationRole === "owner") return true;
  const db = await getDatabase();
  for (const source of report.sources || []) {
    if (!["file", "update", "task"].includes(source.sourceType) || !ObjectId.isValid(source.sourceId)) return false;
    const collection = source.sourceType === "file" ? "workspace_files" : source.sourceType === "task" ? "workspace_tasks" : "workspace_updates";
    const item = await db.collection(collection).findOne({ _id: new ObjectId(source.sourceId), workspaceSlug: data.workspace.slug, aiPrivate: { $ne: true } }, { projection: { _id: 1 } });
    if (!item) return false;
  }
  return true;
}

export async function listWorkspaceReports(slug, data) {
  const db = await getDatabase();
  const reports = await db.collection("workspace_reports").find({ workspaceSlug: slug }).sort({ createdAt: -1 }).limit(50).toArray();
  const readable = await Promise.all(reports.map(async report => await canReadSavedReport(report, data) ? report : null));
  return readable.filter(Boolean).map(report => ({ ...report, _id: undefined, id: String(report._id), status: "ready", createdAt: report.createdAt.toISOString(), approvedAt: report.approvedAt?.toISOString() || null }));
}
