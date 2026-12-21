import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { test } from "node:test";
import vm from "node:vm";
import { ObjectId } from "mongodb";

const owner = "owner@example.test";
const ownerRequest = (body = {}, email = owner) => ({ auth: email ? { user: { email } } : null, url: "https://collato.test/api/workspace-automation?workspaceSlug=site", json: async () => ({ workspaceSlug: "site", ...body }) });
const same = (left, right) => left instanceof ObjectId || right instanceof ObjectId ? String(left) === String(right) : left === right;
function matches(doc, filter) {
  return Object.entries(filter).every(([key, value]) => {
    if (value && typeof value === "object" && !(value instanceof ObjectId) && !(value instanceof Date)) {
      if ("$in" in value) return value.$in.some(item => same(doc[key], item));
    }
    return same(doc[key], value);
  });
}
async function fixture() {
  const records = { automation_jobs: [], automation_reviews: [], automation_artifacts: [], automation_settings: [] };
  const calls = { reads: [], writes: [], workers: [], background: [], proposals: [] };
  function collection(name) {
    const items = records[name] ||= [];
    return {
      find(filter) { calls.reads.push({ name, filter }); let result = items.filter(item => matches(item, filter)); return { sort() { return this; }, limit(count) { result = result.slice(0, count); return this; }, async toArray() { return result; } }; },
      async findOne(filter) { calls.reads.push({ name, filter }); return items.find(item => matches(item, filter)) || null; },
      async updateOne(filter, update, options = {}) {
        calls.writes.push({ name, filter, update });
        let record = items.find(item => matches(item, filter));
        if (!record && options.upsert) { record = { ...filter, ...update.$setOnInsert }; items.push(record); }
        if (!record) return { matchedCount: 0 };
        Object.assign(record, update.$set || {}); return { matchedCount: 1 };
      },
      async updateMany(filter, update) { const selected = items.filter(item => matches(item, filter)); selected.forEach(item => Object.assign(item, update.$set)); calls.writes.push({ name, filter, update }); return { matchedCount: selected.length }; },
      async findOneAndUpdate(filter, update) { const item = items.find(candidate => matches(candidate, filter)); if (!item) return null; Object.assign(item, update.$set || {}); calls.writes.push({ name, filter, update }); return item; }
    };
  }
  const context = vm.createContext({ console, Date, Buffer, URL });
  const mocks = {
    "node:crypto": { createHash, randomUUID },
    "mongodb": { ObjectId },
    "next/server": { NextResponse: { json: (body, options = {}) => ({ body, status: options.status || 200, headers: options.headers || {} }) } },
    "@/auth": { auth: handler => handler },
    "@/lib/mongodb": { getDatabase: async () => ({ collection }) },
    "@/lib/data": { getAuthorizedOwnerWorkspace: async (slug, email) => slug === "site" && email === owner ? { slug: "site" } : null },
    "@/lib/automation-worker": { runAutomationWorker: async input => { calls.workers.push(input); return { processed: 1 }; } },
    "@/lib/automation-background": { startAutomationInBackground: input => { calls.background.push(input); } },
    "@/lib/automation-tasks": { applyTaskProposal: async (review, input) => { await input.assertLease(); calls.proposals.push({ review, input }); return { effects: [{ kind: "task_updated" }] }; } }
  };
  const synthetic = specifier => {
    const values = mocks[specifier]; assert.ok(values, `Missing dependency ${specifier}`);
    return new vm.SyntheticModule(Object.keys(values), function () { for (const [key, value] of Object.entries(values)) this.setExport(key, value); }, { context });
  };
  const queue = new vm.SourceTextModule(await readFile(new URL("../lib/automation-jobs.js", import.meta.url), "utf8"), { context });
  await queue.link(synthetic); await queue.evaluate();
  mocks["@/lib/automation-jobs"] = { enqueueAutomationJob: queue.namespace.enqueueAutomationJob, isAutomationId: queue.namespace.isAutomationId, retryAutomationJob: queue.namespace.retryAutomationJob };
  const route = new vm.SourceTextModule(await readFile(new URL("../app/api/workspace-automation/route.js", import.meta.url), "utf8"), { context });
  await route.link(synthetic); await route.evaluate();
  return { api: route.namespace, records, calls };
}

test("workbench API denies anonymous, contributor and admin calls before reading work or invoking workers", async () => {
  const { api, calls } = await fixture();
  for (const email of [null, "member@example.test", "admin@example.test"]) {
    const expected = email ? 403 : 401;
    assert.equal((await api.GET(ownerRequest({}, email))).status, expected);
    for (const action of ["ask", "run", "retry", "settings", "review"]) assert.equal((await api.POST(ownerRequest({ action, role: "owner" }, email))).status, expected);
  }
  assert.equal(calls.reads.length, 0); assert.equal(calls.writes.length, 0); assert.equal(calls.workers.length, 0); assert.equal(calls.background.length, 0);
});

