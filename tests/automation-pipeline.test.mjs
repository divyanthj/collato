import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { ObjectId } from "mongodb";
import PDFDocument from "pdfkit";
import * as docx from "docx";
import vm from "node:vm";
import { test } from "node:test";
import { memoryDatabase, read } from "./helpers/automation-fixture.mjs";

const owner = "owner@example.test", member = "field@example.test", engineer = "maya@example.test";
const foreignOwner = "other-owner@example.test";
const today = new Date().toISOString().slice(0, 10);
const ago = days => new Date(Date.now() - days * 86400000);
const sourceId = captureId => new ObjectId(createHash("sha256").update(`${captureId}:update`).digest("hex").slice(0, 24));

// This is an integration test of the actual module graph. Only external
// boundaries are synthetic: MongoDB, OpenAI responses, application identity /
// context reads, and embedding delivery. Queue, leases, worker, capture planner,
// report scheduler/generation/persistence, assistant loop, and tools are real.
async function graph(boundaries) {
  const context = vm.createContext({ console: { error() {} }, Date, Buffer, Response, URL, File, setInterval, clearInterval });
  const modules = new Map(), synthetic = new Map();
  async function actual(path) {
    if (!modules.has(path)) modules.set(path, (async () => new vm.SourceTextModule(await read(path), { context, identifier: path }))());
    return modules.get(path);
  }
  async function linker(specifier) {
    if (boundaries[specifier]) {
      if (!synthetic.has(specifier)) {
        const value = boundaries[specifier];
        synthetic.set(specifier, new vm.SyntheticModule(Object.keys(value), function () { for (const [key, entry] of Object.entries(value)) this.setExport(key, entry); }, { context, identifier: specifier }));
      }
      return synthetic.get(specifier);
    }
    assert.ok(specifier.startsWith("@/lib/"), `Unexpected unmocked external boundary ${specifier}`);
    return actual(`${specifier.slice(2)}.js`);
  }
  async function load(path) {
    const mod = await actual(path);
    if (mod.status === "unlinked") await mod.link(linker);
    if (mod.status === "linked") await mod.evaluate();
    return mod.namespace;
  }
  return { load };
}

