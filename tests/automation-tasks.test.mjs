import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import vm from "node:vm";
import { ObjectId } from "mongodb";
import { loadModule } from "./helpers/automation-fixture.mjs";

const id = "a".repeat(64);
const updateId = new ObjectId(createHash("sha256").update(`${id}:update`).digest("hex").slice(0, 24));
const owner = "owner@example.test";
const contributor = "field@example.test";
const engineer = "maya@example.test";
const taskId = new ObjectId("111111111111111111111111");
const action = overrides => ({ action: "create", taskId: null, title: "Arrange pump delivery", description: "Arrange the delayed pump delivery.", status: "open", assigneeEmail: engineer, dueDate: "2026-12-09", confidence: .98, evidenceQuote: "Maya needs to arrange pump delivery by 2026-12-09.", reason: "The update explicitly requests this work.", question: null, ...overrides });
const task = overrides => ({ _id: taskId, workspaceSlug: "site", organizationSlug: "org", workspaceName: "Site", title: "Pump delivery", description: "Original human description", status: "open", assigneeEmail: engineer, assigneeName: "Maya", dueDate: new Date("2026-12-09"), createdAt: new Date("2026-12-01"), completedAt: null, ...overrides });

function equal(left, right) {
  if (left instanceof ObjectId || right instanceof ObjectId) return String(left) === String(right);
  if (left instanceof Date || right instanceof Date) return +new Date(left) === +new Date(right);
  return left === right || (left == null && right == null);
}
function matches(row, query) {
  return Object.entries(query).every(([key, expected]) => {
    if (key === "$or") return expected.some(option => matches(row, option));
    const value = row[key];
    if (expected && typeof expected === "object" && !(expected instanceof Date) && !(expected instanceof ObjectId)) {
      if ("$in" in expected) return expected.$in.some(candidate => equal(value, candidate));
      if ("$exists" in expected) return expected.$exists === (value !== undefined);
      if ("$gt" in expected) return value > expected.$gt;
      if ("$lte" in expected) return value <= expected.$lte;
    }
    return equal(value, expected);
  });
}

async function fixture({ actions = [action()], tasks = [], body = action().evidenceQuote, onModel = null, failModel = false, privateSource = false, inactive = false, unauthorized = false, files = [] } = {}) {
  const workspace = { slug: "site", name: "Site", organizationSlug: "org", members: [owner, contributor, engineer].map(email => ({ email, name: email === engineer ? "Maya" : "Member", status: "active", role: email === owner ? "owner" : "member" })) };
  const rows = {
    workspaces: [workspace],
    organizations: [{ slug: "org", ownerEmail: owner, ownerName: "Owner", members: [owner, contributor, engineer].map(email => ({ email, status: "active", role: email === owner ? "owner" : "member" })) }],
    update_captures: [{ _id: id, workspaceSlug: "site", committedWorkspaceSlug: "site", status: "saved", text: body, createdAt: new Date("2026-12-07T12:00:00Z"), createdBy: contributor, images: [] }],
    workspace_updates: [{ _id: updateId, captureId: id, workspaceSlug: "site", aiPrivate: privateSource, body }], workspace_files: files,
    workspace_tasks: tasks, automation_reviews: []
  };
  function collection(name) {
    if (!rows[name]) rows[name] = [];
    return {
      find: query => ({ sort() { return this; }, limit() { return this; }, toArray: async () => rows[name].filter(row => matches(row, query)).map(row => ({ ...row })) }),
      findOne: async query => { const row = rows[name].find(row => matches(row, query)); return row ? { ...row } : null; },
      updateOne: async (query, mutation, options = {}) => {
        let row = rows[name].find(row => matches(row, query)); let upserted = false;
        if (!row && options.upsert) { row = { ...query, ...mutation.$setOnInsert }; rows[name].push(row); upserted = true; }
        if (row) {
          Object.assign(row, mutation.$set);
          for (const [key, item] of Object.entries(mutation.$addToSet || {})) { row[key] = [...(row[key] || [])]; if (!row[key].some(existing => equal(existing, item))) row[key].push(item); }
        }
        return { matchedCount: row && !upserted ? 1 : 0, upsertedCount: upserted ? 1 : 0 };
      },
      findOneAndUpdate: async (query, mutation) => { const row = rows[name].find(row => matches(row, query)); if (!row) return null; Object.assign(row, mutation.$set); return { ...row }; }
    };
  }
  const db = { collection };
  let modelCalls = 0; let input;
  const mocks = {
    "@/lib/mcp/events": await loadModule("lib/mcp/events.js", {}),
    "node:crypto": { createHash, randomUUID }, mongodb: { ObjectId }, "@/lib/mongodb": { getDatabase: async () => db },
    "@/lib/data": { getAuthorizedOwnerWorkspace: async (slug, actor) => !unauthorized && slug === "site" && actor === owner ? workspace : null, getCaptureContext: async () => ({ workspaces: inactive ? [] : [workspace] }) },
    "@/lib/openai": { openai: { responses: { create: async args => { modelCalls++; input = args.input; if (onModel) await onModel(rows); if (failModel) throw new Error("Model unavailable"); return { output_text: JSON.stringify({ summary: "Task evidence interpreted.", actions }) }; } } } },
    "@/lib/ai-models": { textModelOptions: () => ({ model: "test-model" }) }
  };
  const context = vm.createContext({ Date, Buffer, console, Number, Set, Map });
  const taskModule = new vm.SourceTextModule(await readFile(new URL("../lib/automation-tasks.js", import.meta.url), "utf8"), { context });
  await taskModule.link(specifier => new vm.SyntheticModule(Object.keys(mocks[specifier]), function () { for (const [key, value] of Object.entries(mocks[specifier])) this.setExport(key, value); }, { context }));
  await taskModule.evaluate();
  return { processor: taskModule.namespace, rows, db, job: { _id: "job", key: `capture:${id}`, workspaceSlug: "site", payload: { captureId: id }, requestedBy: "not-an-owner@example.test" }, modelCalls: () => modelCalls, input: () => input };
}

