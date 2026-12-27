import assert from "node:assert/strict";
import { test } from "node:test";
import { ObjectId } from "mongodb";
import { loadModule, memoryDatabase } from "./helpers/automation-fixture.mjs";

const owner = "owner@example.test";
const origin = "https://collato.test";
const january = { organizationSlug: "acme", since: "2024-01-01", before: "2024-02-01" };
const scope = { organizationSlug: "acme", workspaceSlug: "alpha" };
const org = { slug: "acme", ownerEmail: owner, name: "Acme", members: [
  { email: "admin@example.test", role: "admin", status: "active" },
  { email: "contributor@example.test", role: "member", status: "active" },
  { email: "past@example.test", role: "owner", status: "removed" }
] };
const board = { slug: "alpha", name: "Alpha", organizationSlug: "acme", ownerEmail: "past@example.test" };
const subscription = { organizationSlug: "acme", subscriptionId: "s", variantId: "1498029", quantity: 3, status: "active", customerEmail: owner };
const note = (body, extra = {}) => ({ ...scope, _id: new ObjectId(), body, createdAt: new Date("2024-01-17"), ...extra });
const task = (title, extra = {}) => ({ ...scope, _id: new ObjectId(), title, status: "open", createdAt: new Date("2023-01-01"), ...extra });

async function fixture(extra = {}, env = {}) {
  const { db, rowsFor } = memoryDatabase({
    organizations: [org], workspaces: [board], billing_subscriptions: [subscription], ...extra
  });
  let attemptedWrites = 0;
  const reads = [];
  const readOnlyDb = {
    collection(name) {
      reads.push(name);
      const collection = db.collection(name);
      const forbid = () => { attemptedWrites++; throw new Error("Read-only reporting must not write."); };
      return { find: collection.find, findOne: collection.findOne, updateOne: forbid, updateMany: forbid, insertOne: forbid };
    }
  };
  const billing = await loadModule("lib/billing.js", {
    "@/config/app": await loadModule("config/app.js", {}),
    "@/lib/mongodb": { getDatabase: async () => readOnlyDb }
  }, { process: { env: { LEMONSQUEEZY_API_KEY: "test", ...env } }, fetch() { attemptedWrites++; throw new Error("Network access"); } });
  const reports = await loadModule("lib/mcp/team-reports.js", {
    "@/lib/billing": billing, "@/lib/evidence-utils": await loadModule("lib/evidence-utils.js", {}), mongodb: { ObjectId }
  });
  return {
    rowsFor, reads, attemptedWrites: () => attemptedWrites,
    list: (email = owner) => reports.listReportTargets(readOnlyDb, email),
    report: (args = january, email = owner) => reports.getTeamReport(readOnlyDb, email, args, origin)
  };
}

test("report discovery and retrieval require the current entitled organization owner on every call", async () => {
  const f = await fixture({
    organizations: [org, { ...org, slug: "private", isPersonal: true }, { ...org, slug: "other", ownerEmail: "another@example.test" }],
    workspaces: [board, { ...board, slug: "another-board", organizationSlug: "other" },
      { ...board, slug: "personal", isPersonal: true }, { ...board, slug: "hidden", organizationSlug: "private" }]
  });
  for (const email of ["admin@example.test", "past@example.test", "contributor@example.test", "nobody@example.test", ""]) {
    if (email) assert.equal((await f.list(email)).organizations.length, 0);
    await assert.rejects(f.report(january, email), { status: 403 });
  }
  const result = await f.list(" OWNER@EXAMPLE.TEST ");
  assert.deepEqual(structuredClone(result), { organizations: [
    { name: "Acme", slug: "acme", workspaces: [{ name: "Alpha", slug: "alpha" }], hasMore: false }
  ], hasMore: false });
  for (const input of [{ organizationSlug: "private" }, { organizationSlug: "other" },
    { workspaceSlug: "personal" }, { workspaceSlug: "another-board" }, { workspaceSlug: "personal_1" },
    { organizationSlug: { $ne: "" } }, { workspaceSlug: { $exists: true } }, { workspaceSlug: "" }]) {
    await assert.rejects(f.report({ ...january, ...input }), { status: 403 });
  }
  f.rowsFor("organizations")[0].ownerEmail = "someone-else@example.test";
  await assert.rejects(f.report(), { status: 403 });
  assert.ok(!f.reads.some(name => /workspace_(updates|tasks|files)/.test(name)));
});

test("read-only billing ignores unlinked subscriptions and never applies pending plan changes", async () => {
  const scheduledChange = { type: "seat_downgrade_at_renewal", effectiveAt: "2020-01-01", quantity: 3 };
  const f = await fixture({ billing_subscriptions: [{ ...subscription, scheduledChange }, { ...subscription, subscriptionId: "other", organizationSlug: "" }] });
  assert.equal((await f.list()).organizations.length, 1);
  await f.report();
  const linked = f.rowsFor("billing_subscriptions")[0];
  linked.migrationRequired = true;
  await assert.rejects(f.report(), { status: 403 });
  linked.migrationRequired = false;
  linked.status = "expired";
  assert.equal((await f.list()).organizations.length, 0);
  await assert.rejects(f.report(), { status: 403 });
  linked.status = "cancelled";
  linked.currentPeriodEnd = new Date("2099-01-01");
  assert.equal((await f.list()).organizations.length, 1);
  assert.equal(f.attemptedWrites(), 0);
  const free = await fixture({ billing_subscriptions: [] }, { OWNER_FREE_SEATS_JSON: JSON.stringify({ [owner]: 1 }) });
  assert.equal((await free.report()).organization.slug, "acme");
  assert.equal(free.attemptedWrites(), 0);
});