async function environment() {
  const members = [owner, member, engineer].map(email => ({ email, name: email === engineer ? "Maya" : "Team member", role: email === owner ? "owner" : "member", status: "active" }));
  const site = { slug: "site", name: "East Wing", organizationSlug: "org", organizationName: "Northstar", ownerEmail: owner, members, activeMembers: members };
  const other = { slug: "other", name: "Other project", organizationSlug: "foreign", organizationName: "Other organization", ownerEmail: foreignOwner, members: [] };
  const store = memoryDatabase({
    workspaces: [site, other],
    organizations: [{ slug: "org", name: "Northstar", ownerEmail: owner, ownerName: "Owner", members }, { slug: "foreign", name: "Other organization", ownerEmail: foreignOwner, ownerName: "Other owner", members: [] }],
    auth_users: [{ email: engineer, name: "Maya" }],
    workspace_tasks: [{ _id: new ObjectId("ffffffffffffffffffffffff"), workspaceSlug: "other", title: "FOREIGN SECRET TASK", status: "open", createdAt: ago(3), updatedAt: ago(3) }],
    workspace_report_schedules: [{ _id: "other", cadence: "weekly", nextReportDate: today, revision: "foreign", updatedBy: foreignOwner, ownerEmail: foreignOwner }],
    update_captures: [{ _id: "f".repeat(64), workspaceSlug: "other", committedWorkspaceSlug: "other", createdBy: foreignOwner, status: "saved", savedAt: ago(1), createdAt: ago(1), automationState: "pending", text: "FOREIGN SECRET UPDATE", images: [] }]
  });
  const scoped = (name, slug) => store.rowsFor(name).filter(item => item.workspaceSlug === slug);
  const authorized = async (slug, email) => slug === "site" && email === owner ? site : null;
  function details(slug) {
    assert.equal(slug, "site");
    return { workspace: site, organization: store.rowsFor("organizations")[0], permissions: { organizationRole: "owner", canManageWorkspaceMembers: true, canReadKnowledge: true }, files: scoped("workspace_files", slug).map(item => ({ ...item, id: String(item._id) })), updates: scoped("workspace_updates", slug).map(item => ({ ...item, id: String(item._id) })), tasks: scoped("workspace_tasks", slug).map(item => ({ ...item, id: String(item._id) })) };
  }
  const counts = { captures: 0, reports: 0, assistant: 0 };
  const requests = [];
  const boundaries = {
    mongodb: { ObjectId }, "node:crypto": { createHash, randomUUID }, "@/lib/mongodb": { getDatabase: async () => store.db },
    "@/auth": { auth: handler => handler }, "next/server": { NextResponse: { json: (body, options = {}) => new Response(JSON.stringify(body), { status: options.status || 200 }) } },
    pdfkit: { default: PDFDocument }, docx,
    "@/lib/rag": { indexWorkspaceUpdate: async () => {} },
    "@/lib/data": {
      getAuthorizedOwnerWorkspace: authorized,
      getCaptureContext: async email => ({ workspaces: [owner, member, engineer].includes(email) ? [site] : [] }),
      getWorkspaceDetailData: async (slug, email) => await authorized(slug, email) ? details(slug) : null,
      getWorkspaceChatContext: async (slug, email) => {
        assert.ok(await authorized(slug, email));
        const updates = details(slug).updates.filter(item => !item.aiPrivate);
        return { retrievedContext: updates.map(item => `[S1] ${item.body}`).join("\n") || "No field updates yet.", sourceReferences: updates.map(item => ({ sourceType: "update", sourceId: item.id, label: "Field update", href: `/dashboard/${slug}/knowledge` })) };
      },
      getWorkspaceProgressReportContext: async (slug, email, period) => {
        assert.ok(await authorized(slug, email));
        const data = details(slug), updates = data.updates.filter(item => !item.aiPrivate && new Date(item.createdAt).toISOString().slice(0, 10) >= period.start && new Date(item.createdAt).toISOString().slice(0, 10) <= period.end);
        return { workspace: site, counts: { fileCount: 0, updateCount: updates.length, taskCount: data.tasks.length }, retrievedContext: updates.map((item, index) => `[S${index + 1}] ${item.body}`).join("\n"), recentUpdates: "", taskSnapshot: data.tasks.map(task => `${task.title}: ${task.status}`).join("\n"), fileSnapshot: "", overview: { channels: ["Update"], keyPoints: [], actionItems: [], openTaskCount: data.tasks.filter(task => task.status !== "done").length }, sourceLabels: updates.map(() => "Field update"), sources: updates.map((item, index) => ({ ref: `S${index + 1}`, sourceType: "update", sourceId: item.id, label: "Field update", href: `/dashboard/${slug}/knowledge` })), coverage: "Synthetic integration fixture: dated field evidence and current tasks." };
      }
    },
    "@/lib/openai": { openai: { responses: { create: async request => {
      requests.push(request);
      const format = request.text?.format?.name;
      if (format === "capture_task_actions") {
        counts.captures += 1;
        const input = JSON.parse(request.input[1].content[0].text);
        assert.equal(input.workspace.slug, "site"); assert.doesNotMatch(JSON.stringify(input), /FOREIGN SECRET/);
        const completion = input.originalUpdate.includes("is complete");
        const current = input.tasks.find(task => task.title === "Arrange pump delivery");
        return { status: "completed", output_text: JSON.stringify({ summary: "Progress interpreted from the exact field statement.", actions: [{ action: completion ? "update" : "create", taskId: completion ? current.id : null, title: completion ? null : "Arrange pump delivery", description: completion ? null : "Maya needs to arrange pump delivery.", status: completion ? "done" : "open", assigneeEmail: completion ? null : engineer, dueDate: null, confidence: .99, evidenceQuote: input.originalUpdate, reason: "The field update states this explicitly.", question: null }] }) };
      }
      if (format === "workspace_progress_report") {
        counts.reports += 1;
        assert.doesNotMatch(JSON.stringify(request.input), /FOREIGN SECRET/);
        return { status: "completed", output_text: JSON.stringify({ overview: "Maya was asked to arrange pump delivery. [S1]", accomplishments: [], currentFocus: ["Arrange pump delivery. [S1]"], risks: [], nextSteps: ["Confirm delivery."], sourceHighlights: ["Field update [S1]"] }) };
      }
      assert.ok(Array.isArray(request.tools)); counts.assistant += 1;
      assert.doesNotMatch(JSON.stringify(request.input), /FOREIGN SECRET/);
      const outputs = request.input.filter(item => item.type === "function_call_output");
      if (!outputs.some(item => item.call_id === "search-field")) return { status: "completed", output: [{ type: "function_call", call_id: "search-field", name: "search_knowledge", arguments: JSON.stringify({ question: "What needs checking about the pump delivery?" }) }] };
      if (!outputs.some(item => item.call_id === "save-checklist")) return { status: "completed", output: [{ type: "function_call", call_id: "save-checklist", name: "write_artifact", arguments: JSON.stringify({ title: "Pump delivery checklist", content: "# Pump delivery checklist\n\n- Confirm the delivery location.\n- Check the pump on arrival.\n\nBased on the field update.", format: "markdown" }) }] };
      return { status: "completed", output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text: "Saved the pump delivery checklist in this workspace." }] }], output_text: "Saved the pump delivery checklist in this workspace." };
    } } } }
  };
  const modules = await graph(boundaries);
  const worker = await modules.load("lib/automation-worker.js");
  const jobs = await modules.load("lib/automation-jobs.js");
  const reports = await modules.load("lib/automation-reports.js");
  async function addCapture(id, text, daysAgo = 2) {
    await store.db.collection("update_captures").insertOne({ _id: id, workspaceSlug: "site", committedWorkspaceSlug: "site", status: "saved", createdBy: member, createdAt: ago(daysAgo), savedAt: ago(daysAgo), automationState: "pending", text, images: [] });
    await store.db.collection("workspace_updates").insertOne({ _id: sourceId(id), workspaceSlug: "site", workspaceName: site.name, captureId: id, body: text, createdAt: ago(daysAgo), createdBy: member, aiPrivate: false, reviewState: "needs_review", structured: { summary: text, keyPoints: [], actionItems: [] } });
  }
  return { ...store, modules, worker, jobs, reports, addCapture, counts, requests, details };
}