test("a grounded field update creates a ticket once and uses its stable stored plan on retry", async () => {
  const env = await fixture();
  const result = await env.processor.processCaptureAutomation(env.job);
  assert.equal(result.effects[0].kind, "task_created");
  assert.equal(env.rows.workspace_tasks.length, 1);
  assert.equal(env.rows.workspace_tasks[0].assigneeEmail, engineer);
  assert.equal(env.rows.workspace_tasks[0].sourceUpdateId, String(updateId));
  assert.equal(env.rows.workspace_tasks[0].dueDate.toISOString(), "2026-12-09T00:00:00.000Z");
  await env.processor.processCaptureAutomation(env.job);
  assert.equal(env.rows.workspace_tasks.length, 1);
  assert.equal(env.modelCalls(), 1);
});

test("clear completion updates the existing ticket and preserves its human title, description and assignee", async () => {
  const completion = "Pump delivery task is complete.";
  const env = await fixture({ body: completion, tasks: [task()], actions: [action({ action: "update", taskId: String(taskId), title: null, description: null, status: "done", assigneeEmail: null, dueDate: null, evidenceQuote: completion })] });
  const result = await env.processor.processCaptureAutomation(env.job);
  assert.equal(result.effects[0].kind, "task_updated"); assert.equal(env.rows.workspace_tasks.length, 1);
  assert.equal(env.rows.workspace_tasks[0].status, "done"); assert.equal(env.rows.workspace_tasks[0].description, "Original human description");
  assert.equal(env.rows.workspace_tasks[0].assigneeEmail, engineer);
  assert.equal(env.rows.workspace_tasks[0].sourceUpdateIds[0], String(updateId));
  await env.processor.processCaptureAutomation(env.job);
  assert.equal(env.rows.automation_reviews.length, 0); assert.equal(env.modelCalls(), 1);
});

test("uncertain, cross-workspace, invalid-date, unsupported and inactive-assignee actions become reviews", async () => {
  const invalid = [
    action({ confidence: .8 }), action({ action: "update", taskId: "222222222222222222222222" }),
    action({ dueDate: "2026-02-30" }), action({ assigneeEmail: "outsider@example.test" }), action({ status: "cancelled" }),
    action({ evidenceQuote: "A fact that was not stated" }), action({ action: "clarify", question: "Which delivery is this?" })
  ];
  for (const proposal of invalid) {
    const env = await fixture({ actions: [proposal] });
    const result = await env.processor.processCaptureAutomation(env.job);
    assert.equal(result.effects[0].kind, "review_requested"); assert.equal(env.rows.workspace_tasks.length, 0);
    assert.equal(env.rows.automation_reviews[0].workspaceSlug, "site");
    await env.processor.processCaptureAutomation(env.job); assert.equal(env.rows.automation_reviews.length, 1);
  }
});

test("photo-only observations require review instead of automatically claiming a task is completed", async () => {
  const env = await fixture({ body: "", tasks: [task()], actions: [action({ action: "update", taskId: String(taskId), status: "done", evidenceQuote: "Inspection looks complete" })] });
  const result = await env.processor.processCaptureAutomation(env.job);
  assert.equal(result.effects[0].kind, "review_requested"); assert.equal(env.rows.workspace_tasks[0].status, "open");
});

