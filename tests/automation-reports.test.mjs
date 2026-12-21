import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { ObjectId } from "mongodb";
import vm from "node:vm";
import { test } from "node:test";

const source = path => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const plain = async path => import(`data:text/javascript;base64,${Buffer.from(await source(path)).toString("base64")}`);
const evidence = await plain("lib/evidence-utils.js");
const templates = await plain("lib/report-templates.js");
const citations = await plain("lib/report-citations.js");
const html = await plain("lib/report-html.js");
const validation = await plain("lib/client-report-validation.js");

async function module(path, mocks) {
  const context = vm.createContext({ console, Date, Buffer, URL });
  const mod = new vm.SourceTextModule(await source(path), { context });
  await mod.link(specifier => {
    assert.ok(mocks[specifier], `Missing mock ${specifier}`);
    return new vm.SyntheticModule(Object.keys(mocks[specifier]), function () { for (const [key, value] of Object.entries(mocks[specifier])) this.setExport(key, value); }, { context });
  });
  await mod.evaluate();
  return mod.namespace;
}

function equal(left, right) {
  if (left instanceof ObjectId || right instanceof ObjectId) return String(left) === String(right);
  if (left instanceof Date || right instanceof Date) return new Date(left).getTime() === new Date(right).getTime();
  return left === right;
}
function matches(item, query) {
  return Object.entries(query).every(([key, value]) => {
    if (value && typeof value === "object" && !(value instanceof ObjectId) && !(value instanceof Date)) {
      if ("$in" in value) return value.$in.includes(item[key]);
      return Object.entries(value).every(([operator, limit]) => operator === "$lte" ? item[key] <= limit : operator === "$gte" ? item[key] >= limit : operator === "$ne" ? !equal(item[key], limit) : false);
    }
    return equal(item[key], value);
  });
}