test("saved field capture reconciles into real task creation and a later capture completes that same ticket", async () => {
  const f = await environment();
  await f.addCapture("a".repeat(64), "Maya needs to arrange pump delivery.");
  const first = await f.worker.runAutomationWorker({ workspaceSlug: "site", includeScheduling: false });
  assert.equal(first.reconciled, 1); assert.equal(first.succeeded, 1); assert.equal(first.failed, 0);
  const task = f.rowsFor("workspace_tasks").find(item => item.workspaceSlug === "site");
  assert.equal(task.title, "Arrange pump delivery"); assert.equal(task.status, "open"); assert.equal(task.assigneeEmail, engineer);
  assert.equal(task.sourceUpdateId, String(sourceId("a".repeat(64))));
  assert.equal(f.rowsFor("update_captures").find(item => item._id === "a".repeat(64)).automationState, "completed");
  await f.addCapture("b".repeat(64), "The Arrange pump delivery task is complete.", 1);
  const second = await f.worker.runAutomationWorker({ workspaceSlug: "site", includeScheduling: false });
  assert.equal(second.succeeded, 1); assert.equal(second.failed, 0);
  const updated = f.rowsFor("workspace_tasks").filter(item => item.workspaceSlug === "site");
  assert.equal(updated.length, 1); assert.equal(updated[0].status, "done"); assert.ok(updated[0].completedAt);
  assert.equal(updated[0].assigneeEmail, engineer); assert.equal(updated[0].sourceCaptureIds.length, 2);
  const replay = await f.worker.runAutomationWorker({ workspaceSlug: "site", includeScheduling: false });
  assert.equal(replay.processed, 0); assert.equal(f.counts.captures, 2);
  assert.equal(f.rowsFor("automation_reviews").length, 0);
  assert.equal(f.rowsFor("workspace_tasks").find(item => item.workspaceSlug === "other").status, "open");
  assert.equal(f.rowsFor("update_captures").find(item => item.workspaceSlug === "other").automationState, "pending");
  assert.ok(f.rowsFor("automation_jobs").every(job => job.workspaceSlug === "site" && job.state === "succeeded"));
});

