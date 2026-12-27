import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash, randomUUID } from "node:crypto";
import { ObjectId } from "mongodb";
import { loadModule, memoryDatabase } from "./helpers/automation-fixture.mjs";

const ownerEmail = "alice@example.test", workspaceSlug = "personal_1";
const updateId = String(new ObjectId()), captureId = "a".repeat(64);
const workspace = { slug: workspaceSlug, ownerEmail, isPersonal: true, organizationSlug: "private" };
const tasks = await loadModule("lib/automation-tasks.js", {
  "node:crypto": { createHash, randomUUID }, mongodb: { ObjectId },
  "@/lib/mongodb": { getDatabase() {} }, "@/lib/ai-models": { textModelOptions() {} },
  "@/lib/openai": { openai: {} }, "@/lib/mcp/events": await loadModule("lib/mcp/events.js", {}),
  "@/lib/data": { getAuthorizedOwnerWorkspace: async () => true, getCaptureContext: async () => ({ workspaces: [workspace] }) }
});
const jobs = await loadModule("lib/automation-jobs.js", {
  "node:crypto": { createHash, randomUUID }, "@/lib/mongodb": { getDatabase() {} }
});
const { getReceipt } = await loadModule("lib/mcp/receipt.js", {
  mongodb: { ObjectId }, "@/lib/automation-tasks": tasks, "@/lib/automation-jobs": jobs
});

function fixture() {
  const source = { _id: new ObjectId(updateId), workspaceSlug, createdBy: ownerEmail, inputMethod: "chatgpt",
    captureId, mcpRevision: 2, body: "PRIVATE source text" };
  const data = memoryDatabase({
    workspaces: [workspace],
    organizations: [{ slug: "private", isPersonal: true, ownerEmail }],
    workspace_updates: [source],
    automation_reviews: [],
    update_captures: [{ ...source, _id: captureId, text: source.body, sourceUpdateId: updateId, status: "saved",
      committedWorkspaceSlug: workspaceSlug, taskAutomationPlan: { actions: [] } }],
    automation_jobs: [{ _id: jobs.automationJobId(workspaceSlug, "capture", "capture:" + captureId),
      workspaceSlug, kind: "capture", requestedBy: ownerEmail, state: "succeeded",
      payload: { captureId }, error: "PRIVATE error", result: { summary: "PRIVATE summary" } }]
  });
  const read = async options => structuredClone(await getReceipt(data.db, workspaceSlug, ownerEmail, { updateId, ...options }));
  return { ...data, read, source: data.rowsFor("workspace_updates")[0], job: data.rowsFor("automation_jobs")[0] };
}

test("receipts distinguish the outbox, worker, history, failure and blocked states without exposing internal details", async () => {
  const f = fixture();
  f.source.inputMethod = "personal";
  f.source.mcpPending = true;
  assert.equal((await f.read()).status, "processing");
  delete f.source.mcpPending;
  for (const [state, status] of [["queued", "processing"], ["running", "processing"], ["failed", "failed"],
    ["blocked", "blocked"], ["succeeded", "recorded"]]) {
    f.job.state = state;
    const result = await f.read();
    assert.deepEqual(result, { updateId, revision: 2, status, taskIds: [], message: result.message });
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE|@|a{64}/);
  }
  f.source.mcpHistorical = true;
  assert.match((await f.read()).message, /history/);
  for (const changes of [{ requestedBy: "bob@example.test" }, { workspaceSlug: "other" }, { kind: "assistant" },
    { payload: { captureId: "b".repeat(64) } }]) {
    Object.assign(f.job, { requestedBy: ownerEmail, workspaceSlug, kind: "capture" }, changes);
    assert.equal((await f.read()).status, "processing");
  }
  f.rowsFor("automation_jobs").pop();
  assert.equal((await f.read()).status, "processing");
});

test("live receipts follow partial task writes and review approval before and after worker completion", async () => {
  const f = fixture();
  const action = { action: "create", title: "PRIVATE direct", status: "open", taskId: null, evidenceQuote: f.source.body,
    description: null, dueDate: null, assigneeEmail: null, confidence: 1 };
  f.rowsFor("update_captures")[0].taskAutomationPlan.actions.push(action, { ...action, title: "PRIVATE proposal", confidence: .5 });
  f.job.state = "running";
  const result = await tasks.processCaptureAutomation(f.job, { db: f.db });
  const direct = result.effects[0].taskId;
  const [review] = f.rowsFor("automation_reviews");
  const early = await f.read();
  assert.equal(early.status, "needs_review");
  assert.deepEqual(early.taskIds, [direct]);
  f.job.state = "failed";
  const partial = await f.read();
  assert.equal(partial.status, "failed");
  assert.deepEqual(partial.taskIds, [direct]);
  Object.assign(f.job, { state: "succeeded", result });
  review.state = "applying";
  assert.equal((await f.read()).status, "processing");
  review.state = "pending";
  const approved = await tasks.applyTaskProposal(review, { ownerEmail, db: f.db });
  const receipt = await f.read();
  assert.equal(receipt.status, "applied");
  assert.deepEqual(receipt.taskIds.sort(), [direct, approved.effects[0].taskId].sort());
  assert.doesNotMatch(JSON.stringify(receipt), /PRIVATE|@|a{64}/);
  f.rowsFor("workspace_tasks")[0].aiPrivate = true;
  assert.deepEqual((await f.read()).taskIds, [approved.effects[0].taskId]);
});

