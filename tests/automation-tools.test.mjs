import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash } from "node:crypto";
import { ObjectId } from "mongodb";
import { memoryDatabase, loadModule } from "./helpers/automation-fixture.mjs";

const ownerEmail = "owner@example.test";
const hash = value => createHash("sha256").update(value).digest("hex");
const job = { _id: "owner-request", workspaceSlug: "one", payload: { message: "Prepare my workspace" } };
const taskId = new ObjectId();
async function fixture() {
  const store = memoryDatabase({ workspace_tasks: [{ _id: taskId, workspaceSlug: "one", title: "Inspect gate", description: "Original note", status: "open", assigneeEmail: "", dueDate: null }] });
  let permitted = true; const reports = [], schedules = [];
  const knowledge = () => ({ organization: { slug: "org", ownerEmail, ownerName: "Owner", activeMembers: [{ email: "member@example.test", status: "active" }] }, workspace: { slug: "one", name: "One", activeMembers: [{ email: "member@example.test", name: "Member" }] }, files: [], updates: [], tasks: store.rowsFor("workspace_tasks").filter(row => row.workspaceSlug === "one").map(row => ({ ...row, id: String(row._id) })) });
  const tools = await loadModule("lib/automation-tools.js", {
    mongodb: { ObjectId }, "@/lib/mongodb": { getDatabase: async () => store.db }, "@/lib/data": { getWorkspaceChatContext: async () => ({ retrievedContext: "Inspection note", sourceReferences: [{ sourceId: "evidence", sourceType: "update", label: "Inspection" }] }) },
    "@/lib/automation-context": { getAutomationKnowledge: async () => { if (!permitted) throw Object.assign(new Error("Denied"), { status: 403 }); return knowledge(); } },
    "@/lib/report-generation": { generateWorkspaceReport: async input => { reports.push(input); return { id: "draft", overview: "Draft", state: "draft" }; } },
    "@/lib/automation-reports": { configureReportSchedule: async input => { schedules.push(input); } },
    "@/lib/automation-jobs": { automationId: hash }, "@/lib/evidence-utils": { normalizeDateOnly: value => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(+new Date(value)) && new Date(value).toISOString().slice(0, 10) === value ? value : null }, "@/lib/rag": { indexWorkspaceUpdate: async () => {} }
  });
  return { ...store, tools, reports, schedules, setPermitted: value => { permitted = value; }, execute: (name, args) => tools.executeAutomationTool({ name, args, job, ownerEmail, assertLease: async () => {} }) };
}

test("tool execution is allowlisted, validates all arguments, and cannot choose another workspace", async () => {
  const f = await fixture();
  await assert.rejects(f.execute("send_email", { to: "other@example.test" }), /Unsupported/);
  await assert.rejects(f.execute("list_tasks", { workspaceSlug: "other" }), /Unexpected/);
  await assert.rejects(f.execute("create_task", { title: "Task" }), /Missing/);
  f.setPermitted(false); await assert.rejects(f.execute("list_tasks", {}), error => error.status === 403);
  assert.equal(f.rowsFor("workspace_tasks").length, 1);
});

test("task creation uses a real active assignee and retries do not duplicate tickets", async () => {
  const f = await fixture();
  const args = { title: "Inspect roof", description: "Check the flashing", assigneeEmail: "member@example.test", dueDate: "2026-12-09" };
  const first = await f.execute("create_task", args); await f.execute("create_task", args);
  assert.equal(first.effect.kind, "task_created"); assert.equal(f.rowsFor("workspace_tasks").length, 2);
  await assert.rejects(f.execute("create_task", { ...args, title: "Another task", assigneeEmail: "outsider@example.test" }), /active workspace/);
  await assert.rejects(f.execute("create_task", { ...args, title: "Bad date", dueDate: "2026-02-30" }), /valid UTC/);
});

test("task changes use current task IDs, expected state and idempotent mutation markers", async () => {
  const f = await fixture();
  const args = { taskId: String(taskId), expectedStatus: "open", status: "done", title: null, description: null, assigneeEmail: null, dueDate: null };
  await assert.rejects(f.execute("update_task", { ...args, taskId: String(new ObjectId()) }), /this workspace/);
  const first = await f.execute("update_task", args); const second = await f.execute("update_task", args);
  assert.equal(first.effect.status, "done"); assert.equal(second.effect.status, "done");
  assert.equal(f.rowsFor("workspace_tasks")[0].description, "Original note");
  await assert.rejects(f.execute("update_task", { ...args, description: "Changed instruction" }), /changed while/);
});

test("broader actions create real downloadable outputs and clearly labeled knowledge drafts", async () => {
  const f = await fixture();
  const args = { title: "Inspection checklist", content: "- Check the gate\n- Photograph the hinges", format: "markdown" };
  await f.execute("write_artifact", args); await f.execute("write_artifact", args);
  assert.equal(f.rowsFor("automation_artifacts").length, 1); assert.equal(f.rowsFor("automation_artifacts")[0].workspaceSlug, "one");
  await assert.rejects(f.execute("write_artifact", { ...args, format: "json" }), error => error.name === "SyntaxError");
  await f.execute("save_knowledge_note", { title: "Inspection checklist", content: "A generated checklist" });
  assert.match(f.rowsFor("workspace_updates")[0].body, /AI-authored draft; not original field evidence/); assert.equal(f.rowsFor("workspace_updates")[0].reviewState, "needs_review");
});

test("report and schedule tools keep server-controlled scope and return saved drafts", async () => {
  const f = await fixture();
  const report = await f.execute("generate_report", { periodStart: "2026-12-01", periodEnd: "2026-12-07", reportDate: "2026-12-07", templateId: "default-progress" });
  assert.equal(report.effect.reportId, "draft"); assert.equal(f.reports[0].workspaceSlug, "one"); assert.equal(f.reports[0].userEmail, ownerEmail); assert.ok(f.reports[0].automationKey);
  await f.execute("set_report_schedule", { cadence: "weekly", nextReportDate: "2026-12-14", templateId: "default-progress" });
  assert.equal(f.schedules[0].ownerEmail, ownerEmail); assert.ok(f.schedules[0].automationKey);
});

test("private task sources outside the recent knowledge window never reach the assistant", async () => {
  const secretId = new ObjectId(), visibleTask = new ObjectId();
  const store = memoryDatabase({ workspace_tasks: [{ _id: taskId, workspaceSlug: "one", sourceUpdateId: String(secretId) }, { _id: visibleTask, workspaceSlug: "one" }], workspace_updates: [{ _id: secretId, workspaceSlug: "one", aiPrivate: true }] });
  const data = { workspace: { slug: "one" }, organization: {}, files: [], updates: [], tasks: [{ id: String(taskId), title: "Secret source task" }, { id: String(visibleTask), title: "Visible task" }] };
  const context = await loadModule("lib/automation-context.js", { mongodb: { ObjectId }, "@/lib/mongodb": { getDatabase: async () => store.db }, "@/lib/data": { getAuthorizedOwnerWorkspace: async () => ({ slug: "one" }), getWorkspaceDetailData: async () => data }, "@/lib/automation-jobs": { automationId: hash } });
  const result = await context.getAutomationKnowledge("one", ownerEmail);
  assert.equal(result.tasks.length, 1); assert.equal(result.tasks[0].title, "Visible task");
});
