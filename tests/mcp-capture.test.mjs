import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash, randomUUID } from "node:crypto";
import { ObjectId } from "mongodb";
import { loadModule, memoryDatabase } from "./helpers/automation-fixture.mjs";

const email = "owner@example.test";
const workspace = { name: "Personal", slug: "mine", organizationSlug: "private-org", isPersonal: true };
const shared = { name: "Team", slug: "team", organizationSlug: "shared-org" };
const original = { email, workspace, requestId: "turn:1", text: "I need to finish the checkout fix." };
const correction = { ...original, requestId: "turn:2", expectedRevision: 1, text: "I already finished the checkout fix." };

async function fixture() {
  const store = memoryDatabase({
    organizations: [{ slug: workspace.organizationSlug, ownerEmail: email, members: [] }],
    workspaces: [workspace, shared]
  });
  const background = [], cleared = [], plans = [];
  let authorized = true;
  const dependencies = {
    "node:crypto": { createHash, randomUUID }, mongodb: { ObjectId },
    "@/lib/mongodb": { getDatabase: async () => store.db },
    "@/lib/data": {
      getAuthorizedOwnerWorkspace: async (slug, user, options) => slug === workspace.slug && user === email && options?.includePersonal,
      getCaptureContext: async (user, options) => ({ workspaces: !authorized ? [] : options?.includePersonal && user === email ? [workspace, shared] : [shared] })
    },
    "@/lib/ai-models": { textModelOptions: () => ({}) },
    "@/lib/openai": { openai: { responses: { create: async input => {
      const source = JSON.parse(input.input[1].content[0].text);
      plans.push(source);
      const title = "Fix checkout";
      const existing = source.tasks.find(task => task.title === title);
      const action = { action: existing ? "update" : "create", taskId: existing?.id || null, title: existing ? null : title,
        status: source.originalUpdate.includes("already finished") ? "done" : "open",
        evidenceQuote: source.originalUpdate, dueDate: null, assigneeEmail: null, description: null, confidence: .99 };
      return { output_text: JSON.stringify({ summary: source.originalUpdate, actions: [action] }) };
    } } } },
    "@/lib/automation-background": { startAutomationInBackground: input => background.push(input) },
    "@/lib/user-display-name": { getDisplayNameFromEmail: () => "Owner" },
    "@/lib/update-routing": { CAPTURE_LIMITS: { text: 30000 } },
    "@/lib/rag": { clearWorkspaceChunksForSource: async item => cleared.push(item.sourceId) }
  };
  const queue = dependencies["@/lib/automation-jobs"] = await loadModule("lib/automation-jobs.js", dependencies);
  dependencies["@/lib/capture-persistence"] = await loadModule("lib/capture-persistence.js", dependencies);
  const captures = await loadModule("lib/mcp/capture.js", dependencies);
  const tasks = await loadModule("lib/automation-tasks.js", dependencies);
  const run = result => tasks.processCaptureAutomation(store.rowsFor("automation_jobs").find(job => job.payload.captureId === result.captureId));
  return { ...store, ...captures, ...tasks, queue, background, plans, cleared, run, revoke() { authorized = false; } };
}

test("ChatGPT retries and corrections produce one current source and immutable prior evidence", async () => {
  const f = await fixture();
  const [first, retry] = await Promise.all([f.recordUpdate(original), f.recordUpdate(original)]);
  assert.equal(first.updateId, retry.updateId);
  assert.equal(first.revision, 1);
  assert.equal(first.automationState, "queued");
  assert.equal(f.background.length, 1);
  assert.equal(f.rowsFor("workspace_updates").length, 1);
  assert.equal(f.rowsFor("automation_jobs").length, 1);
  await assert.rejects(f.recordUpdate({ ...original, text: "Different text" }), { status: 409 });
  const input = { ...correction, updateId: first.updateId };
  const second = await f.correctUpdate(input);
  assert.equal(second.revision, 2);
  assert.equal(second.updateId, first.updateId);
  assert.notEqual(second.captureId, first.captureId);
  assert.equal((await f.correctUpdate(input)).replayed, true);
  assert.equal((await f.recordUpdate(original)).revision, 2);
  await assert.rejects(f.correctUpdate({ ...input, requestId: "stale" }), { status: 409 });
  assert.equal(f.rowsFor("workspace_updates").length, 1);
  assert.equal(f.rowsFor("workspace_updates")[0].body, input.text);
  assert.equal(f.rowsFor("update_captures")[0].text, original.text);
  assert.equal(f.rowsFor("update_captures").length, 2);
  assert.equal(f.rowsFor("automation_jobs").length, 2);
  assert.deepEqual(f.cleared, [first.updateId]);
  assert.equal((await f.run(first)).skipped, "superseded");
  assert.equal(f.plans.length, 0);
});

