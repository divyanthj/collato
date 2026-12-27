import assert from "node:assert/strict";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import * as server from "../lib/mcp/server.js";
import { loadModule } from "./helpers/automation-fixture.mjs";

const origin = "https://collato.test";
const endpoint = origin + "/api/mcp";
const full = { email: "member@example.test", scopes: ["collato:read", "collato:write"] };
async function route(identity, executeTool) {
  return loadModule("app/api/mcp/route.js", {
    "@/lib/mcp/oauth": { mcpOrigin: () => origin, allowedMcpOrigin: sender => sender === origin || sender === "https://chatgpt.com", authenticateMcp: async () => identity },
    "@/lib/mcp/server": server,
    "@/lib/mcp/tools": { executeTool }
  });
}
async function connected(t, identity = full, executeTool = async () => ({ status: "saved" })) {
  const api = await route(identity, executeTool);
  const client = new Client({ name: "collato-test", version: "1.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(endpoint), {
    fetch: async (url, init) => api[init.method](new Request(url, init))
  }));
  t.after(() => client.close());
  return client;
}

test("OAuth challenge, origin validation, HTTP negotiation and body limits", async () => {
  const api = await route(null, async () => assert.fail());
  const unauth = await api.POST(new Request(endpoint, { method: "POST", headers: { cookie: "authenticated_browser=1" } }));
  assert.equal(unauth.status, 401);
  assert.match(unauth.headers.get("www-authenticate"), /oauth-protected-resource\/api\/mcp/);
  assert.match(unauth.headers.get("cache-control"), /no-store/);
  const invalid = await api.POST(new Request(endpoint, { headers: { Authorization: "Bearer expired" } }));
  assert.match(invalid.headers.get("www-authenticate"), /invalid_token/);
  const auth = await route(full, async () => assert.fail());
  const send = (headers, body = "{}") => auth.POST(new Request(endpoint, { method: "POST", headers, body }));
  assert.equal((await send({ origin: "https://other.test" })).status, 403);
  assert.equal((await send({})).status, 406);
  const headers = { accept: "application/json, text/event-stream", "content-type": "application/json" };
  assert.equal((await send(headers, "X".repeat(32769))).status, 413);
  assert.equal((await send(headers, "not json")).status, 400);
  assert.equal(auth.GET().status, 405);
});

test("official Streamable HTTP client initializes, discovers scoped tools and submits validated data", async t => {
  const calls = [];
  const client = await connected(t, full, async (...args) => { calls.push(args); return { status: "saved", revision: 1 }; });
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(it => it.name).sort(), ["correct_update", "get_context", "get_progress", "get_team_report", "list_report_targets", "record_update", "resolve_review", "show_dashboard"]);
  for (const tool of tools) {
    assert.equal(tool.inputSchema.additionalProperties, false);
    assert.equal(tool.annotations.readOnlyHint, tool.name.startsWith("get_") || tool.name === "list_report_targets" || tool.name === "show_dashboard");
    assert.deepEqual(tool._meta.securitySchemes[0].scopes, tool.name.includes("report") ? ["collato:reports"] : tool.annotations.readOnlyHint ? ["collato:read"] : full.scopes);
  }
  const result = await client.callTool({ name: "record_update", arguments: { text: "  Fixed the banner. " } });
  assert.equal(result.structuredContent.status, "saved");
  assert.deepEqual(calls, [["record_update", { text: "Fixed the banner." }, full.email, origin, undefined]]);
  assert.equal((await client.callTool({ name: "get_progress", arguments: {} })).structuredContent.revision, 1);
});

test("read grants cannot write, user-supplied destinations, query operators and stale inputs never reach handlers", async t => {
  let calls = 0;
  const execute = async () => { calls++; return {}; };
  const reader = await connected(t, { ...full, scopes: ["collato:read"] }, execute);
  for (const name of ["correct_update", "record_update", "resolve_review"]) {
    const denied = await reader.callTool({ name, arguments: {} });
    assert.equal(denied.isError, true);
    assert.match(denied._meta["mcp/www_authenticate"][0], /insufficient_scope/);
  }
  const client = await connected(t, full, execute);
  for (const [name, args] of [
    ["record_update", { text: "hello", workspaceSlug: "other" }],
    ["record_update", { text: "secret", email: "other@example.test" }],
    ["record_update", { text: "Update", eventDate: "2026-02-30" }],
    ["show_dashboard", { project: { $ne: null } }], ["show_dashboard", { workspaceSlug: "another" }],
    ["show_dashboard", { view: "delete" }], ["show_dashboard", { since: "2026-04-31" }],
    ["record_update", { text: " " }], ["record_update", { text: "x".repeat(4001) }],
    ["get_progress", { limit: 21 }], ["get_context", { query: { $ne: null } }],
    ["correct_update", { updateId: "a".repeat(24), text: "Replacement" }],
    ["resolve_review", { reviewId: "b".repeat(24), decision: "drop" }]
  ]) assert.equal((await client.callTool({ name, arguments: args })).isError, true);
  assert.equal(calls, 0);
});

