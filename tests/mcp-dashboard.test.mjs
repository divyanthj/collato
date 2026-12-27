import assert from "node:assert/strict";
import { test } from "node:test";
import { ObjectId } from "mongodb";
import { loadModule, memoryDatabase } from "./helpers/automation-fixture.mjs";

const events = await loadModule("lib/mcp/events.js", {});
const { eventsForUpdate, getDashboard } = await loadModule("lib/mcp/dashboard.js", { "@/lib/mcp/events": events });
const owner = "alice@example.test";
const slug = "personal_1";
const today = "2026-12-27";
const measure = {
  date: "2026-12-26", project: "Fitness", kind: "measurement", title: "Bench press",
  quote: "Bench press 12.5 kg", value: 12.5, unit: "kg", metric: "Bench press"
};
const decision = { date: "2026-12-25", project: "Legal Arena", kind: "decision", title: "Pick the provider", quote: "I chose Paddle" };
const commitment = { date: "2026-12-28", project: "legal  arena", kind: "commitment", title: "Launch", quote: "I will launch tomorrow" };
const activity = { date: today, project: "Common Man", kind: "activity", title: "Trailer", quote: "I recorded the trailer" };
function update(items, changes = {}) {
  const _id = new ObjectId();
  return {
    _id, inputMethod: "chatgpt", workspaceSlug: slug, createdBy: owner, body: items.map(item => item.quote).join(". ") + ". Other private detail.",
    createdAt: new Date("2026-12-27T10:00:00Z"), captureId: "capture-" + _id,
    mcpRevision: 2, mcpEventsRevision: 2, mcpEvents: items, ...changes
  };
}
function fixture(rows) {
  const data = memoryDatabase({
    workspaces: [{ slug, isPersonal: true, organizationSlug: "private", ownerEmail: owner }],
    organizations: [{ slug: "private", ownerEmail: owner, isPersonal: true }],
    workspace_updates: rows
  });
  return { ...data, read: opts => getDashboard(data.db, slug, owner, { today, ...opts }) };
}

test("dashboard uses only the owner's current, AI-visible ChatGPT data and projects safe fields", async () => {
  const row = update([{ ...measure, junk: "Do not expose this" }]);
  const f = fixture([row, update([decision], { workspaceSlug: "other" }), update([activity], { createdBy: "bob@example.test" }),
    update([commitment], { aiPrivate: true, mcpPending: true }), update([decision], { inputMethod: "typed" })]);
  const data = await f.read();
  assert.equal(data.events.length, 1);
  assert.equal(data.events[0].updateId, String(row._id));
  assert.equal(data.events[0].value, 12.5);
  assert.equal(data.projects[0].count, 1);
  assert.equal(data.pending, 0);
  assert.doesNotMatch(JSON.stringify(data), /Legal|Launch|Trailer|Other private|expose|@example|capture-/);
  assert.equal(eventsForUpdate({ ...row, aiPrivate: true }).length, 0);
  await assert.rejects(getDashboard(f.db, slug, "bob@example.test"), { status: 403 });
  await assert.rejects(getDashboard(f.db, { $ne: null }, owner), { status: 403 });
  f.rowsFor("organizations")[0].ownerEmail = "bob@example.test";
  await assert.rejects(f.read(), { status: 403 });
  f.rowsFor("organizations")[0].ownerEmail = owner;
  f.rowsFor("workspaces")[0].isPersonal = false;
  await assert.rejects(f.read(), { status: 403 });
  assert.equal((await getDashboard(null, null, owner, { today })).events.length, 0);
});

