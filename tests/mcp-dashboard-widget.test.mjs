import assert from "node:assert/strict";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { dashboardDocument, dashboardResult } from "../lib/mcp/dashboard-widget.js";

const origin = "https://host.test";
const filters = { view: "calendar", project: "Fitness", since: "2026-01-01" };
const dashboard = { events: [], projects: [], view: "calendar", pending: 1 };
const update = { method: "ui/notifications/tool-result", params: dashboardResult(dashboard, filters) };

function connect() {
  const sent = [], rendered = [], errors = [], listeners = {};
  const parent = { postMessage: (message, target) => sent.push({ ...structuredClone(message), target }) };
  const window = {
    addEventListener: (type, handler) => { listeners[type] = handler; },
    renderCollatoDashboard: data => rendered.push(data),
    collatoDashboardError: message => errors.push(message)
  };
  const scripts = [...dashboardDocument().matchAll(/<script>([\s\S]*?)<\/script>/g)];
  const bridge = scripts.find(([, source]) => source.includes("ui/initialize"));
  assert.ok(bridge, "Dashboard must include its host bridge");
  runInNewContext(bridge[1], {
    parent, window, document: { body: { getBoundingClientRect: () => ({ height: 420 }) } },
    requestAnimationFrame: callback => callback(), setTimeout() {}, clearTimeout() {}
  });
  const receive = (body, overrides) => listeners.message({
    origin, source: parent, data: { jsonrpc: "2.0", ...body }, ...overrides
  });
  const [init] = sent;
  assert.equal(init.method, "ui/initialize");
  receive({ id: init.id, result: {} });
  assert.ok(sent.some(msg => msg.method === "ui/notifications/initialized" && msg.target === origin));
  return { receive, rendered, errors, sent, refresh: window.collatoRefresh };
}

test("dashboard only renders results from the initialized parent and refreshes with the original filters", () => {
  const { receive, rendered, sent, refresh } = connect();
  receive(update, { source: {} });
  receive(update, { origin: "https://other.test" });
  assert.equal(rendered.length, 0);
  receive(update);
  assert.deepEqual(rendered, [dashboard]);
  assert.equal(sent.some(msg => msg.method === "tools/call"), false);
  refresh();
  refresh();
  const calls = sent.filter(msg => msg.method === "tools/call");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].target, origin);
  assert.deepEqual(calls[0].params, { name: "show_dashboard", arguments: filters });
  const refreshed = { ...dashboard, pending: 0 };
  receive({ id: calls[0].id, result: dashboardResult(refreshed, filters) });
  assert.deepEqual(rendered, [dashboard, refreshed]);
});

test("dashboard reports failed refreshes without exposing host errors and allows a retry", () => {
  const { receive, rendered, errors, sent, refresh } = connect();
  receive(update);
  refresh();
  receive({ id: sent.at(-1).id, error: { code: -32603, message: "private details" } });
  assert.equal(errors.length, 1);
  assert.doesNotMatch(errors[0], /private details/);
  assert.deepEqual(rendered, [dashboard]);
  refresh();
  assert.equal(sent.filter(msg => msg.method === "tools/call").length, 2);
  receive({ id: sent.at(-1).id, result: { ...update.params, isError: true } });
  assert.equal(errors.length, 2);
  assert.deepEqual(rendered, [dashboard]);
});
