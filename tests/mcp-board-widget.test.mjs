import assert from "node:assert/strict";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { boardContents, boardResult } from "../lib/mcp/board-widget.js";

const origin = "https://host.test";
const filters = { updateId: "a".repeat(24), revision: 2 };
const receipt = (status = "processing") => ({ ...filters, status, taskIds: [], message: "Saved." });
const saved = (name = "record_update") => boardResult(name, { ...filters, receipt: receipt(), replayed: true },
  { text: "PRIVATE update", entryKey: "PRIVATE retry key", expectedRevision: 1, updateId: filters.updateId });
const progress = (status, args = filters) => boardResult("get_progress", { receipt: receipt(status), tasks: [] }, args);
const notification = result => ({ method: "ui/notifications/tool-result", params: result });

function connect({ initialize = true, openai } = {}) {
  const sent = [], rendered = [], errors = [], listeners = {}, timers = new Map();
  let sequence = 0;
  const parent = { postMessage: (message, target) => sent.push({ ...structuredClone(message), target }) };
  const window = {
    openai,
    addEventListener: (name, handler) => { listeners[name] = handler; },
    renderCollatoBoard: data => rendered.push(structuredClone(data)),
    collatoBoardError: message => errors.push(message)
  };
  const scripts = [...boardContents(origin).text.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  const bridge = scripts.find(([, source]) => source.includes("ui/initialize"));
  assert.ok(bridge, "The board resource must include its host bridge");
  const document = { hidden: false, addEventListener: window.addEventListener, body: { getBoundingClientRect: () => ({ height: 420 }) } };
  runInNewContext(bridge[1], {
    window, parent, document, requestAnimationFrame: callback => callback(),
    setTimeout(callback, delay) { timers.set(++sequence, { callback, delay }); return sequence; },
    clearTimeout(id) { timers.delete(id); }
  });
  const receive = (body, changes) => listeners.message({
    source: parent, origin, data: { jsonrpc: "2.0", ...structuredClone(body) }, ...changes
  });
  const tick = () => {
    assert.equal(timers.size, 1, "Expected one outstanding refresh or timeout");
    const [[id, { callback, delay }]] = timers;
    timers.delete(id);
    callback();
    return delay;
  };
  assert.equal(sent[0].method, "ui/initialize");
  if (initialize) {
    receive({ id: sent[0].id, result: {} });
    assert.ok(sent.some(msg => msg.method === "ui/notifications/initialized" && msg.target === origin));
  }
  return { receive, errors, rendered, sent, listeners, timers, document, tick, refresh: window.collatoRefresh,
    calls: () => sent.filter(msg => msg.method === "tools/call") };
}

test("saves and corrections refresh only their exact revision and preserve the replay notice", () => {
  for (const name of ["record_update", "correct_update"]) {
    const f = connect();
    const notice = notification(saved(name));
    f.receive(notice, { source: {} });
    f.receive(notice, { origin: "https://other.test" });
    f.receive({ ...notice, jsonrpc: "1.0" });
    assert.equal(f.rendered.length, 0);
    f.receive(notice);
    assert.equal(f.rendered[0].receipt.replayed, true);
    assert.deepEqual(f.rendered[0].filters, filters);
    assert.equal(f.calls().length, 0);
    f.tick();
    f.refresh();
    assert.equal(f.calls().length, 1);
    const [call] = f.calls();
    assert.equal(call.target, origin);
    assert.deepEqual(call.params, { name: "get_progress", arguments: filters });
    assert.doesNotMatch(JSON.stringify(f.sent), /PRIVATE|expectedRevision/);
    f.receive({ id: call.id + 10, result: progress("failed") });
    f.receive({ id: call.id, result: progress("failed") }, { origin: "https://other.test" });
    assert.equal(f.rendered.length, 1);
    f.receive({ id: call.id, result: progress("applied") });
    assert.equal(f.rendered[1].receipt.status, "applied");
    assert.equal(f.rendered[1].receipt.replayed, true);
    assert.equal(f.timers.size, 0);
    assert.deepEqual(f.errors, []);
  }
});

test("the board polls only while processing, with a bounded wait and manual refresh afterwards", () => {
  const f = connect();
  f.receive(notification(saved()));
  let elapsed = 0;
  while (f.timers.size && f.calls().length < 10) {
    elapsed += f.tick();
    f.receive({ id: f.calls().at(-1).id, result: progress("processing") });
  }
  assert.ok(f.calls().length > 0 && f.calls().length < 10);
  assert.ok(elapsed > 0 && elapsed <= 65000);
  assert.equal(f.timers.size, 0);
  f.refresh();
  assert.deepEqual(f.calls().at(-1).params, { name: "get_progress", arguments: filters });
  f.receive({ id: f.calls().at(-1).id, result: progress("applied") });
  assert.equal(f.timers.size, 0);
  for (const status of ["applied", "recorded", "needs_review", "failed", "blocked", "superseded", "unavailable"]) {
    const terminal = connect();
    terminal.receive(notification(saved()));
    terminal.tick();
    terminal.receive({ id: terminal.calls()[0].id, result: progress(status) });
    assert.equal(terminal.rendered.at(-1).receipt.status, status);
    assert.equal(terminal.timers.size, 0);
  }
  const hidden = connect();
  hidden.receive(notification(saved()));
  hidden.document.hidden = true;
  hidden.tick();
  assert.equal(hidden.calls().length, 0);
  hidden.document.hidden = false;
  hidden.listeners.visibilitychange();
  hidden.listeners.visibilitychange();
  assert.equal(hidden.calls().length, 1);
  assert.deepEqual(hidden.calls()[0].params, { name: "get_progress", arguments: filters });
});

test("replaying a corrected save and inspecting an update by ID both bind the receipt's own revision", () => {
  const replay = boardResult("record_update", { ...filters, revision: 3, replayed: true, receipt: receipt("superseded") }, {});
  for (const result of [replay, progress("processing", { updateId: filters.updateId })]) {
    const f = connect();
    f.receive(notification(result));
    f.refresh();
    assert.deepEqual(f.calls()[0].params, { name: "get_progress", arguments: filters });
    assert.deepEqual(f.errors, []);
  }
});

test("a regular board refresh keeps the user's project and status filters and never polls", () => {
  const f = connect();
  const args = { project: "Fitness", status: "in_progress" };
  const result = boardResult("get_progress", { tasks: [{ title: "Bench press", description: "PRIVATE", sourceQuote: "PRIVATE" }] }, args);
  f.receive(notification(result));
  assert.equal(f.rendered[0].tasks[0].sourceQuote, "PRIVATE");
  assert.doesNotMatch(JSON.stringify([result.structuredContent, result.content]), /PRIVATE/);
  assert.equal(f.timers.size, 0);
  f.refresh();
  assert.deepEqual(f.calls()[0].params, { name: "get_progress", arguments: args });
});

test("a mismatched update or revision cannot replace the original receipt or redirect a retry", () => {
  for (const mismatch of [{ updateId: "b".repeat(24) }, { revision: 3 }]) {
    for (const part of ["filters", "receipt"]) {
      const f = connect();
      f.receive(notification(saved()));
      f.tick();
      const result = progress("applied");
      if (part === "filters") result._meta.filters = { ...filters, ...mismatch };
      else Object.assign(result._meta.board.receipt, mismatch);
      f.receive({ id: f.calls()[0].id, result });
      assert.equal(f.errors.length, 1);
      assert.equal(f.rendered.length, 1);
      assert.equal(f.timers.size, 0);
      f.refresh();
      assert.deepEqual(f.calls()[1].params, { name: "get_progress", arguments: filters });
    }
  }
});

test("host errors and timeouts stop polling and stale replies are ignored", () => {
  const f = connect();
  f.receive(notification(saved()));
  f.tick();
  f.tick();
  f.receive({ id: f.calls()[0].id, result: progress("applied") });
  assert.equal(f.errors.length, 1);
  for (const failure of [{ error: { message: "PRIVATE" } }, { result: { ...progress("applied"), isError: true } },
    { result: { _meta: { board: { tasks: "PRIVATE" } } } }]) {
    f.refresh();
    f.receive({ id: f.calls().at(-1).id, ...failure });
    assert.equal(f.timers.size, 0);
  }
  assert.equal(f.errors.length, 4);
  assert.doesNotMatch(JSON.stringify(f.errors), /PRIVATE/);
  assert.equal(f.rendered.length, 1);
});

test("teardown cancels pending work even when the host reuses a request ID", () => {
  const f = connect();
  f.receive(notification(saved()));
  f.tick();
  const [{ id }] = f.calls();
  f.receive({ method: "ui/resource-teardown", id });
  assert.deepEqual(f.sent.at(-1), { jsonrpc: "2.0", id, result: {}, target: origin });
  assert.equal(f.timers.size, 0);
  f.receive({ id, result: progress("applied") });
  f.refresh();
  assert.equal(f.rendered.length, 1);
  assert.equal(f.calls().length, 1);
  assert.deepEqual(f.errors, []);
});

test("legacy metadata and callTool use the same read-only refresh and ignore duplicate globals", async () => {
  const calls = [];
  const openai = {
    toolResponseMetadata: saved()._meta,
    async callTool(name, args) {
      calls.push({ name, args: structuredClone(args) });
      if (calls.length > 1) throw new Error("PRIVATE");
      return progress("needs_review");
    }
  };
  const f = connect({ initialize: false, openai });
  assert.equal(f.rendered.length, 1);
  f.tick();
  await Promise.resolve();
  assert.deepEqual(calls, [{ name: "get_progress", args: filters }]);
  assert.equal(f.rendered.at(-1).receipt.status, "needs_review");
  assert.equal(f.rendered.at(-1).receipt.replayed, true);
  f.listeners["openai:set_globals"]({ detail: { globals: openai } });
  assert.equal(f.rendered.length, 2);
  f.refresh();
  await Promise.resolve();
  assert.equal(f.errors.length, 1);
  assert.doesNotMatch(f.errors[0], /PRIVATE/);
  assert.equal(f.timers.size, 0);
});