async function fixture() {
  const owner = "owner@example.test";
  const workspace = { slug: "sample", name: "Sample", organizationSlug: "org" };
  const schedule = { _id: "sample", cadence: "weekly", nextReportDate: "2026-12-07", templateId: "default-progress", revision: "revision1", dayOfMonth: 7, ownerEmail: owner, updatedBy: owner };
  const stores = { workspaces: [workspace], organizations: [{ slug: "org", ownerEmail: owner }], workspace_report_schedules: [schedule], workspace_reports: [] };
  let calls = 0, paid = true, enabled = true, modelHook = null;
  const jobs = new Map();
  const collection = name => ({
    find(query) { let items = (stores[name] || []).filter(item => matches(item, query)); return { sort(sort) { const [key, direction] = Object.entries(sort)[0]; items.sort((a, b) => a[key] < b[key] ? -direction : a[key] > b[key] ? direction : 0); return this; }, limit(limit) { items = items.slice(0, limit); return this; }, async toArray() { return items; } }; },
    async findOne(query) { const item = (stores[name] || []).find(row => matches(row, query)); return item ? { ...item } : null; },
    async insertOne(document) { const value = { ...document, _id: document._id || new ObjectId() }; stores[name].push(value); return { insertedId: value._id }; },
    async updateOne(query, mutation, options = {}) {
      let item = (stores[name] || []).find(row => matches(row, query));
      if (!item && options.upsert) {
        if (stores[name].some(row => equal(row._id, query._id))) throw Object.assign(new Error("Duplicate _id"), { code: 11000 });
        item = { ...query, ...mutation.$setOnInsert }; stores[name].push(item);
      }
      if (!item) return { matchedCount: 0, modifiedCount: 0 };
      Object.assign(item, mutation.$set || {}); return { matchedCount: 1, modifiedCount: 1 };
    }
  });
  const db = { collection };
  const auth = async (slug, email) => paid && email === stores.organizations[0].ownerEmail && slug === workspace.slug ? workspace : null;
  const reports = await module("lib/workspace-reports.js", { mongodb: { ObjectId }, "node:crypto": { createHash }, "@/lib/mongodb": { getDatabase: async () => db }, "@/lib/report-html": html, "@/lib/client-report-validation": validation, "@/lib/report-citations": citations });
  const generation = await module("lib/report-generation.js", {
    "@/lib/ai-models": { textModelOptions: () => ({ model: "test" }) }, "@/lib/evidence-utils": evidence,
    "@/lib/workspace-reports": reports, "@/lib/report-templates": templates,
    "@/lib/data": { getAuthorizedOwnerWorkspace: auth, getWorkspaceProgressReportContext: async (slug, email, period) => ({ workspace, counts: { fileCount: 1, updateCount: 0, taskCount: 0 }, retrievedContext: "[S1] Inspection completed", recentUpdates: "", taskSnapshot: "", fileSnapshot: "", overview: { channels: [], keyPoints: [], actionItems: [], openTaskCount: 0 }, sourceLabels: ["Inspection"], sources: [{ ref: "S1", sourceType: "file", sourceId: new ObjectId().toString(), label: "Inspection", href: "/dashboard/sample/knowledge" }], coverage: "One source.", period }) },
    "@/lib/openai": { openai: { responses: { create: async input => {
      calls += 1; if (modelHook) await modelHook();
      const monthly = input.text.format.name.includes("monthly");
      return { status: "completed", output_text: JSON.stringify(monthly ? { overview: "Inspection completed [S1].", reportDate: "unknown", preparedBy: "unknown", reportNo: "unknown", monthOf: "unknown", queryContacts: [], projectAssociate: "unknown", statusSummary: [], projectOverviewRows: [], otherInfoRows: [], generalInstructions: [], sourceHighlights: ["Inspection [S1]"] } : { overview: "Inspection completed [S1].", accomplishments: ["Inspection completed [S1]."], currentFocus: [], risks: [], nextSteps: [], sourceHighlights: ["Inspection [S1]"] }) };
    } } } }
  });
  const automation = await module("lib/automation-reports.js", {
    "@/lib/mongodb": { getDatabase: async () => db }, mongodb: { ObjectId }, "@/lib/data": { getAuthorizedOwnerWorkspace: auth }, "@/lib/evidence-utils": evidence,
    "@/lib/automation-jobs": { isWorkspaceAutomationEnabled: async () => enabled, enqueueAutomationJob: async job => { if (!jobs.has(job.key)) jobs.set(job.key, { ...job, id: job.key }); return jobs.get(job.key); } },
    "@/lib/report-generation": generation, "@/lib/workspace-reports": reports
  });
  return { owner, workspace, schedule, stores, jobs, db, auth, generation, automation, reports, calls: () => calls, setPaid: value => { paid = value; }, setEnabled: value => { enabled = value; }, setModelHook: hook => { modelHook = hook; } };
}

test("report schedules use prior UTC periods and preserve month-end anchors", async () => {
  const { automation } = await fixture();
  assert.deepEqual(JSON.parse(JSON.stringify(automation.scheduledReportPeriod("2026-12-07", "weekly"))), { periodStart: "2026-11-30", periodEnd: "2026-12-06", reportDate: "2026-12-07" });
  assert.deepEqual(JSON.parse(JSON.stringify(automation.scheduledReportPeriod("2024-03-01", "monthly"))), { periodStart: "2024-02-01", periodEnd: "2024-02-29", reportDate: "2024-03-01" });
  assert.equal(automation.nextScheduledReportDate("2026-01-31", "monthly", 31), "2026-02-28");
  assert.equal(automation.nextScheduledReportDate("2026-02-28", "monthly", 31), "2026-03-31");
  assert.equal(automation.nextScheduledReportDate("2026-12-28", "weekly"), "2027-01-04");
});

