import { createHash, randomUUID } from "node:crypto";
import { getDatabase } from "@/lib/mongodb";

export const AUTOMATION_LIMITS = Object.freeze({ attempts: 5, leaseMs: 180000, maxTools: 12, maxTurns: 8, maxJobsPerRun: 3 });
export const automationId = value => createHash("sha256").update(String(value)).digest("hex");
export const automationJobId = (workspaceSlug, kind, key) => automationId(`${workspaceSlug}:${kind}:${key}`);
export const isAutomationId = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);

export async function isWorkspaceAutomationEnabled(workspaceSlug) {
  const db = await getDatabase();
  const settings = await db.collection("automation_settings").findOne({ _id: workspaceSlug });
  return settings?.enabled !== false;
}

export async function enqueueAutomationJob({ workspaceSlug, kind, key, payload = {}, requestedBy }) {
  if (!["capture", "report", "assistant"].includes(kind) || !workspaceSlug || !requestedBy || typeof key !== "string" || key.length > 300) throw new Error("Invalid automation job.");
  if (JSON.stringify(payload).length > 50000) throw new Error("Automation request is too long.");
  const db = await getDatabase();
  const id = automationJobId(workspaceSlug, kind, key);
  const document = { _id: id, key, workspaceSlug, kind, payload, requestedBy: requestedBy.trim().toLowerCase(), state: "queued", attempts: 0, availableAt: new Date(), createdAt: new Date(), updatedAt: new Date(), leaseUntil: null, result: null, error: null };
  try { await db.collection("automation_jobs").updateOne({ _id: id }, { $setOnInsert: document }, { upsert: true }); }
  catch (error) { if (error.code !== 11000) throw error; }
  const stored = await db.collection("automation_jobs").findOne({ _id: id });
  if (stored.kind === "assistant" && JSON.stringify(stored.payload) !== JSON.stringify(payload)) throw Object.assign(new Error("This request key already belongs to another instruction."), { status: 409 });
  return { ...stored, id: stored._id };
}

export async function claimAutomationJob({ workspaceSlug, jobId, now = new Date() } = {}) {
  const db = await getDatabase();
  const leaseToken = randomUUID();
  return db.collection("automation_jobs").findOneAndUpdate({
    ...(workspaceSlug ? { workspaceSlug } : {}), ...(jobId ? { _id: jobId } : {}),
    attempts: { $lt: AUTOMATION_LIMITS.attempts },
    $or: [{ state: "queued", availableAt: { $lte: now } }, { state: "running", leaseUntil: { $lte: now } }]
  }, { $set: { state: "running", leaseToken, leaseUntil: new Date(now.getTime() + AUTOMATION_LIMITS.leaseMs), updatedAt: now, error: null }, $inc: { attempts: 1 } }, { sort: { createdAt: 1 }, returnDocument: "after" });
}

export async function retainAutomationLease(job) {
  const db = await getDatabase();
  const result = await db.collection("automation_jobs").updateOne({ _id: job._id, state: "running", leaseToken: job.leaseToken, leaseUntil: { $gt: new Date() } }, { $set: { leaseUntil: new Date(Date.now() + AUTOMATION_LIMITS.leaseMs), updatedAt: new Date() } });
  if (!result.matchedCount) throw Object.assign(new Error("This automation is being handled by another worker."), { code: "LEASE_LOST" });
}

export async function claimWorkspaceAutomationLease(job) {
  const db = await getDatabase();
  try {
    const lock = await db.collection("automation_workspace_leases").findOneAndUpdate({ _id: job.workspaceSlug, $or: [{ leaseUntil: { $lte: new Date() } }, { leaseToken: job.leaseToken }] }, { $set: { leaseToken: job.leaseToken, leaseUntil: new Date(Date.now() + AUTOMATION_LIMITS.leaseMs) } }, { upsert: true, returnDocument: "after" });
    return Boolean(lock);
  } catch (error) { if (error.code === 11000) return false; throw error; }
}

export async function retainWorkspaceAutomationLease(job) {
  const db = await getDatabase();
  const result = await db.collection("automation_workspace_leases").updateOne({ _id: job.workspaceSlug, leaseToken: job.leaseToken, leaseUntil: { $gt: new Date() } }, { $set: { leaseUntil: new Date(Date.now() + AUTOMATION_LIMITS.leaseMs) } });
  if (!result.matchedCount) throw Object.assign(new Error("Workspace automation lease expired."), { code: "LEASE_LOST" });
}

export async function releaseWorkspaceAutomationLease(job) {
  const db = await getDatabase();
  await db.collection("automation_workspace_leases").updateOne({ _id: job.workspaceSlug, leaseToken: job.leaseToken }, { $set: { leaseToken: null, leaseUntil: new Date(0) } });
}

export async function deferAutomationJob(job) {
  const db = await getDatabase();
  await db.collection("automation_jobs").updateOne({ _id: job._id, leaseToken: job.leaseToken, state: "running" }, { $set: { state: "queued", availableAt: new Date(Date.now() + 5000), leaseToken: null, leaseUntil: null }, $inc: { attempts: -1 } });
}

