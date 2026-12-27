import { createHash, randomUUID } from "node:crypto";
import { ObjectId } from "mongodb";
import { getDashboard, eventsForUpdate } from "@/lib/mcp/dashboard";
import { projectKey } from "@/lib/mcp/events";
import { getDatabase } from "@/lib/mongodb";
import { getPersonalWorkspace, findPersonalWorkspace } from "@/lib/mcp/personal";
import { recordUpdate, correctUpdate } from "@/lib/mcp/capture";
import { visibleTasks, applyTaskProposal } from "@/lib/automation-tasks";
import { claimWorkspaceAutomationLease, retainWorkspaceAutomationLease, releaseWorkspaceAutomationLease } from "@/lib/automation-jobs";

const reject = publicMessage => { throw Object.assign(new Error(publicMessage), { publicMessage }); };
const key = parts => createHash("sha256").update(JSON.stringify(parts)).digest("hex");
const literal = text => ({ $regex: text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" });
const sourceFilter = (workspaceSlug, createdBy) => ({ workspaceSlug, createdBy, inputMethod: "chatgpt", aiPrivate: { $ne: true } });
const short = (value, length) => String(value || "").slice(0, length);

// Bound calls that enqueue work on a per-account basis across server instances.
// Fixed-size state (one counter document per account), including across restarts.
async function checkWriteLimit(db, email) {
  const minute = Math.floor(Date.now() / 60000);
  const counter = await db.collection("mcp_write_limits").findOneAndUpdate(
    { _id: key([email]) },
    [{ $set: { minute, count: { $cond: [{ $eq: ["$minute", minute] }, { $add: ["$count", 1] }, 1] } } }],
    { upsert: true, returnDocument: "after" }
  );
  if (counter.count > 30) reject("Too many updates. Wait a minute and retry with the same inputs.");
}

async function context(db, slug, email, { updateId, query, since, before, limit = 8 }) {
  if (since && before && new Date(since) >= new Date(before)) reject("The start must precede the end of the date range.");
  const filter = sourceFilter(slug, email);
  if (updateId) filter._id = new ObjectId(updateId);
  if (query) filter.body = literal(query);
  if (since || before) filter.createdAt = { ...(since && { $gte: new Date(since) }), ...(before && { $lt: new Date(before) }) };
  const updates = await db.collection("workspace_updates").find(filter, {
    projection: { body: 1, createdAt: 1, updatedAt: 1, captureId: 1, mcpRevision: 1, mcpDate: 1, mcpEvents: 1, mcpEventsRevision: 1 }
  }).sort({ createdAt: -1, _id: -1 }).limit(limit + 1).toArray();
  const jobs = await db.collection("automation_jobs").find({
    workspaceSlug: slug, kind: "capture", "payload.captureId": { $in: updates.map(item => item.captureId) }
  }, { projection: { state: 1, "payload.captureId": 1 } }).toArray();
  const states = new Map(jobs.map(job => [job.payload.captureId, job.state]));
  return {
    updates: updates.slice(0, limit).map(item => ({
      updateId: String(item._id), revision: item.mcpRevision, createdAt: item.createdAt, updatedAt: item.updatedAt,
      text: updateId ? item.body : short(item.body, 900), truncated: !updateId && item.body.length > 900,
      ...(item.mcpDate && { eventDate: item.mcpDate }),
      events: eventsForUpdate(item).map(({ kind, date, title, project, metric, value, unit }) => ({
        kind, date, title, project, ...(metric && { metric, value, unit })
      })),
      automationState: states.get(item.captureId) || "pending"
    })),
    hasMore: updates.length > limit
  };
}

// Keep reviews attached to the current, AI-visible revision. Never return raw
// proposals, previous versions, owner emails, internal job data or credentials.
async function openReviews(db, slug, email, reviewId) {
  const filter = { workspaceSlug: slug, state: "pending", kind: "task_proposal" };
  if (reviewId) filter._id = new ObjectId(reviewId);
  const pending = await db.collection("automation_reviews").find(filter).sort({ createdAt: -1 }).limit(30).toArray();
  if (!pending.length) return [];
  const sources = await db.collection("workspace_updates").find({
    ...sourceFilter(slug, email), captureId: { $in: pending.map(item => item.captureId) }
  }, { projection: { captureId: 1 } }).toArray();
  const ids = pending.map(item => item.proposal?.taskId).filter(id => ObjectId.isValid(id)).map(id => new ObjectId(id));
  const tasks = ids.length ? await visibleTasks(db, slug, { _id: { $in: ids } }) : [];
  return pending.filter(review =>
    sources.some(source => source.captureId === review.captureId && String(source._id) === review.sourceUpdateId) &&
    (!review.proposal?.taskId || tasks.some(task => String(task._id) === review.proposal.taskId))
  );
}

async function progress(db, slug, email, { query, status, project, limit = 15 }) {
  const filter = { ...(status && { status }), ...(query && { title: literal(query) }) };
  const [visible, reviews] = await Promise.all([visibleTasks(db, slug, filter), openReviews(db, slug, email)]);
  const tasks = project ? visible.filter(task => projectKey(task.mcpProject) === projectKey(project)) : visible;
  return {
    tasks: tasks.slice(0, limit).map(task => ({
      taskId: String(task._id), title: task.title, project: task.mcpProject || "Unsorted", status: task.status, dueDate: task.dueDate || null,
      updatedAt: task.updatedAt, sourceUpdateId: task.automationLastUpdateId || task.sourceUpdateIds?.at(-1) || task.sourceUpdateId || null
    })),
    hasMore: tasks.length > limit || visible.length === 200,
    questions: reviews.filter(review => !project || tasks.some(task => String(task._id) === review.proposal?.taskId)).slice(0, 8).map(({ _id, sourceUpdateId, question, proposal }) => ({
      reviewId: String(_id), updateId: sourceUpdateId, question: short(question, 600), action: proposal?.action,
      taskId: proposal?.taskId, title: short(proposal?.title, 240), status: proposal?.status, dueDate: proposal?.dueDate,
      description: short(proposal?.description, 600)
    }))
  };
}

async function resolveReview(db, workspaceSlug, email, { reviewId, decision, answer }) {
  const lease = { workspaceSlug, leaseToken: randomUUID() };
  if (!await claimWorkspaceAutomationLease(lease)) reject("Board processing is in progress. Retry shortly.");
  try {
    const [review] = await openReviews(db, workspaceSlug, email, reviewId);
    if (!review) reject("That question is no longer available. Check current progress.");
    if (decision === "dismiss") {
      const result = await db.collection("automation_reviews").updateOne(
        { _id: review._id, workspaceSlug, state: "pending" },
        { $set: { state: "dismissed", resolvedAt: new Date(), resolvedBy: email } }
      );
      if (!result.matchedCount) reject("This question has already been handled.");
      return { status: "dismissed" };
    }
    if (review.proposal?.action === "clarify" && !answer) reject("Please provide the user's answer to this question.");
    const result = await applyTaskProposal(review, {
      ownerEmail: email, db, answer, assertLease: () => retainWorkspaceAutomationLease(lease)
    });
    return { status: "approved", effects: result.effects.map(({ kind, taskId, title, status }) => ({ kind, taskId, title, status })) };
  } finally {
    await releaseWorkspaceAutomationLease(lease);
  }
}

export async function executeTool(name, args, email, origin) {
  const db = await getDatabase();
  const reading = ["get_context", "get_progress", "show_dashboard"].includes(name);
  if (!reading) await checkWriteLimit(db, email);
  const workspace = name === "record_update" ? await getPersonalWorkspace(email) : await findPersonalWorkspace(email);
  if (name === "show_dashboard") {
    const data = await getDashboard(db, workspace?.slug, email, args);
    if (workspace) data.dashboardUrl = origin + "/dashboard/" + encodeURIComponent(workspace.slug) + "/insights?view=" + data.view;
    return data;
  }
  if (!workspace) {
    if (name === "get_context") return { updates: [], hasMore: false };
    if (name === "get_progress") return { tasks: [], questions: [], hasMore: false };
    reject("There is no personal update to change yet.");
  }
  if (!workspace.isPersonal) reject("A private personal board is required.");
  const boardUrl = origin + "/dashboard/" + encodeURIComponent(workspace.slug) + "/tasks";
  if (name === "get_progress") return { boardUrl, ...await progress(db, workspace.slug, email, args) };
  if (name === "get_context") return { boardUrl, ...await context(db, workspace.slug, email, args) };
  if (name === "resolve_review") return { boardUrl, ...await resolveReview(db, workspace.slug, email, args) };
  const { text, entryKey, updateId, expectedRevision, eventDate } = args;
  let result;
  if (name === "record_update") {
    const requestId = entryKey ? key(["entry", entryKey]) : key(["daily", eventDate || new Date().toISOString().slice(0, 10), text]);
    result = await recordUpdate({ email, workspace, text, requestId, eventDate });
  } else if (name === "correct_update") {
    const requestId = key(["correct", updateId, expectedRevision, text, ...(eventDate ? [eventDate] : [])]);
    result = await correctUpdate({ email, workspace, text, requestId, updateId, expectedRevision, eventDate });
  } else reject("Unsupported tool.");
  return {
    boardUrl, status: result.status, updateId: result.updateId, revision: result.revision,
    automationState: result.automationState, replayed: result.replayed
  };
}
