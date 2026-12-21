import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash, randomUUID } from "node:crypto";
import { ObjectId } from "mongodb";
import { memoryDatabase, loadModule } from "./helpers/automation-fixture.mjs";

const crypto = { createHash, randomUUID };
async function queueFixture(initial) {
  const fixture = memoryDatabase(initial);
  const queue = await loadModule("lib/automation-jobs.js", { "node:crypto": crypto, "@/lib/mongodb": { getDatabase: async () => fixture.db } });
  return { ...fixture, queue };
}
const request = { workspaceSlug: "one", kind: "assistant", key: "request-one", payload: { message: "Create an inspection checklist." }, requestedBy: "owner@example.test" };

test("durable enqueue is idempotent and an instruction key cannot silently change", async () => {
  const { queue, rowsFor } = await queueFixture();
  const [first, second] = await Promise.all([queue.enqueueAutomationJob(request), queue.enqueueAutomationJob(request)]);
  assert.equal(first.id, second.id); assert.equal(rowsFor("automation_jobs").length, 1);
  await assert.rejects(queue.enqueueAutomationJob({ ...request, payload: { message: "Different instruction" } }), /another instruction/);
});

test("a lease can be claimed once, recovered after expiry, and never completed by its stale worker", async () => {
  const { queue, rowsFor } = await queueFixture(); await queue.enqueueAutomationJob(request);
  const [first, collision] = await Promise.all([queue.claimAutomationJob({ workspaceSlug: "one" }), queue.claimAutomationJob({ workspaceSlug: "one" })]);
  assert.ok(first); assert.equal(collision, null);
  rowsFor("automation_jobs")[0].leaseUntil = new Date(0);
  const replacement = await queue.claimAutomationJob({ workspaceSlug: "one" });
  assert.notEqual(first.leaseToken, replacement.leaseToken);
  await assert.rejects(queue.finishAutomationJob(first, { answer: "stale" }), /another worker/);
  await queue.finishAutomationJob(replacement, { answer: "done" }); assert.equal(rowsFor("automation_jobs")[0].state, "succeeded");
});

test("workspace leases serialize distinct captures while independent workspaces can run", async () => {
  const { queue } = await queueFixture();
  const one = { workspaceSlug: "one", leaseToken: "worker-1" }, two = { workspaceSlug: "one", leaseToken: "worker-2" };
  assert.equal(await queue.claimWorkspaceAutomationLease(one), true);
  assert.equal(await queue.claimWorkspaceAutomationLease(two), false);
  assert.equal(await queue.claimWorkspaceAutomationLease({ ...two, workspaceSlug: "other" }), true);
  await queue.releaseWorkspaceAutomationLease(one); assert.equal(await queue.claimWorkspaceAutomationLease(two), true);
  await assert.rejects(queue.retainWorkspaceAutomationLease(one), /expired/);
});

test("failures retry with bounded attempts and preserve already-applied assistant effects", async () => {
  const { queue, rowsFor } = await queueFixture(); const enqueued = await queue.enqueueAutomationJob(request);
  rowsFor("automation_runs").push({ _id: enqueued.id, effects: [{ kind: "artifact_created", id: "output" }], sources: [] });
  const job = await queue.claimAutomationJob({ workspaceSlug: "one" });
  await queue.failAutomationJob(job, new Error("Database network failure"));
  const stored = rowsFor("automation_jobs")[0]; assert.equal(stored.state, "queued"); assert.ok(stored.availableAt > new Date()); assert.equal(stored.result.partial, true); assert.equal(stored.result.effects.length, 1);
  await queue.retryAutomationJob({ workspaceSlug: "one", jobId: job._id }); const next = await queue.claimAutomationJob({ workspaceSlug: "one" });
  await queue.failAutomationJob(next, Object.assign(new Error("invalid"), { status: 400 })); assert.equal(stored.state, "failed");
});

test("saved capture outbox reconciliation repairs queue acknowledgement failure once", async () => {
  const { queue, rowsFor } = await queueFixture({ update_captures: [{ _id: "capture", status: "saved", workspaceSlug: "one", createdBy: "member@example.test", automationState: "pending", createdAt: new Date() }] });
  assert.equal(await queue.reconcileCaptureJobs({ workspaceSlug: "one" }), 1);
  assert.equal(await queue.reconcileCaptureJobs({ workspaceSlug: "one" }), 0);
  assert.equal(rowsFor("automation_jobs").length, 1); assert.equal(rowsFor("update_captures")[0].automationState, "queued");
});

