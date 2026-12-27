import { getDatabase } from "@/lib/mongodb";
import { getAuthorizedOwnerWorkspace, getWorkspaceDetailData } from "@/lib/data";
import { ObjectId } from "mongodb";
import { automationId } from "@/lib/automation-jobs";

export async function getAutomationScope(job) {
  const db = await getDatabase();
  const workspace = await db.collection("workspaces").findOne({ slug: job.workspaceSlug });
  const organization = workspace && await db.collection("organizations").findOne({ slug: workspace.organizationSlug });
  const ownerEmail = String(organization?.ownerEmail || "").trim().toLowerCase();
  if (!ownerEmail || !await getAuthorizedOwnerWorkspace(job.workspaceSlug, ownerEmail, { includePersonal: job.kind === "capture" })) throw Object.assign(new Error("Workspace access is unavailable."), { status: 403 });
  if (job.kind === "assistant" && job.requestedBy !== ownerEmail) throw Object.assign(new Error("Only the current organization owner can execute assistant actions."), { status: 403 });
  return { workspace, organization, ownerEmail };
}

export async function getAutomationKnowledge(workspaceSlug, ownerEmail) {
  if (!await getAuthorizedOwnerWorkspace(workspaceSlug, ownerEmail)) throw Object.assign(new Error("Workspace unavailable."), { status: 403 });
  const data = await getWorkspaceDetailData(workspaceSlug, ownerEmail);
  if (!data) throw Object.assign(new Error("Workspace unavailable."), { status: 403 });
  const db = await getDatabase();
  const rawTasks = await db.collection("workspace_tasks").find({ workspaceSlug, _id: { $in: data.tasks.map(task => new ObjectId(task.id)) } }).toArray();
  const refs = task => [{ sourceType: "update", sourceId: task.sourceUpdateId }, ...(task.sourceUpdateIds || []).map(id => ({ sourceType: "update", sourceId: id })), ...(task.sourceReferences || []), ...(task.sourceFileIds || []).map(id => ({ sourceType: "file", sourceId: id })), { sourceType: "file", sourceId: task.sourceFileId }].filter(ref => ["file", "update"].includes(ref.sourceType) && ObjectId.isValid(ref.sourceId || ""));
  const privateIds = new Set();
  for (const type of ["file", "update"]) {
    const ids = [...new Set(rawTasks.flatMap(task => refs(task).filter(ref => ref.sourceType === type).map(ref => ref.sourceId)))];
    if (!ids.length) continue;
    const excluded = await db.collection(type === "file" ? "workspace_files" : "workspace_updates").find({ workspaceSlug, _id: { $in: ids.map(id => new ObjectId(id)) }, aiPrivate: true }, { projection: { _id: 1 } }).toArray();
    excluded.forEach(item => privateIds.add(`${type}:${item._id}`));
  }
  const permittedTaskIds = new Set(rawTasks.filter(task => !task.aiPrivate && !refs(task).some(ref => privateIds.has(`${ref.sourceType}:${ref.sourceId}`))).map(task => String(task._id)));
  return {
    ...data,
    files: data.files.filter(item => !item.aiPrivate),
    updates: data.updates.filter(item => !item.aiPrivate),
    tasks: data.tasks.filter(item => permittedTaskIds.has(item.id))
  };
}

export async function getAutomationPrivacyVersion(workspaceSlug) {
  const db = await getDatabase();
  const ids = [];
  for (const type of ["workspace_files", "workspace_updates", "workspace_tasks"]) {
    const rows = await db.collection(type).find({ workspaceSlug, aiPrivate: true }, { projection: { _id: 1 } }).toArray();
    rows.forEach(row => ids.push(`${type}:${row._id}`));
  }
  return automationId(ids.sort().join("|"));
}
