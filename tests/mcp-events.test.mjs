import assert from "node:assert/strict";
import { test } from "node:test";
import { loadModule } from "./helpers/automation-fixture.mjs";

const { canonicalUnit, fallbackEvents, groundedEvents, projectKey } = await loadModule("lib/mcp/events.js", {});
const day = "2026-12-27";
const measurement = {
  project: "Fitness", title: "Bench press", kind: "measurement", date: day,
  quote: "Bench press 12.5 kg", metric: "Bench press", value: 12.5, unit: "kilograms", confidence: .96
};
const source = text => ({ text, mcpDate: day, createdAt: new Date("2026-12-26T21:00:00Z") });

test("grounding accepts multiple projects, normalizes only equivalent labels and rejects invented dates and quantities", () => {
  const decision = {
    project: " LEGAL  arena ", title: "Choose a provider", kind: "decision", quote: "I chose Paddle",
    metric: null, unit: null, value: null, date: day, confidence: 1
  };
  const capture = source("Legal Arena: I chose Paddle. Bench press 12.5 kg.");
  const events = groundedEvents([decision, measurement, measurement], capture, ["Legal Arena", "Fitness"]);
  assert.equal(events.length, 2);
  assert.equal(events[0].project, "Legal Arena");
  assert.equal(events[0].kind, "decision");
  assert.equal(events[1].unit, "kg");
  assert.equal(events[1].value, 12.5);
  assert.equal(events[1].date, day);
  assert.equal(events[0].confidence, undefined);
  assert.notEqual(projectKey("Studio +"), projectKey("Studio"));
  for (const change of [
    { value: 2.5, quote: "2.5 kg" }, { value: 10 }, { value: Infinity }, { value: "12.5" },
    { unit: "lb" }, { metric: "" }, { quote: "never in text" }, { date: "2026-02-30" },
    { date: "2026-12-26" }, { date: "2026-12-30" }, { confidence: .38 }, { kind: "unsupported" }
  ]) assert.equal(groundedEvents([{ ...measurement, ...change }], capture).length, 0);
  assert.equal(groundedEvents([], capture).length, 0);
  assert.equal(groundedEvents([{ ...decision, date: "2026-12-15" }], source("Decision: I chose Paddle")).length, 0);
});

test("a target, suggestion, negation or conditional cannot be charted as a real observation", () => {
  for (const phrase of ["I will try", "I might do", "My target is", "I did not do", "What if I try"]) {
    const text = phrase + " " + measurement.quote;
    assert.equal(groundedEvents([measurement], source(text)).length, 0);
    assert.ok(!fallbackEvents(text, day).some(e => e.kind === "measurement"));
  }
  const future = { ...measurement, date: "2026-12-28", kind: "commitment", quote: "I will ship tomorrow" };
  assert.equal(groundedEvents([future], source(future.quote))[0].kind, "commitment");
  assert.equal(groundedEvents([{ ...future, date: day }], source(future.quote)).length, 0);
  assert.equal(groundedEvents([future], source("Maybe " + future.quote)).length, 0);
  assert.equal(groundedEvents([{ ...future, kind: "activity" }], source(future.quote)).length, 0);
});

test("offline fallback covers earlier observations, distinguishes units, and resolves local relative dates", () => {
  const updates = fallbackEvents("Legal Arena: I decided to use Paddle. I will ship tomorrow. I released the beta yesterday.", day);
  assert.ok(updates.every(item => item.project === "Legal Arena"));
  assert.deepEqual(Array.from(updates, item => [item.kind, item.date]), [
    ["decision", day], ["commitment", "2026-12-28"], ["activity", "2026-12-26"]
  ]);
  const gym = fallbackEvents("Leg press at 12.5 kilograms. Bench press 35 lb.", day);
  assert.deepEqual(Array.from(gym, item => [item.project, item.metric, item.value, item.unit]), [
    ["Fitness", "Leg press", 12.5, "kg"], ["Fitness", "Bench press", 35, "lb"]
  ]);
  assert.equal(canonicalUnit("KG"), "kg");
  assert.equal(fallbackEvents("Should I try 15 kg?", day).length, 0);
  assert.equal(fallbackEvents("Logged an update", "invalid").length, 0);
});

test("ISO currency aliases and both digit grouping conventions preserve the stated scale", () => {
  for (const [amount, value, unit] of [["₹1,25,000", 125000, "INR"], ["$125,000.25", 125000.25, "USD"], ["0 users", 0, "users"], ["8.2%", 8.2, "%"]]) {
    const quote = "Revenue reached " + amount;
    const events = groundedEvents([{ ...measurement, quote, value, unit }], source(quote));
    assert.equal(events.length, 1);
    assert.equal(events[0].value, value);
  }
  assert.equal(fallbackEvents("Good Gut Hut: Revenue reached ₹1,25,000.", day)[0].value, 125000);
  const quote = "Revenue reached ₹3 lakh";
  assert.equal(groundedEvents([{ ...measurement, quote, value: 3, unit: "₹" }], source(quote)).length, 0);
});
