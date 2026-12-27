import { ObjectId } from "mongodb";
import { automationJobId } from "@/lib/automation-jobs";
import { visibleTasks } from "@/lib/automation-tasks";

const validId = id => typeof id === "string" && /^[a-f0-9]{24}$/i.test(id);
const validRevision = revision => Number.isSafeInteger(revision) && revision > 0;

async function boardEffects(db, workspaceSlug, updateId, captureId) {
  // A review can already exist while the worker is finishing. Its current
  // state takes precedence over the original review_requested job result.
  const reviews = await db.collection("automation_reviews").find({
    workspaceSlug, captureId, sourceUpdateId: updateId, kind: "task_proposal",
    state: { $in: ["pending", "applying", "dismissed"] }
  }, { projection: { state: 1, "proposal.taskId": 1 } }).limit(8).toArray();
  const targets = reviews.map(review => review.proposal?.taskId).filter(validId).map(id => new ObjectId(id));
  const tasks = await visibleTasks(db, workspaceSlug, {
    $or: [{ sourceCaptureIds: { $in: [captureId] } }, { _id: { $in: targets } }]
  });
  const visible = reviews.filter(review => !review.proposal?.taskId ||
    tasks.some(task => String(task._id) === review.proposal.taskId));

  // Both direct changes and approved proposals stamp the capture ID on the
  // task in the same write. An update ID alone also matches older revisions.
  const taskIds = tasks.filter(task => Array.isArray(task.sourceCaptureIds) && task.sourceCaptureIds.includes(captureId) &&
    (task.sourceUpdateId === updateId || (Array.isArray(task.sourceUpdateIds) && task.sourceUpdateIds.includes(updateId))))
    .map(task => String(task._id)).filter(validId);
  return { taskIds, states: new Set(visible.map(review => review.state)) };
}

export async function getReceipt(db, workspaceSlug, email, { updateId, revision } = {}) {
  const ownerEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
  const requested = { updateId: validId(updateId) ? updateId.toLowerCase() : null, revision: validRevision(revision) ? revision : null };
  const unavailable = { ...requested, status: "unavailable", message: "This update is unavailable.", taskIds: [] };
  if (!ownerEmail || typeof workspaceSlug !== "string" || !workspaceSlug || !requested.updateId ||
      (revision !== undefined && !requested.revision)) return unavailable;

  const identity = { ownerEmail, isPersonal: true };
  const board = await db.collection("workspaces").findOne({ ...identity, slug: workspaceSlug }, { projection: { organizationSlug: 1 } });
  if (!board?.organizationSlug || !await db.collection("organizations").findOne(
    { ...identity, slug: board.organizationSlug }, { projection: { _id: 1 } }
  )) return unavailable;

  const readSource = () => db.collection("workspace_updates").findOne({
    _id: new ObjectId(requested.updateId), workspaceSlug, createdBy: ownerEmail,
    inputMethod: { $in: ["chatgpt", "personal"] }, aiPrivate: { $ne: true }
  }, { projection: { captureId: 1, mcpRevision: 1, mcpPending: 1, mcpHistorical: 1 } });
  const source = await readSource();
  if (!validRevision(source?.mcpRevision) || (revision !== undefined && revision > source.mcpRevision) ||
      typeof source.captureId !== "string" || !/^[a-f0-9]{64}$/.test(source.captureId)) return unavailable;
  const receipt = (status, message, taskIds = []) => ({
    updateId: requested.updateId, revision: revision ?? source.mcpRevision, status, message, taskIds
  });
  const superseded = receipt("superseded", "A correction replaced this version.");
  if (revision !== undefined && revision < source.mcpRevision) return superseded;

  const job = await db.collection("automation_jobs").findOne({
    _id: automationJobId(workspaceSlug, "capture", "capture:" + source.captureId),
    workspaceSlug, kind: "capture", requestedBy: ownerEmail, "payload.captureId": source.captureId
  }, { projection: { state: 1, "result.skipped": 1 } });
  if (job?.result?.skipped === "source_excluded_from_ai") return unavailable;
  const { taskIds, states } = job && !source.mcpHistorical
    ? await boardEffects(db, workspaceSlug, requested.updateId, source.captureId)
    : { taskIds: [], states: new Set() };

  // A correction or privacy change during the reads invalidates the snapshot.
  const current = await readSource();
  if (!current) return unavailable;
  if (current.mcpRevision !== source.mcpRevision || current.captureId !== source.captureId ||
      job?.result?.skipped === "superseded") return superseded;
  if (job?.state === "failed") return receipt("failed", "Saved, but processing failed.", taskIds);
  if (job?.state === "blocked") return receipt("blocked", "Saved, but processing is blocked.", taskIds);
  if (states.has("pending")) return receipt("needs_review", "Saved. A proposed task change needs your review.", taskIds);
  if (source.mcpPending || job?.state !== "succeeded" || states.has("applying")) {
    return receipt("processing", "Saved. Collato is processing your update.", taskIds);
  }
  if (taskIds.length) return receipt("applied", taskIds.length === 1 ? "Saved. One task changed." : "Saved. " + taskIds.length + " tasks changed.", taskIds);
  if (source.mcpHistorical) return receipt("recorded", "Saved to your history. Current tasks are unchanged.");
  if (states.has("dismissed")) return receipt("recorded", "Saved. The proposed task change was dismissed.");
  return receipt("recorded", "Saved. No visible task changes.");
}