test("only visible tasks actually changed by this revision are disclosed, never proposed targets or stale effects", async () => {
  const f = fixture();
  const hidden = new ObjectId();
  f.rowsFor("workspace_files").push({ _id: hidden, workspaceSlug, aiPrivate: true });
  const linked = { workspaceSlug, sourceCaptureIds: [captureId], sourceUpdateIds: [updateId] };
  const target = { _id: new ObjectId(), workspaceSlug };
  const changed = { ...linked, _id: new ObjectId() };
  f.rowsFor("workspace_tasks").push(target, changed,
    { ...linked, _id: new ObjectId(), sourceFileIds: [String(hidden)] },
    { ...linked, _id: new ObjectId(), aiPrivate: true },
    { ...linked, _id: new ObjectId(), workspaceSlug: "team" },
    { ...linked, _id: new ObjectId(), sourceCaptureIds: ["b".repeat(64)] });
  const review = { workspaceSlug, captureId, kind: "task_proposal", sourceUpdateId: updateId, state: "pending",
    proposal: { taskId: String(target._id) }, question: "PRIVATE review" };
  f.rowsFor("automation_reviews").push(review, { ...review, captureId: "b".repeat(64) }, { ...review, sourceUpdateId: "other" });
  f.job.result.effects = [{ kind: "task_updated", taskId: String(target._id) }];
  assert.equal((await f.read()).status, "needs_review");
  assert.deepEqual((await f.read()).taskIds, [String(changed._id)]);
  target.aiPrivate = true;
  assert.equal((await f.read()).status, "applied");
  changed.aiPrivate = true;
  assert.equal((await f.read()).status, "recorded");
  review.state = "dismissed";
  target.aiPrivate = false;
  const dismissed = await f.read();
  assert.equal(dismissed.status, "recorded");
  assert.match(dismissed.message, /dismissed/);
  assert.deepEqual(dismissed.taskIds, []);
});

test("event-only processing is recorded without mutating the update or retrying the job", async () => {
  const f = fixture();
  f.rowsFor("update_captures")[0].taskAutomationPlan.events = [{ kind: "activity", title: "PRIVATE workout" }];
  f.job.result = await tasks.processCaptureAutomation(f.job, { db: f.db });
  const before = JSON.stringify([...f.tables]);
  const result = await f.read();
  assert.equal(result.status, "recorded");
  assert.deepEqual(result.taskIds, []);
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE/);
  assert.deepEqual(await f.read(), result);
  assert.equal(JSON.stringify([...f.tables]), before);
});

test("unavailable receipts do not distinguish missing, private, foreign or invalid sources", async () => {
  const f = fixture();
  const missing = await getReceipt(f.db, workspaceSlug, "other@example.test", { updateId });
  assert.equal(missing.status, "unavailable");
  assert.equal(missing.revision, null);
  for (const [row, changes] of [[f.source, { createdBy: "bob@example.test" }], [f.source, { aiPrivate: true }],
    [f.source, { inputMethod: "typed" }], [f.source, { workspaceSlug: "other" }],
    [f.rowsFor("workspaces")[0], { isPersonal: false }], [f.rowsFor("organizations")[0], { ownerEmail: "bob@example.test" }],
    [f.job.result, { skipped: "source_excluded_from_ai" }]]) {
    const previous = { ...row };
    Object.assign(row, changes);
    assert.deepEqual(await f.read(), structuredClone(missing));
    for (const key of Object.keys(changes)) row[key] = previous[key];
  }
  for (const options of [{ updateId: { $ne: null } }, { revision: -1 }, { revision: 3 }, { revision: "2" }]) {
    assert.equal((await f.read(options)).status, "unavailable");
  }
  f.rowsFor("workspace_updates").pop();
  assert.deepEqual(await f.read(), structuredClone(missing));
});

test("a superseded revision or mid-read correction never returns the old or new task IDs", async () => {
  for (const [changes, status] of [[{ mcpRevision: 3, captureId: "b".repeat(64) }, "superseded"], [{ aiPrivate: true }, "unavailable"]]) {
    const f = fixture();
    f.rowsFor("workspace_tasks").push({ _id: new ObjectId(), workspaceSlug, sourceUpdateId: updateId, sourceCaptureIds: [captureId] });
    const stale = await f.read({ revision: 1 });
    assert.equal(stale.status, "superseded");
    assert.equal(stale.revision, 1);
    assert.deepEqual(stale.taskIds, []);
    const collection = f.db.collection;
    f.db.collection = name => {
      if (name === "workspace_tasks") Object.assign(f.source, changes);
      return collection(name);
    };
    const receipt = await f.read({ revision: 2 });
    assert.equal(receipt.status, status);
    assert.equal(receipt.revision, 2);
    assert.deepEqual(receipt.taskIds, []);
  }
});