async function harnessFixture({ responses, tool, initial, privacy = () => "current" }) {
  const fixture = memoryDatabase(initial); let models = 0, tools = 0;
  const run = await loadModule("lib/ai-harness.js", {
    "@/lib/openai": { openai: { responses: { create: async input => { assert.ok(input.tools.length); const response = responses[models++]; if (response instanceof Error) throw response; return typeof response === "function" ? response(input) : response; } } } },
    "@/lib/ai-models": { textModelOptions: () => ({ model: "configured" }) }, "@/lib/mongodb": { getDatabase: async () => fixture.db },
    "@/lib/automation-jobs": { AUTOMATION_LIMITS: { maxTurns: 8, maxTools: 12 }, automationId: value => createHash("sha256").update(value).digest("hex") },
    "@/lib/automation-context": { getAutomationScope: async () => ({ ownerEmail: request.requestedBy, workspace: { name: "One" } }), getAutomationPrivacyVersion: async () => privacy() },
    "@/lib/automation-tools": { AUTOMATION_TOOLS: [{ name: "write_artifact" }], executeAutomationTool: async input => { tools += 1; return tool(input); } }
  });
  return { ...fixture, run, counts: () => ({ models, tools }) };
}
const assistantJob = { _id: "job", workspaceSlug: "one", kind: "assistant", requestedBy: request.requestedBy, payload: request.payload };
const call = { type: "function_call", call_id: "call-one", name: "write_artifact", arguments: JSON.stringify({ title: "Checklist", content: "Check the gate", format: "markdown" }) };

test("the harness executes real tool turns, returns their effects, and replays a completed journal without another model call", async () => {
  const fixture = await harnessFixture({ responses: [{ output: [call], status: "completed" }, input => { assert.ok(input.input.some(item => item.type === "function_call_output")); return { output: [], output_text: "Checklist saved.", status: "completed" }; }], tool: async () => ({ effect: { kind: "artifact_created", id: "artifact" } }) });
  const first = await fixture.run.executeAssistantJob(assistantJob, { assertLease: async () => {} });
  const second = await fixture.run.executeAssistantJob(assistantJob, { assertLease: async () => {} });
  assert.equal(first.effects[0].id, "artifact"); assert.equal(second.answer, "Checklist saved."); assert.deepEqual(fixture.counts(), { models: 2, tools: 1 });
});

test("an interrupted assistant resumes its saved tool result rather than executing its mutation again", async () => {
  const fixture = await harnessFixture({ responses: [{ output: [call], status: "completed" }, new Error("AI outage"), { output: [], output_text: "Saved.", status: "completed" }], tool: async () => ({ effect: { kind: "artifact_created", id: "artifact" } }) });
  await assert.rejects(fixture.run.executeAssistantJob(assistantJob, { assertLease: async () => {} }), /outage/);
  const result = await fixture.run.executeAssistantJob(assistantJob, { assertLease: async () => {} });
  assert.equal(result.effects.length, 1); assert.equal(fixture.counts().tools, 1);
});

test("privacy changes stop a journal before another tool can execute", async () => {
  let privacy = "before";
  const fixture = await harnessFixture({ privacy: () => privacy, responses: [() => { privacy = "after"; return { output: [call], status: "completed" }; }], tool: async () => ({}) });
  await assert.rejects(fixture.run.executeAssistantJob(assistantJob, { assertLease: async () => {} }), error => error.code === "CONTEXT_CHANGED");
  assert.equal(fixture.counts().tools, 0);
});

test("cron requires a configured bearer secret and rejects malformed callers before processing", async () => {
  let work = 0; const environment = { CRON_SECRET: "a-private-automation-secret" };
  const api = await loadModule("app/api/automation/worker/route.js", { "node:crypto": await import("node:crypto"), "next/server": { NextResponse: { json: (body, options = {}) => ({ body, status: options.status || 200 }) } }, "@/lib/automation-worker": { runAutomationWorker: async () => { work++; return { succeeded: 1 }; } } }, { process: { env: environment } });
  const request = token => ({ headers: new Headers(token ? { authorization: token } : {}) });
  assert.equal((await api.GET(request())).status, 401); assert.equal(work, 0);
  assert.equal((await api.POST(request("Bearer a-private-automation-secret"))).status, 200); assert.equal(work, 1);
  environment.CRON_SECRET = ""; assert.equal((await api.GET(request())).status, 503); assert.equal(work, 1);
});