test("events group by normalized project, filter by reported civil dates, and keep separate observations", async () => {
  const f = fixture([update([decision, activity, commitment]), update([measure, measure]), update([measure])]);
  const result = await f.read({ view: "calendar" });
  assert.equal(result.view, "calendar");
  assert.deepEqual(Array.from(result.events, item => item.date), ["2026-12-28", today, "2026-12-26", "2026-12-26", "2026-12-25"]);
  assert.equal(new Set(result.events.map(item => item.id)).size, 5);
  assert.equal(result.projects.length, 3);
  const focused = await f.read({ project: " LEGAL arena  " });
  assert.equal(focused.projects.length, 1);
  assert.equal(focused.projects[0].count, 2);
  assert.ok(focused.events.every(item => item.project === focused.project));
  assert.doesNotMatch(JSON.stringify(focused), /Fitness|Common Man|trailer|12\.5/);
  const range = await f.read({ since: "2026-12-25", before: "2026-12-26" });
  assert.deepEqual(Array.from(range.events, item => item.kind), ["decision"]);
  assert.equal((await f.read({ kind: "commitment" })).events[0].kind, "commitment");
  assert.equal((await f.read({ project: "Legal" })).events.length, 0);
  for (const input of [{ since: "2026-02-29" }, { today: "0000-02-10" }, { before: today, since: today }, { view: "raw" }, { metric: { $exists: true } }, { kind: "unknown" }]) {
    await assert.rejects(f.read(input), { status: 400 });
  }
});

test("trends preserve original units, finite numbers, and only the requested metric", async () => {
  const f = fixture([update([activity, measure, { ...measure, unit: "lb", value: 30, metric: "BENCH  PRESS", quote: "Bench press 30 lb" },
    { ...measure, metric: "Weight" }, { ...measure, unit: null }, { ...measure, value: Infinity }, { ...measure, value: "12 kg" }])]);
  const result = await f.read({ metric: "bench press" });
  assert.equal(result.view, "trends");
  assert.equal(result.metric, "Bench press");
  assert.deepEqual(Array.from(result.events, event => [event.value, event.unit]), [[12.5, "kg"], [30, "lb"]]);
  assert.doesNotMatch(JSON.stringify(result), /Common Man|Weight/);
});

test("corrections remove stale projections immediately, fallback uses mcpDate and legacy records do not spin forever", async () => {
  const edited = update([decision], { body: "Bench press 10 kg", mcpDate: "2026-12-18", mcpRevision: 3 });
  const legacy = update([], { body: "Previously logged", mcpEventsRevision: undefined, mcpEvents: undefined });
  const queued = update([], { body: "Gym workout", mcpEventsRevision: undefined, mcpPending: true });
  const f = fixture([edited, legacy, queued, update([], { body: "Deliberately unclassified" })]);
  f.rowsFor("automation_jobs").push(
    { workspaceSlug: slug, requestedBy: owner, kind: "capture", payload: { captureId: edited.captureId }, state: "running" },
    { workspaceSlug: slug, requestedBy: owner, kind: "capture", payload: { captureId: legacy.captureId }, state: "succeeded" }
  );
  const initial = await f.read();
  assert.equal(initial.pending, 2);
  assert.equal(initial.events.length, 3);
  assert.equal(initial.events.find(item => item.value === 10).date, "2026-12-18");
  assert.doesNotMatch(JSON.stringify(initial), /Paddle|Legal Arena|Deliberately/);
  assert.equal((await f.read({ project: "Legal Arena" })).pending, 0);
  Object.assign(f.rowsFor("workspace_updates")[0], { mcpEventsRevision: 3, mcpEvents: [activity] });
  const latest = await f.read();
  assert.equal(latest.pending, 1);
  assert.equal(latest.events.filter(item => item.kind === "measurement").length, 0);
  assert.equal(latest.events.filter(item => item.kind === "activity").length, 3);
});

test("dashboard bounds sources and returned events, with counts computed only for displayed rows", async () => {
  const f = fixture(Array.from({ length: 200 }, () => update([activity])));
  assert.equal((await f.read()).hasMore, false);
  f.rowsFor("workspace_updates").push(update([commitment]));
  const limited = await f.read();
  assert.equal(limited.hasMore, true);
  assert.equal(limited.events.length, 200);
  assert.equal(limited.projects.reduce((n, item) => n + item.count, 0), 200);
  assert.equal(limited.events[0].kind, "commitment");
  f.rowsFor("workspace_updates").push(...Array.from({ length: 600 }, () => update([])));
  const clipped = await f.read({ project: "Fitness" });
  assert.equal(clipped.hasMore, true);
  assert.equal(clipped.events.length, 0);
});