test("repeated cron ticks queue one occurrence and a completed draft advances exactly once", async () => {
  const f = await fixture();
  await f.automation.scheduleDueReports({ now: new Date("2026-12-07T10:00:00Z") });
  await f.automation.scheduleDueReports({ now: new Date("2026-12-07T11:00:00Z") });
  assert.equal(f.jobs.size, 1);
  const job = [...f.jobs.values()][0];
  const result = await f.automation.processReportAutomation(job);
  assert.ok(result.reportId); assert.equal(result.state, "draft");
  assert.equal(f.schedule.nextReportDate, "2026-12-14"); assert.equal(f.stores.workspace_reports.length, 1);
  assert.equal(f.stores.workspace_reports[0].generatedByAutomation, true);
  const recovered = await f.automation.processReportAutomation(job);
  assert.equal(recovered.reportId, result.reportId); assert.equal(f.calls(), 1); assert.equal(f.stores.workspace_reports.length, 1);
  assert.equal(f.schedule.nextReportDate, "2026-12-14");
});

test("a crash after the draft write retries its original saved version without a second model call", async () => {
  const f = await fixture();
  await f.automation.scheduleDueReports({ now: new Date("2026-12-07") });
  const job = [...f.jobs.values()][0];
  let assertions = 0;
  await assert.rejects(() => f.automation.processReportAutomation(job, { assertLease: async () => { assertions += 1; if (assertions === 3) throw new Error("worker crashed after persistence"); } }), /worker crashed/);
  assert.equal(f.stores.workspace_reports.length, 1); assert.equal(f.schedule.nextReportDate, "2026-12-07");
  const recovered = await f.automation.processReportAutomation(job);
  assert.ok(recovered.reportId); assert.equal(f.calls(), 1); assert.equal(f.stores.workspace_reports.length, 1); assert.equal(f.schedule.nextReportDate, "2026-12-14");
});

test("current owner access, billing and automation pause are checked before report generation", async () => {
  const f = await fixture();
  f.setPaid(false); await f.automation.scheduleDueReports({ now: new Date("2026-12-07") }); assert.equal(f.jobs.size, 0);
  f.setPaid(true); f.setEnabled(false); await f.automation.scheduleDueReports({ now: new Date("2026-12-07") }); assert.equal(f.jobs.size, 0);
  f.setEnabled(true); await f.automation.scheduleDueReports({ now: new Date("2026-12-07") });
  const job = [...f.jobs.values()][0];
  await assert.rejects(() => f.automation.processReportAutomation({ ...job, requestedBy: "admin@example.test" }), /current organization owner/);
  f.setPaid(false); await assert.rejects(() => f.automation.processReportAutomation(job), /current organization owner/);
  assert.equal(f.calls(), 0); assert.equal(f.stores.workspace_reports.length, 0);
});

test("schedule edits cancel a queued occurrence and produce a distinct job at the same date", async () => {
  const f = await fixture();
  await f.automation.scheduleDueReports({ now: new Date("2026-12-07") });
  const stale = [...f.jobs.values()][0];
  f.schedule.revision = "revision2"; f.schedule.templateId = "collato-monthly-report";
  assert.equal((await f.automation.processReportAutomation(stale)).skipped, true);
  await f.automation.scheduleDueReports({ now: new Date("2026-12-07") });
  assert.equal(f.jobs.size, 2);
  const fresh = [...f.jobs.values()][1];
  const result = await f.automation.processReportAutomation(fresh);
  assert.equal(result.templateId, "collato-monthly-report"); assert.equal(f.stores.workspace_reports.length, 1);
});