test("a due schedule runs through the actual queue and generator into one exportable draft without touching another workspace", async () => {
  const f = await environment();
  await f.addCapture("c".repeat(64), "Maya needs to arrange pump delivery.");
  const foreignJob = await f.jobs.enqueueAutomationJob({ workspaceSlug: "other", kind: "assistant", key: "foreign-owner-action", requestedBy: foreignOwner, payload: { message: "FOREIGN SECRET INSTRUCTION" } });
  await f.reports.configureReportSchedule({ workspaceSlug: "site", ownerEmail: owner, cadence: "weekly", nextReportDate: today, templateId: "default-progress" });
  const run = await f.worker.runAutomationWorker({ workspaceSlug: "site", limit: 3 });
  assert.equal(run.succeeded, 2); assert.equal(run.failed, 0);
  const drafts = f.rowsFor("workspace_reports");
  assert.equal(drafts.length, 1); assert.equal(drafts[0].state, "draft"); assert.equal(drafts[0].generatedByAutomation, true);
  assert.match(drafts[0].html, /Inspection|pump delivery/); assert.equal(drafts[0].workspaceSlug, "site");
  const schedule = f.rowsFor("workspace_report_schedules").find(item => item._id === "site");
  assert.ok(schedule.nextReportDate > today); assert.equal(schedule.lastReportId, String(drafts[0]._id));
  const repeat = await f.worker.runAutomationWorker({ workspaceSlug: "site" });
  assert.equal(repeat.processed, 0); assert.equal(f.counts.reports, 1); assert.equal(f.rowsFor("workspace_reports").length, 1);
  assert.equal(f.rowsFor("workspace_report_schedules").find(item => item._id === "other").nextReportDate, today);
  const untouched = f.rowsFor("automation_jobs").find(job => job._id === foreignJob.id);
  assert.equal(untouched.state, "queued"); assert.equal(untouched.attempts, 0);
  const exportApi = await f.modules.load("app/api/workspace-reports/[id]/export/route.js");
  const req = { auth: { user: { email: owner } }, url: "https://collato.test/api/export?format=pdf" };
  const pdf = await exportApi.GET(req, { params: { id: String(drafts[0]._id) } });
  assert.equal(pdf.status, 200);
  const bytes = Buffer.from(await pdf.arrayBuffer()); assert.equal(bytes.subarray(0, 4).toString(), "%PDF"); assert.ok(bytes.length > 1000);
});

test("the actual owner assistant searches evidence, executes write_artifact, journals effects, and does not repeat them", async () => {
  const f = await environment();
  await f.addCapture("d".repeat(64), "Maya needs to arrange pump delivery.");
  // Process this capture first so the assistant observes the resulting task.
  await f.worker.runAutomationWorker({ workspaceSlug: "site", includeScheduling: false });
  const input = { workspaceSlug: "site", kind: "assistant", key: "owner-checklist", requestedBy: owner, payload: { message: "Write a useful checklist based on the pump delivery field update." } };
  const assistant = await f.jobs.enqueueAutomationJob(input);
  const result = await f.worker.runAutomationWorker({ workspaceSlug: "site", jobId: assistant.id, includeScheduling: false });
  assert.equal(result.succeeded, 1); assert.equal(result.failed, 0);
  const artifacts = f.rowsFor("automation_artifacts");
  assert.equal(artifacts.length, 1); assert.equal(artifacts[0].workspaceSlug, "site"); assert.equal(artifacts[0].createdBy, owner);
  assert.match(artifacts[0].content, /Check the pump on arrival/);
  const completed = f.rowsFor("automation_jobs").find(job => job._id === assistant.id);
  assert.equal(completed.state, "succeeded"); assert.equal(completed.result.artifactIds[0], String(artifacts[0]._id));
  assert.equal(completed.result.effects[0].kind, "artifact_created"); assert.equal(completed.result.sources[0].sourceId, String(sourceId("d".repeat(64))));
  assert.equal(f.rowsFor("automation_tool_calls").length, 2);
  await f.jobs.enqueueAutomationJob(input);
  const repeat = await f.worker.runAutomationWorker({ workspaceSlug: "site", jobId: assistant.id, includeScheduling: false });
  assert.equal(repeat.processed, 0); assert.equal(f.rowsFor("automation_artifacts").length, 1); assert.equal(f.counts.assistant, 3);
  assert.ok(f.rowsFor("automation_tool_calls").every(call => call.workspaceSlug === "site"));
});