test("internal errors are redacted and concurrent clients cannot exchange identity", async t => {
  const execute = async (name, args, email) => {
    if (args.query) throw new Error("database internals");
    return { actor: email };
  };
  const clients = await Promise.all(["a", "b"].map(email => connected(t, { ...full, email }, execute)));
  const results = await Promise.all(clients.map(c => c.callTool({ name: "get_context", arguments: {} })));
  assert.deepEqual(results.map(result => result.structuredContent.actor), ["a", "b"]);
  const failed = await clients[0].callTool({ name: "get_progress", arguments: { query: "banner" } });
  assert.equal(failed.isError, true);
  assert.doesNotMatch(JSON.stringify(failed), /database internals/);
});

test("dashboard is a read-only MCP App, with a static resource and private view data", async t => {
  const reader = { email: full.email, scopes: ["collato:read"] };
  const quote = "I pressed 12.5 kg today.";
  const client = await connected(t, reader, async (name, args, email) => {
    assert.equal(name, "show_dashboard");
    assert.equal(email, reader.email);
    return { view: args.view, projects: [{ name: "Fitness", count: 1 }], events: [{ quote }], hasMore: false, pending: 0 };
  });
  const { resources } = await client.listResources();
  assert.equal(resources.length, 1);
  const { uri } = resources[0];
  const { tools } = await client.listTools();
  const tool = tools.find(item => item.name === "show_dashboard");
  assert.equal(tool._meta.ui.resourceUri, uri);
  assert.ok(tool.outputSchema.required.includes("eventCount"));
  assert.deepEqual(tool._meta.ui.visibility, ["model", "app"]);
  assert.deepEqual((await client.listResourceTemplates()).resourceTemplates, []);
  const resource = (await client.readResource({ uri })).contents[0];
  assert.equal(resource.mimeType, "text/html;profile=mcp-app");
  assert.equal(resource._meta.ui.domain, origin);
  assert.deepEqual(resource._meta.ui.csp.connectDomains, []);
  assert.match(resource.text, /ui\/notifications\/tool-result/);
  assert.doesNotMatch(resource.text, /<script[^>]+src=/i);
  assert.ok(!resource.text.includes(quote));
  await assert.rejects(client.readResource({ uri: "ui://collato/unknown.html" }));
  const filters = { view: "trends", project: "Fitness" };
  const response = await client.callTool({ name: tool.name, arguments: filters });
  assert.deepEqual(response._meta.filters, filters);
  assert.equal(response._meta.dashboard.events[0].quote, quote);
  assert.equal(response.structuredContent.eventCount, 1);
  assert.ok(!JSON.stringify([response.structuredContent, response.content]).includes(quote));
});

test("a bearer without read scope cannot load a dashboard template or its data", async t => {
  const client = await connected(t, { ...full, scopes: ["collato:write"] }, async () => assert.fail());
  assert.deepEqual((await client.listResources()).resources, []);
  await assert.rejects(client.readResource({ uri: "ui://collato/personal-dashboard-v2.html" }));
  assert.equal((await client.callTool({ name: "show_dashboard", arguments: {} })).isError, true);
});

test("report tools use separate consent and never accept an actor, arbitrary target or personal token", async t => {
  const actor = { ...full, scopes: ["collato:reports"], assistant: "Claude" };
  const targets = await connected(t, actor, async (name, args, email, base, client) => {
    assert.equal(email, actor.email);
    assert.equal(client, "Claude");
    assert.equal(base, origin);
    assert.ok(["get_team_report", "list_report_targets"].includes(name));
    return { items: [] };
  });
  const personal = await connected(t, full, () => assert.fail());
  for (const [name, args] of [["get_team_report", { organizationSlug: "acme" }], ["list_report_targets", {}]]) {
    const denied = await personal.callTool({ name, arguments: args });
    assert.match(denied._meta["mcp/www_authenticate"][0], /collato:reports/);
    assert.deepEqual((await targets.callTool({ name, arguments: args })).structuredContent, { items: [] });
  }
  for (const [name, args] of [["get_context", {}], ["show_dashboard", {}], ["record_update", { text: "test" }],
    ["get_team_report", { organizationSlug: "private_1" }], ["get_team_report", { organizationSlug: "acme", since: "2026-02-30" }],
    ["list_report_targets", { email: actor.email }]]) assert.equal((await targets.callTool({ name, arguments: args })).isError, true);
  assert.deepEqual((await targets.listResources()).resources, []);
});