test("schedule and billing changes during model generation cannot publish stale report writes", async () => {
  const f = await fixture();
  await f.automation.scheduleDueReports({ now: new Date("2026-12-07") });
  const job = [...f.jobs.values()][0];
  f.setModelHook(async () => { f.schedule.revision = "changed-by-owner"; });
  assert.equal((await f.automation.processReportAutomation(job)).skipped, true);
  assert.equal(f.stores.workspace_reports.length, 0); assert.equal(f.schedule.nextReportDate, "2026-12-07");
  const g = await fixture(); g.setModelHook(async () => g.setPaid(false));
  await assert.rejects(() => g.generation.generateWorkspaceReport({ workspaceSlug: "sample", userEmail: g.owner, periodStart: "2026-12-01", periodEnd: "2026-12-06", reportDate: "2026-12-07" }), /access changed/);
  assert.equal(g.stores.workspace_reports.length, 0);
});

test("automation report persistence is atomic and scoped by workspace and invocation", async () => {
  const f = await fixture();
  const report = { templateId: "default-progress", overview: "Inspection [S1]", accomplishments: [], currentFocus: [], risks: [], nextSteps: [], sourceHighlights: [], period: { start: "2026-12-01", end: "2026-12-06", reportDate: "2026-12-07" }, sources: [{ ref: "S1", label: "Inspection", href: "/dashboard/sample/knowledge" }], coverage: "One source" };
  const first = await f.reports.saveReportVersion({ workspace: f.workspace, report, email: f.owner, automationKey: "invocation1" });
  const retry = await f.reports.saveReportVersion({ workspace: f.workspace, report: { ...report, overview: "A later retry must not replace the first version" }, email: f.owner, automationKey: "invocation1" });
  assert.equal(first.id, retry.id); assert.equal(retry.overview, first.overview); assert.equal(f.stores.workspace_reports.length, 1);
  const separate = await f.reports.saveReportVersion({ workspace: { ...f.workspace, slug: "other" }, report, email: f.owner, automationKey: "invocation1" });
  assert.notEqual(first.id, separate.id); assert.equal(f.stores.workspace_reports.length, 2);
});

test("owners can disable a schedule without a date; unsupported templates and nonowners are rejected", async () => {
  const f = await fixture();
  let owner = true;
  const api = await module("app/api/workspace-report-schedule/route.js", { "next/server": { NextResponse: { json: (body, options = {}) => ({ body, status: options.status || 200 }) } }, "@/auth": { auth: handler => handler }, "@/lib/data": { getWorkspaceDetailData: async () => ({ workspace: f.workspace, permissions: { canManageWorkspaceMembers: owner } }) }, "@/lib/mongodb": { getDatabase: async () => f.db }, "@/lib/evidence-utils": evidence, "@/lib/automation-reports": f.automation });
  const request = body => ({ auth: { user: { email: f.owner } }, json: async () => body, url: "https://collato.test/api?workspaceSlug=sample" });
  assert.equal((await api.POST(request({ workspaceSlug: "sample", cadence: "none", nextReportDate: "" }))).status, 200);
  assert.equal(f.schedule.cadence, "none");
  assert.equal((await api.POST(request({ workspaceSlug: "sample", cadence: "weekly", nextReportDate: "2026-02-30" }))).status, 400);
  assert.equal((await api.POST(request({ workspaceSlug: "sample", cadence: "weekly", nextReportDate: "2026-12-07", templateId: "unknown" }))).status, 400);
  owner = false;
  assert.equal((await api.POST(request({ workspaceSlug: "sample", cadence: "weekly", nextReportDate: "2026-12-07" }))).status, 403);
});

test("an owner-triggered workspace run never enumerates another workspace's report schedule", async () => {
  const f = await fixture();
  f.stores.workspace_report_schedules.push({ ...f.schedule, _id: "other", nextReportDate: "2026-12-01" });
  const result = await f.automation.scheduleDueReports({ now: new Date("2026-12-07"), workspaceSlug: "sample" });
  assert.equal(result.due, 1); assert.equal(f.jobs.size, 1);
  assert.equal([...f.jobs.values()][0].workspaceSlug, "sample");
});