test("workbench GET exposes only authorized workspace jobs, reviews and outputs", async () => {
  const { api, records, calls } = await fixture();
  for (const workspaceSlug of ["site", "other"]) {
    records.automation_jobs.push({ _id: workspaceSlug.repeat(20).slice(0, 64), workspaceSlug, kind: "assistant", payload: { message: `${workspaceSlug} instruction`, secret: "must-not-be-serialized" }, state: "queued", createdAt: new Date() });
    records.automation_reviews.push({ _id: new ObjectId(), workspaceSlug, state: "pending", kind: "clarification", question: `${workspaceSlug} question` });
    records.automation_artifacts.push({ _id: new ObjectId(), workspaceSlug, title: `${workspaceSlug} output`, content: "Saved workspace content", format: "markdown" });
  }
  const result = await api.GET(ownerRequest());
  assert.equal(result.status, 200); assert.equal(result.body.jobs.length, 1); assert.equal(result.body.reviews.length, 1); assert.equal(result.body.artifacts.length, 1);
  assert.equal(result.body.jobs[0].message, "site instruction");
  assert.equal(JSON.stringify(result.body).includes("other instruction"), false);
  assert.equal(JSON.stringify(result.body).includes("must-not-be-serialized"), false);
  assert.equal(result.headers["Cache-Control"], "private, no-store");
});

test("owner asks queue one immutable instruction scoped to the authenticated owner", async () => {
  const { api, records, calls } = await fixture();
  const input = { action: "ask", requestKey: "request-key-1234567890", message: "  Save a handover brief.  ", requestedBy: "attacker@example.test", payload: { workspaceSlug: "other" } };
  assert.equal((await api.POST(ownerRequest(input))).status, 202);
  assert.equal(calls.background.length, 1); assert.equal(calls.background[0].workspaceSlug, "site");
  assert.equal((await api.POST(ownerRequest(input))).status, 202);
  assert.equal(calls.background.length, 2); assert.equal(calls.background[0].jobId, calls.background[1].jobId);
  assert.equal(records.automation_jobs.length, 1);
  assert.equal(records.automation_jobs[0].requestedBy, owner);
  assert.equal(records.automation_jobs[0].workspaceSlug, "site");
  assert.equal(records.automation_jobs[0].payload.message, "Save a handover brief.");
  assert.equal((await api.POST(ownerRequest({ ...input, message: "A different operation" }))).status, 409);
  assert.equal(records.automation_jobs[0].payload.message, "Save a handover brief.");
});

test("owner Run ignores forged global scope and cross-workspace job retry is rejected", async () => {
  const { api, calls, records } = await fixture();
  const otherId = "a".repeat(64);
  records.automation_jobs.push({ _id: otherId, workspaceSlug: "other", state: "failed" });
  assert.equal((await api.POST(ownerRequest({ action: "run", limit: 9999, jobId: otherId, includeScheduling: false }))).status, 200);
  assert.equal(calls.workers.length, 1); assert.equal(calls.workers[0].workspaceSlug, "site"); assert.equal(calls.workers[0].limit, 3); assert.equal(calls.workers[0].jobId, undefined);
  assert.equal((await api.POST(ownerRequest({ action: "retry", jobId: otherId }))).status, 409);
  assert.equal(records.automation_jobs[0].state, "failed");
});

test("cross-workspace reviews cannot be approved or dismissed, while own reviews recheck ownership", async () => {
  const { api, calls, records } = await fixture();
  const otherId = new ObjectId(), ownId = new ObjectId();
  records.automation_reviews.push({ _id: otherId, workspaceSlug: "other", kind: "task_proposal", state: "pending" }, { _id: ownId, workspaceSlug: "site", kind: "task_proposal", state: "pending" });
  for (const decision of ["approve", "dismiss"]) assert.equal((await api.POST(ownerRequest({ action: "review", reviewId: String(otherId), decision }))).status, 404);
  assert.equal(calls.proposals.length, 0);
  assert.equal((await api.POST(ownerRequest({ action: "review", reviewId: String(ownId), decision: "approve", answer: "The pump delivery task" }))).status, 200);
  assert.equal(calls.proposals.length, 1); assert.equal(calls.proposals[0].input.ownerEmail, owner);
});

test("paused workspaces reject new instructions and settings cannot resume another workspace's jobs", async () => {
  const { api, records } = await fixture();
  records.automation_settings.push({ _id: "site", enabled: false });
  records.automation_jobs.push({ _id: "b".repeat(64), workspaceSlug: "other", state: "blocked" }, { _id: "c".repeat(64), workspaceSlug: "site", state: "blocked" });
  assert.equal((await api.POST(ownerRequest({ action: "ask", requestKey: "request-key-1234567890", message: "Create a task" }))).status, 409);
  assert.equal((await api.POST(ownerRequest({ action: "settings", enabled: true }))).status, 200);
  assert.equal(records.automation_jobs[0].state, "blocked"); assert.equal(records.automation_jobs[1].state, "queued");
});