export async function finishAutomationJob(job, result) {
  await retainAutomationLease(job);
  const db = await getDatabase();
  return db.collection("automation_jobs").updateOne({ _id: job._id, state: "running", leaseToken: job.leaseToken }, { $set: { state: "succeeded", result, completedAt: new Date(), updatedAt: new Date(), leaseUntil: null, leaseToken: null, error: null } });
}

export async function failAutomationJob(job, error) {
  if (error.code === "LEASE_LOST") return;
  const db = await getDatabase();
  const terminal = job.attempts >= AUTOMATION_LIMITS.attempts || [400, 403, 404].includes(error.status);
  const blocked = ["AUTOMATION_PAUSED", "CONTEXT_CHANGED"].includes(error.code);
  const message = error.code === "CONTEXT_CHANGED" ? "AI privacy changed while this job was running. Retry to rebuild its context." : blocked ? "Automation is paused for this workspace." : error.status === 403 ? "Workspace access or billing changed. Check access before retrying." : terminal ? "This job stopped before finishing. Completed actions remain recorded; an owner can retry." : "This job could not finish. It will retry automatically, or an owner can retry it here.";
  const run = job.kind === "assistant" ? await db.collection("automation_runs").findOne({ _id: job._id }) : null;
  const partial = run?.effects?.length ? { answer: "This request is incomplete. These actions already finished:", effects: run.effects, sources: run.sources || [], partial: true } : null;
  await db.collection("automation_jobs").updateOne({ _id: job._id, state: "running", leaseToken: job.leaseToken }, { $set: { state: blocked ? "blocked" : terminal ? "failed" : "queued", error: message, errorCode: error.code || null, ...(partial ? { result: partial } : {}), availableAt: new Date(Date.now() + Math.min(3600000, 30000 * 2 ** job.attempts)), updatedAt: new Date(), leaseUntil: null, leaseToken: null } });
}

export async function retryAutomationJob({ workspaceSlug, jobId }) {
  const db = await getDatabase();
  const previous = await db.collection("automation_jobs").findOne({ _id: jobId, workspaceSlug });
  if (previous?.kind === "assistant" && previous.errorCode === "CONTEXT_CHANGED") await db.collection("automation_runs").updateOne({ _id: jobId }, { $set: { restart: true } });
  return db.collection("automation_jobs").findOneAndUpdate({ _id: jobId, workspaceSlug, state: { $in: ["failed", "blocked", "queued"] } }, { $set: { state: "queued", attempts: 0, availableAt: new Date(), updatedAt: new Date(), error: null } }, { returnDocument: "after" });
}

// An MCP correction replaces the visible evidence atomically, keeping a new
// immutable capture per revision. Recover the short gap between publishing the
// revision and marking its matching capture saved, even on standalone MongoDB.
export async function publishMcpCapture(db, source) {
  const { _id, captureId, createdBy, workspaceSlug, mcpRevision } = source;
  const result = await db.collection("update_captures").updateOne(
    { _id: captureId, createdBy, workspaceSlug, mcpRevision, inputMethod: { $in: ["chatgpt", "personal"] }, status: "staged" },
    { $set: { status: "saved", savedAt: new Date(), automationState: "pending" } }
  );
  await db.collection("workspace_updates").updateOne({ _id, captureId, mcpPending: true }, { $unset: { mcpPending: "" } });
  return Boolean(result.matchedCount);
}

// Capture acknowledgement must survive a queue outage. Reconciliation repairs
// accepted captures whose enqueue acknowledgement was lost, without duplicating jobs.
export async function reconcileCaptureJobs({ workspaceSlug, limit = 50 } = {}) {
  const db = await getDatabase();
  const published = await db.collection("workspace_updates").find({
    mcpPending: true, inputMethod: { $in: ["chatgpt", "personal"] }, ...(workspaceSlug ? { workspaceSlug } : {})
  }, { projection: { captureId: 1, createdBy: 1, workspaceSlug: 1, mcpRevision: 1 } }).limit(Math.min(100, limit)).toArray();
  for (const source of published) await publishMcpCapture(db, source);
  const captures = await db.collection("update_captures").find({ status: "saved", ...(workspaceSlug ? { workspaceSlug } : {}), $or: [{ automationState: "pending" }, { automationState: { $exists: false }, savedAt: { $gte: new Date(Date.now() - 7 * 86400000) } }] }, { projection: { images: 0, interpretation: 0 } }).sort({ createdAt: 1 }).limit(Math.min(100, limit)).toArray();
  let repaired = 0;
  for (const capture of captures) {
    if (!await isWorkspaceAutomationEnabled(capture.workspaceSlug)) continue;
    await enqueueAutomationJob({ workspaceSlug: capture.workspaceSlug, kind: "capture", key: `capture:${capture._id}`, payload: { captureId: capture._id }, requestedBy: capture.createdBy });
    await db.collection("update_captures").updateOne({ _id: capture._id, status: "saved" }, { $set: { automationState: "queued", automationQueuedAt: new Date() } });
    repaired += 1;
  }
  return repaired;
}