test("editing and approving a generated draft does not advance the reporting cadence again", async () => {
  const f = await fixture();
  await f.automation.scheduleDueReports({ now: new Date("2026-12-07") });
  await f.automation.processReportAutomation([...f.jobs.values()][0]);
  const generated = f.stores.workspace_reports[0];
  const edited = await f.reports.saveReportVersion({ workspace: f.workspace, report: generated, parent: generated, email: f.owner });
  assert.equal(edited.generatedByAutomation, true); assert.notEqual(edited.id, String(generated._id));
  const parent = f.stores.workspace_reports[1];
  const getDatabase = async () => ({ collection: name => {
    if (name === "workspace_report_schedules") throw new Error("Approval must not advance an automatically generated occurrence");
    return { findOne: async () => parent, updateOne: async () => ({ modifiedCount: 1 }) };
  } });
  const api = await module("app/api/workspace-reports/route.js", { "@/lib/report-html": html, "next/server": { NextResponse: { json: (body, options = {}) => ({ body, status: options.status || 200 }) } }, mongodb: { ObjectId }, "@/auth": { auth: handler => handler }, "@/lib/data": { getWorkspaceDetailData: async () => ({ workspace: f.workspace, permissions: { canManageWorkspaceMembers: true, organizationRole: "owner" } }) }, "@/lib/mongodb": { getDatabase }, "@/lib/workspace-reports": f.reports, "@/lib/evidence-utils": evidence, "@/lib/report-citations": citations });
  const result = await api.POST({ auth: { user: { email: f.owner } }, json: async () => ({ id: edited.id, workspaceSlug: "sample", action: "approve" }) });
  assert.equal(result.status, 200); assert.equal(result.body.state, "approved"); assert.equal(f.schedule.nextReportDate, "2026-12-14");
});

test("a replayed schedule tool call preserves its revision and an already advanced date", async () => {
  const f = await fixture();
  const input = { workspaceSlug: "sample", ownerEmail: f.owner, cadence: "weekly", nextReportDate: "2026-12-07", templateId: "default-progress", automationKey: "job:schedule:arguments-hash" };
  const [first, concurrent] = await Promise.all([f.automation.configureReportSchedule(input), f.automation.configureReportSchedule(input)]);
  assert.equal(first.revision, concurrent.revision); assert.equal(f.schedule.lastAutomationKey, input.automationKey);
  await f.automation.scheduleDueReports({ now: new Date("2026-12-07") });
  await f.automation.processReportAutomation([...f.jobs.values()][0]);
  const replay = await f.automation.configureReportSchedule(input);
  assert.equal(replay.revision, first.revision); assert.equal(replay.nextReportDate, "2026-12-14");
  assert.equal(f.schedule.nextReportDate, "2026-12-14");
  await assert.rejects(() => f.automation.configureReportSchedule({ ...input, nextReportDate: "2026-12-10" }), /another configuration/);
  const human = await f.automation.configureReportSchedule({ ...input, nextReportDate: "2026-12-21", automationKey: null });
  assert.equal(human.lastAutomationKey, null); assert.notEqual(human.revision, first.revision);
  const laterTool = await f.automation.configureReportSchedule({ ...input, nextReportDate: "2026-12-28", automationKey: "job2:schedule:new-arguments" });
  assert.notEqual(laterTool.revision, human.revision); assert.equal(laterTool.nextReportDate, "2026-12-28");
});

test("a cached generated report still honors the active worker lease", async () => {
  const f = await fixture();
  const input = { workspaceSlug: "sample", userEmail: f.owner, periodStart: "2026-12-01", periodEnd: "2026-12-06", reportDate: "2026-12-07", automationKey: "cached-report" };
  await f.generation.generateWorkspaceReport(input);
  await assert.rejects(() => f.generation.generateWorkspaceReport({ ...input, assertLease: async () => { throw new Error("lease was lost"); } }), /lease was lost/);
  assert.equal(f.calls(), 1); assert.equal(f.stores.workspace_reports.length, 1);
});