test("neither cross-workspace nor cross-user, private, browser or revoked edits are accepted", async () => {
  const f = await fixture();
  const first = await f.recordUpdate(original);
  const input = { ...correction, updateId: first.updateId };
  await assert.rejects(f.recordUpdate({ ...original, requestId: "team", workspace: shared }), { status: 403 });
  await assert.rejects(f.correctUpdate({ ...input, workspace: { ...shared, isPersonal: true } }), { status: 403 });
  await assert.rejects(f.correctUpdate({ ...input, email: "other@example.test" }), { status: 403 });
  const source = f.rowsFor("workspace_updates")[0];
  source.createdBy = "other@example.test";
  await assert.rejects(f.correctUpdate(input), { status: 404 });
  source.createdBy = email;
  source.aiPrivate = true;
  await assert.rejects(f.correctUpdate(input), { status: 404 });
  source.aiPrivate = false;
  source.inputMethod = "typed";
  await assert.rejects(f.correctUpdate(input), { status: 404 });
  f.revoke();
  await assert.rejects(f.recordUpdate(original), { status: 403 });
  await assert.rejects(f.correctUpdate(input), { status: 403 });
  assert.equal(f.rowsFor("update_captures").length, 1);
});

test("a ChatGPT correction updates one linked ticket, while a later manual edit requires owner review", async () => {
  const f = await fixture();
  const first = await f.recordUpdate(original);
  await f.run(first);
  const task = f.rowsFor("workspace_tasks")[0];
  assert.equal(task.status, "open");
  const second = await f.correctUpdate({ ...correction, updateId: first.updateId });
  await f.run(second);
  assert.equal(f.plans[1].correctionForTaskIds[0], String(task._id));
  assert.equal(task.status, "done");
  assert.equal(task.sourceQuote, correction.text);
  assert.equal(f.rowsFor("workspace_tasks").length, 1);
  task.updatedAt = new Date(+task.updatedAt + 1000);
  task.status = "in_progress";
  const third = await f.correctUpdate({ ...original, requestId: "turn:3", updateId: first.updateId, expectedRevision: 2 });
  const result = await f.run(third);
  assert.equal(task.status, "in_progress");
  assert.equal(result.reviews.length, 1);
  const review = f.rowsFor("automation_reviews")[0];
  await assert.rejects(f.applyTaskProposal(review, { ownerEmail: "other@example.test" }), /owner/);
  await f.applyTaskProposal(review, { ownerEmail: email });
  assert.equal(task.status, "open");
  assert.equal(f.rowsFor("workspace_tasks").length, 1);
});

test("the reconciliation worker repairs a stopped MCP writer after evidence publication", async () => {
  const f = await fixture();
  const first = await f.recordUpdate(original);
  // Simulate termination between the CAS and publishing the automation outbox.
  const source = f.rowsFor("workspace_updates")[0];
  source.mcpPending = true;
  const capture = f.rowsFor("update_captures")[0];
  capture.status = "staged";
  delete capture.automationState;
  f.rowsFor("automation_jobs").length = 0;
  await f.queue.reconcileCaptureJobs();
  await f.queue.reconcileCaptureJobs();
  assert.equal(capture.status, "saved");
  assert.equal(capture.automationState, "queued");
  assert.equal(source.mcpPending, undefined);
  assert.equal(f.rowsFor("automation_jobs").length, 1);
  assert.equal(f.rowsFor("automation_jobs")[0].payload.captureId, first.captureId);
});

test("concurrent corrections to the same revision cannot silently overwrite each other", async () => {
  const f = await fixture();
  const { updateId } = await f.recordUpdate(original);
  const attempts = await Promise.allSettled([
    f.correctUpdate({ ...correction, updateId }),
    f.correctUpdate({ ...correction, updateId, text: "Actually, it is in progress.", requestId: "turn:3" })
  ]);
  assert.equal(attempts.filter(item => item.status === "fulfilled").length, 1);
  assert.equal(attempts.find(item => item.status === "rejected").reason.status, 409);
  assert.equal(f.rowsFor("workspace_updates")[0].mcpRevision, 2);
  assert.equal(f.rowsFor("automation_jobs").length, 2);
});

test("older embedding results cannot mask a correction when the update ID is unchanged", async () => {
  const id = String(new ObjectId());
  const update = {
    id, workspaceSlug: workspace.slug, body: correction.text, reviewState: "needs_review",
    mcpRevision: 2, createdAt: new Date(), createdByName: "Owner"
  };
  let chunks = [{ sourceType: "update", sourceId: id, text: original.text, mcpRevision: 1 }];
  let modelCalls = 0;
  const collection = {
    find: () => ({ toArray: async () => chunks }),
    deleteMany: async () => { chunks = []; },
    insertMany: async records => { chunks.push(...records); }
  };
  const rag = await loadModule("lib/rag.js", {
    "@/lib/mongodb": { getDatabase: async () => ({ collection: () => collection }) },
    "@/lib/ai-models": { AI_CONFIG: { embedding: "test" } },
    "@/lib/openai": { openai: { embeddings: { create: async () => {
      modelCalls++;
      return { data: [{ embedding: [1, 0] }] };
    } } } }
  });
  const input = { workspaceSlug: workspace.slug, updates: [update], files: [] };
  await rag.ensureWorkspaceChunkCoverage(input);
  await rag.ensureWorkspaceChunkCoverage(input);
  assert.equal(modelCalls, 1);
  assert.equal(chunks.length, 1);
  assert.equal(chunks[0].mcpRevision, 2);
  assert.ok(chunks[0].text.includes(correction.text));
});
