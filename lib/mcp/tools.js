import { randomUUID } from "node:crypto";
import { entryKey as key, checkWriteLimit } from "@/lib/mcp/intake";
import { listReportTargets, getTeamReport } from "@/lib/mcp/team-reports";
import { ObjectId } from "mongodb";
import { getDashboard, eventsForUpdate } from "@/lib/mcp/dashboard";
import { getReceipt } from "@/lib/mcp/receipt";
import { projectKey } from "@/lib/mcp/events";
import { getDatabase } from "@/lib/mongodb";
import { getPersonalWorkspace, findPersonalWorkspace } from "@/lib/mcp/personal";
import { recordUpdate, correctUpdate } from "@/lib/mcp/capture";
import { visibleTasks, applyTaskProposal } from "@/lib/automation-tasks";
import { claimWorkspaceAutomationLease, retainWorkspaceAutomationLease, releaseWorkspaceAutomationLease } from "@/lib/automation-jobs";

const reject = publicMessage => { throw Object.assign(new Error(publicMessage), { publicMessage }); };
const literal = text => ({ $regex: text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" });
const sourceFilter = (workspaceSlug, createdBy) => ({ workspaceSlug, createdBy, inputMethod: { $in: ["chatgpt", "personal"] }, aiPrivate: { $ne: true } });
const short = (value, length) => String(value || "").slice(0, length);

async function context(db, slug, email, { updateId, query, since, before, limit = 8 }) {
  if (since && before && new Date(since) >= new Date(before)) reject("The start must precede the end of the date range.");
  const filter = sourceFilter(slug, email);
  if (updateId) filter._id = new ObjectId(updateId);
  if (query) filter.body = literal(query);
  if (since || before) filter.createdAt = { ...(since && { $gte: new Date(since) }), ...(before && { $lt: new Date(before) }) };
  const updates = await db.collection("workspace_updates").find(filter, {
    projection: { body: 1, createdAt: 1, updatedAt: 1, captureId: 1, mcpRevision: 1, mcpDate: 1, mcpSource: 1, mcpHistorical: 1, mcpEvents: 1, mcpEventsRevision: 1 }
  }).sort({ createdAt: -1, _id: -1 }).limit(limit + 1).toArray();
  const jobs = await db.collection("automation_jobs").find({
    workspaceSlug: slug, kind: "capture", "payload.captureId": { $in: updates.map(item => item.captureId) }
  }, { projection: { state: 1, "payload.captureId": 1 } }).toArray();
  const states = new Map(jobs.map(job => [job.payload.captureId, job.state]));
  return {
    updates: updates.slice(0, limit).map(item => ({
      updateId: String(item._id), revision: item.mcpRevision, createdAt: item.createdAt, updatedAt: item.updatedAt,
      source: item.mcpSource || "ChatGPT", historical: Boolean(item.mcpHistorical),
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
async function openReviews(db, slug, email, reviewId, updateId) {
  const filter = { workspaceSlug: slug, state: "pending", kind: "task_proposal" };
  if (updateId) filter.sourceUpdateId = updateId;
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

const latestSource = task => task.automationLastUpdateId || task.sourceUpdateIds?.at(-1) || task.sourceUpdateId || null;
const emptyBoard = { tasks: [], questions: [], hasMore: false };

async function progress(db, slug, email, { query, status, project, limit = 15, updateId, revision }) {
  const receipt = updateId ? await getReceipt(db, slug, email, { updateId, revision }) : null;
  if (receipt && !receipt.taskIds.length && receipt.status !== "needs_review") return { ...emptyBoard, receipt };
  const filter = receipt ? { _id: { $in: receipt.taskIds.map(id => new ObjectId(id)) } }
    : { ...(status && { status }), ...(query && { title: literal(query) }) };
  const [visible, reviews] = await Promise.all([
    visibleTasks(db, slug, filter),
    !receipt || receipt.status === "needs_review" ? openReviews(db, slug, email, null, updateId) : []
  ]);
  const tasks = project ? visible.filter(task => projectKey(task.mcpProject) === projectKey(project)) : visible;
  const selected = tasks.slice(0, limit);
  // On a receipt, the card's current status can reflect later work, but the
  // excerpt must belong to the update that prompted this particular read.
  const cardSource = task => updateId || latestSource(task);
  const sourceIds = new Set(selected.map(cardSource).filter(id => ObjectId.isValid(id)));
  if (receipt) sourceIds.add(updateId);
  const sources = sourceIds.size ? await db.collection("workspace_updates").find({
    ...sourceFilter(slug, email), _id: { $in: Array.from(sourceIds, id => new ObjectId(id)) }
  }, { projection: { body: 1, mcpRevision: 1 } }).toArray() : [];
  const byId = new Map(sources.map(item => [String(item._id), item]));
  // Discard cards and questions if the source was corrected or hidden while
  // hydrating the receipt. Only the original version can be checked here.
  if (receipt && byId.get(updateId)?.mcpRevision !== receipt.revision) {
    return { ...emptyBoard, receipt: await getReceipt(db, slug, email, receipt) };
  }
  return {
    ...(receipt && { receipt }),
    tasks: selected.map(task => ({
      taskId: String(task._id), title: task.title, project: task.mcpProject || "Unsorted", status: task.status, dueDate: task.dueDate || null,
      updatedAt: task.updatedAt, sourceUpdateId: cardSource(task),
      description: short(task.description, 500), sourceQuote: short(byId.get(cardSource(task))?.body, 220)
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

export async function executeTool(name, args, email, origin, assistant = "ChatGPT") {
  const db = await getDatabase();
  if (name === "list_report_targets") return listReportTargets(db, email);
  if (name === "get_team_report") return getTeamReport(db, email, args, origin);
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
    if (name === "get_progress") return args.updateId ? progress(db, null, email, args) : emptyBoard;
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
    const requestId = entryKey ? key(["entry", ...(assistant === "ChatGPT" ? [] : [assistant]), entryKey]) : key(["daily", eventDate || new Date().toISOString().slice(0, 10), text]);
    result = await recordUpdate({ email, workspace, text, requestId, eventDate, source: assistant });
  } else if (name === "correct_update") {
    const requestId = key(["correct", updateId, expectedRevision, text, ...(eventDate ? [eventDate] : [])]);
    result = await correctUpdate({ email, workspace, text, requestId, updateId, expectedRevision, eventDate });
  } else reject("Unsupported tool.");
  const focus = { updateId: result.updateId, revision: result.submittedRevision ?? result.revision };
  const saved = {
    boardUrl, status: result.status, updateId: result.updateId, revision: result.revision,
    automationState: result.automationState, replayed: result.replayed
  };
  if (result.replayed || ["succeeded", "blocked", "failed"].includes(result.automationState)) {
    try {
      return { ...saved, ...await progress(db, workspace.slug, email, focus) };
    } catch {
      // The save already succeeded. A temporary read failure must never
      // prompt a second write. The receipt can retry the read independently.
    }
  }
  return { ...saved, receipt: { ...focus, status: "processing", message: "Saved. Checking for board changes.", taskIds: [] } };
}