test("AI outage leaves the original intact and does not create tasks or a false completed plan", async () => {
  const env = await fixture({ failModel: true });
  await assert.rejects(env.processor.processCaptureAutomation(env.job), /Model unavailable/);
  assert.equal(env.rows.workspace_tasks.length, 0); assert.equal(env.rows.update_captures[0].status, "saved");
  assert.equal(env.rows.update_captures[0].taskAutomationPlan, undefined);
});

test("human task edits win a race and the stored original snapshot protects retries too", async () => {
  const completion = "Pump delivery task is complete.";
  const env = await fixture({ body: completion, tasks: [task()], actions: [action({ action: "update", taskId: String(taskId), title: null, description: null, status: "done", assigneeEmail: null, dueDate: null, evidenceQuote: completion })], onModel: rows => { rows.workspace_tasks[0].description = "Human update made during model call"; } });
  const result = await env.processor.processCaptureAutomation(env.job);
  assert.equal(result.effects[0].kind, "review_requested"); assert.equal(env.rows.workspace_tasks[0].status, "open");
  assert.equal(env.rows.workspace_tasks[0].description, "Human update made during model call");
  await env.processor.processCaptureAutomation(env.job);
  assert.equal(env.rows.workspace_tasks[0].status, "open"); assert.equal(env.rows.automation_reviews.length, 1);
});

test("current source privacy, membership, workspace and paid-owner scope are enforced before the AI call", async () => {
  for (const options of [{ privateSource: true }, { files: [{ workspaceSlug: "site", captureId: id, aiPrivate: true }] }]) {
    const env = await fixture(options); const result = await env.processor.processCaptureAutomation(env.job);
    assert.equal(result.skipped, "source_excluded_from_ai"); assert.equal(env.modelCalls(), 0);
  }
  for (const options of [{ unauthorized: true }, { inactive: true }]) {
    const env = await fixture(options); await assert.rejects(env.processor.processCaptureAutomation(env.job), /authorized/); assert.equal(env.modelCalls(), 0);
  }
  const env = await fixture(); await assert.rejects(env.processor.processCaptureAutomation({ ...env.job, workspaceSlug: "outsider" }), /Saved capture/); assert.equal(env.modelCalls(), 0);
});

test("tasks derived from private evidence are excluded from model input and cannot be targeted", async () => {
  const hiddenSource = new ObjectId("333333333333333333333333");
  const env = await fixture({ tasks: [task({ title: "SECRET PRIVATE TASK", sourceUpdateId: String(hiddenSource) })], actions: [action({ action: "update", taskId: String(taskId), status: "done" })] });
  env.rows.workspace_updates.push({ _id: hiddenSource, workspaceSlug: "site", aiPrivate: true });
  const result = await env.processor.processCaptureAutomation(env.job);
  assert.doesNotMatch(JSON.stringify(env.input()), /SECRET PRIVATE TASK/);
  assert.equal(result.effects[0].kind, "review_requested"); assert.equal(env.rows.workspace_tasks[0].status, "open");
});

test("owner approval applies one visible task proposal and rejects other actors", async () => {
  const env = await fixture({ actions: [action({ confidence: .8 })] });
  await env.processor.processCaptureAutomation(env.job);
  const review = { ...env.rows.automation_reviews[0] };
  await assert.rejects(env.processor.applyTaskProposal(review, { ownerEmail: contributor, db: env.db }), /Only the current organization owner/);
  const result = await env.processor.applyTaskProposal(review, { ownerEmail: owner, db: env.db });
  assert.equal(result.effects[0].kind, "task_created"); assert.equal(env.rows.automation_reviews[0].state, "approved");
  assert.equal(env.rows.workspace_tasks.length, 1);
});

test("a lost worker lease prevents plan persistence and task writes", async () => {
  const env = await fixture();
  await assert.rejects(env.processor.processCaptureAutomation(env.job, { assertLease: async () => { throw new Error("Lease expired"); } }), /Lease expired/);
  assert.equal(env.rows.workspace_tasks.length, 0); assert.equal(env.rows.update_captures[0].taskAutomationPlan, undefined);
});

test("stale applying owner reviews recover safely without duplicating their already-created task", async () => {
  const env = await fixture({ actions: [action({ confidence: .8 })] });
  await env.processor.processCaptureAutomation(env.job);
  const original = { ...env.rows.automation_reviews[0] };
  await env.processor.applyTaskProposal(original, { ownerEmail: owner, db: env.db });
  const row = env.rows.automation_reviews[0];
  row.state = "applying"; row.reviewLeaseUntil = new Date(Date.now() - 1000);
  await env.processor.applyTaskProposal({ ...row }, { ownerEmail: owner, db: env.db });
  assert.equal(env.rows.workspace_tasks.length, 1); assert.equal(row.state, "approved");
});