test("organization rollups distinguish current status and overdue work from dated updates and completions", async () => {
  const beta = { workspaceSlug: "beta" };
  const highlight = note("Shipped alpha.", { createdAt: new Date("2024-01-01"), reviewState: "needs_review", structured: { summary: "Not reviewed" } });
  const f = await fixture({
    workspaces: [board, { ...board, slug: "beta", name: "Beta" }],
    workspace_updates: [highlight, note("Outside period", { createdAt: new Date("2024-02-01") }),
      note("Wrong organization", { organizationSlug: "other" }), note("Shipped beta.", beta)],
    workspace_tasks: [
      task("Undated"), task("Urgent", { dueDate: new Date("2024-01-03"), status: "in_progress", sourceUpdateId: String(highlight._id) }),
      task("Released", { status: "done", completedAt: new Date("2024-01-31T23:59:59Z") }),
      task("Outside period", { status: "done", completedAt: new Date("2024-02-01") }),
      task("Later", { ...beta, dueDate: new Date("2099-01-01") })
    ]
  });
  const result = await f.report();
  assert.deepEqual(structuredClone(result.totals), { updates: 2, open: 2, inProgress: 1, done: 2, overdue: 1, completedInPeriod: 1 });
  assert.equal(result.workspaces.length, 2);
  const [alpha] = result.workspaces;
  assert.equal(alpha.highlights[0].href, origin + "/dashboard/alpha/knowledge#evidence-update-" + highlight._id);
  assert.equal(alpha.highlights[0].needsReview, true);
  assert.equal(alpha.completed[0].title, "Released");
  assert.equal(alpha.nextTasks[0].title, "Urgent");
  assert.equal(alpha.nextTasks[0].overdue, true);
  assert.equal(alpha.nextTasks[0].href, origin + "/dashboard/alpha/tasks");
  assert.doesNotMatch(JSON.stringify(result), /Not reviewed|Outside period|Wrong organization|example.test|subscription/);
  const focus = await f.report({ ...january, workspaceSlug: "alpha" });
  assert.equal(focus.totals.open, 1);
  assert.doesNotMatch(JSON.stringify(focus), /beta|Later/);
  assert.equal(f.attemptedWrites(), 0);
});

test("reports suppress private evidence, private and orphaned task references, other boards and personal captures", async () => {
  const captureId = "a".repeat(64);
  const secret = note("Secret update", { aiPrivate: true });
  const other = note("Secret source", { workspaceSlug: "other" });
  const photo = note("Visible text", { captureId });
  const file = { ...scope, _id: new ObjectId(), aiPrivate: true, captureId };
  const sibling = { ...file, _id: new ObjectId(), aiPrivate: false };
  const f = await fixture({
    workspace_updates: [secret, other, photo, note("Secret", { inputMethod: "chatgpt" }), note("Secret", { inputMethod: "personal" }), note("Secret", { mcpRevision: 2 })],
    workspace_files: [file, sibling],
    workspace_tasks: [
      task("Secret", { aiPrivate: true }), task("Secret", { sourceUpdateId: "invalid" }),
      task("Secret", { sourceUpdateIds: [String(secret._id)] }), task("Secret", { sourceFileId: String(file._id) }),
      task("Secret", { sourceFileId: String(sibling._id) }),
      task("Secret", { sourceReferences: [{ sourceType: "file", sourceId: String(file._id) }] }),
      task("Secret", { sourceUpdateId: String(other._id) }), task("Secret", { sourceUpdateId: String(new ObjectId()) }),
      task("Secret", { sourceCaptureIds: [captureId] }), task("Secret", { sourceUpdateId: String(photo._id) }),
      task("Direct")
    ]
  });
  const result = await f.report();
  assert.doesNotMatch(JSON.stringify(result), /Secret/);
  assert.equal(result.totals.updates, 1);
  assert.equal(result.totals.open, 1);
  f.rowsFor("workspace_files")[0].aiPrivate = false;
  assert.equal((await f.report()).totals.open, 6);
  f.rowsFor("workspace_updates").find(row => row.captureId === captureId).aiPrivate = true;
  assert.equal((await f.report()).totals.open, 4);
});

test("invalid civil dates fail before data reads, bounded reports expose partial coverage", async () => {
  const f = await fixture({ workspace_updates: Array.from({ length: 201 }, () => note("x".repeat(420))) });
  for (const dates of [{ since: "2024-02-30" }, { before: "2024-01-01" }, { before: "" },
    { before: "0000-10-01" }, { since: "2024-02-20" }]) {
    await assert.rejects(f.report({ ...january, ...dates }), { status: 400 });
  }
  assert.equal(f.reads.length, 0);
  const result = await f.report({ organizationSlug: "acme", before: "2024-01-24" });
  assert.equal(result.period.since, "2024-01-17");
  assert.equal(result.totals.updates, 200);
  assert.equal(result.hasMore, true);
  assert.equal(result.workspaces[0].highlights.length, 2);
  assert.equal(result.workspaces[0].highlights[0].excerpt.length, 240);
  assert.match(result.coverage, /Partial/);
  const empty = await f.report({ organizationSlug: "acme", before: "2024-01-17" });
  assert.equal(empty.totals.updates, 0);
  assert.equal(empty.hasMore, false);
  assert.equal((await f.report({ organizationSlug: "acme", before: "1970-01-08" })).period.since, "1970-01-01");
});
