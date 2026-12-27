// Integration check for a local production build. Starts a fresh, loopback-only
// MongoDB and Next server, plus a deterministic stand-in for model responses.
// Never connect to a developer's configured database or call a live provider.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createHash, randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { MongoClient } from "mongodb";
import { encode } from "next-auth/jwt";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const host = "127.0.0.1";
const publicOrigin = "https://collato.example.test";
const redirect_uri = "https://chatgpt.com/connector_platform_oauth_redirect";
const resource = publicOrigin + "/api/mcp";
const secret = () => randomBytes(32).toString("base64url");
const authSecret = secret();
const directory = await mkdtemp(join(tmpdir(), "collato-mcp-"));
const children = [];
const clients = [];
let mongo;

async function port() {
  const server = createServer().listen(0, host);
  await once(server, "listening");
  const number = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return number;
}
function start(program, args, env) {
  const child = spawn(program, args, { env, stdio: ["ignore", "ignore", "inherit"] });
  children.push(child);
  return once(child, "spawn");
}
async function until(check) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (children.some(child => child.exitCode !== null || child.signalCode)) throw new Error("Local test service exited.");
    const result = await check();
    if (result) return result;
    await sleep(100);
  }
  throw new Error("Timed out waiting for local test service.");
}

const model = createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = JSON.parse(Buffer.concat(chunks));
  res.setHeader("content-type", "application/json");
  if (req.url === "/v1/embeddings") return res.end(JSON.stringify({ data: body.input.map(() => ({ embedding: [1, 0] })) }));
  if (req.url !== "/v1/responses") { res.statusCode = 404; return res.end("{}"); }
  const { originalUpdate, tasks, captureDate } = JSON.parse(body.input[1].content[0].text);
  const bench = originalUpdate.match(/^Bench press (\d+(?:\.\d+)?) kg/);
  const choice = originalUpdate.startsWith("I chose");
  const promise = originalUpdate.startsWith("I will");
  const kind = bench ? "measurement" : choice ? "decision" : promise ? "commitment" : "activity";
  const events = [{
    project: bench ? "Fitness" : "Legal Arena", kind, date: captureDate,
    title: bench ? "Bench press" : originalUpdate, quote: originalUpdate, confidence: .99,
    metric: bench ? "Bench press" : null, value: bench ? Number(bench[1]) : null, unit: bench ? "kg" : null
  }];
  const clarify = originalUpdate === "I finished it.";
  const action = {
    action: tasks.length ? "update" : "create", taskId: tasks[0]?.id || null,
    title: tasks.length ? null : "Fix checkout", description: null,
    status: originalUpdate.includes("finished") ? "done" : "in_progress",
    assigneeEmail: null, dueDate: null, confidence: clarify ? 0.5 : 1,
    evidenceQuote: originalUpdate, question: clarify ? "Mark checkout done?" : null, reason: "Fixture"
  };
  const text = JSON.stringify({ summary: "Test update", events, actions: bench || choice || promise ? [] : [action] });
  res.end(JSON.stringify({ object: "response", output: [{ type: "message", content: [{ type: "output_text", text }] }] }));
});

try {
  const dbPort = await port();
  const uri = `mongodb://${host}:${dbPort}`;
  await start(process.env.MONGOD_BIN || "mongod", ["--dbpath", directory, "--bind_ip", host, "--port", String(dbPort), "--wiredTigerCacheSizeGB", "0.25", "--nounixsocket"], process.env);
  mongo = new MongoClient(uri, { serverSelectionTimeoutMS: 10000 });
  await mongo.connect();
  const db = mongo.db("collato");
  model.listen(0, host);
  await once(model, "listening");
  const appPort = await port();
  const local = `http://${host}:${appPort}`;
  await start(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", host, "-p", String(appPort)], {
    PATH: process.env.PATH, HOME: process.env.HOME, MONGODB_URI: uri, AUTH_SECRET: authSecret,
    MCP_BASE_URL: publicOrigin, AUTH_URL: local, NEXTAUTH_URL: local, CRON_SECRET: secret(),
    OPENAI_API_KEY: "test-only", OPENAI_BASE_URL: `http://${host}:${model.address().port}/v1`, NEXT_TELEMETRY_DISABLED: "1"
  });
  const request = (path, options) => fetch(local + path, { ...options, redirect: "manual" });
  const meta = await until(() => request("/.well-known/oauth-protected-resource/api/mcp").catch(() => null));
  assert.equal(meta.status, 200);
  assert.equal((await meta.json()).resource, resource);
  const denied = await request("/api/mcp", { method: "POST" });
  assert.equal(denied.status, 401);
  assert.match(denied.headers.get("www-authenticate"), /resource_metadata/);
  const registration = await request("/oauth/register", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ redirect_uris: [redirect_uri], token_endpoint_auth_method: "none" })
  });
  assert.equal(registration.status, 201);
  const { client_id } = await registration.json();
  const connect = async email => {
    const { insertedId } = await db.collection("auth_users").insertOne({ email, name: "Test User", emailVerified: new Date() });
    const salt = "authjs.session-token";
    const session = await encode({ token: { sub: String(insertedId), email }, secret: authSecret, salt });
    const cookie = salt + "=" + session;
    const code_verifier = secret();
    const code_challenge = createHash("sha256").update(code_verifier).digest("base64url");
    const params = new URLSearchParams({ response_type: "code", state: "test", client_id, redirect_uri, resource, code_challenge, code_challenge_method: "S256" });
    const page = await request("/oauth/authorize?" + params, { headers: { cookie } });
    assert.equal(page.status, 200);
    const csrf = (await page.text()).match(/name="csrf" value="([^"]+)"/)[1];
    const grant = await request("/oauth/authorize", {
      method: "POST", headers: { cookie, origin: publicOrigin }, body: new URLSearchParams({ csrf, decision: "allow" })
    });
    assert.equal(grant.status, 303);
    const callback = new URL(grant.headers.get("location"));
    assert.equal(callback.searchParams.get("iss"), publicOrigin);
    const token = await request("/oauth/token", {
      method: "POST", body: new URLSearchParams({ grant_type: "authorization_code", client_id, code_verifier, resource, redirect_uri, code: callback.searchParams.get("code") })
    });
    assert.equal(token.status, 200);
    const { access_token } = await token.json();
    const client = new Client({ name: "integration", version: "1.0" });
    clients.push(client);
    await client.connect(new StreamableHTTPClientTransport(new URL(local + "/api/mcp"), {
      requestInit: { headers: { Authorization: "Bearer " + access_token } }
    }));
    const call = async (name, args = {}, expectError = false) => {
      const result = await client.callTool({ name, arguments: args });
      assert.equal(Boolean(result.isError), expectError, name + " " + JSON.stringify(result.content));
      return result.structuredContent;
    };
    const dashboard = async args => {
      const result = await client.callTool({ name: "show_dashboard", arguments: args });
      assert.ok(!result.isError, JSON.stringify(result.content));
      assert.equal(result.structuredContent.eventCount, result._meta.dashboard.events.length);
      return result._meta.dashboard;
    };
    return { call, cookie, access_token, dashboard, client };
  };
  const { call, cookie, access_token, dashboard, client } = await connect("alice@example.test");
  const other = await connect("bob@example.test");
  assert.equal((await call("get_progress")).tasks.length, 0);
  assert.deepEqual((await dashboard({})).events, []);
  assert.equal(await db.collection("workspaces").countDocuments(), 0);
  console.log("OAuth discovery, registration, consent, token exchange and client initialization passed.");

  const waitForBoard = updateId => until(async () => {
    const record = (await call("get_context", { updateId })).updates[0];
    assert.ok(record);
    assert.ok(!["failed", "blocked"].includes(record.automationState));
    return record.automationState === "succeeded";
  });
  const first = { text: "I started fixing checkout (mobile)." };
  const saved = await call("record_update", first);
  const duplicate = await call("record_update", first);
  assert.equal(saved.updateId, duplicate.updateId);
  assert.equal(duplicate.replayed, true);
  await waitForBoard(saved.updateId);
  assert.equal((await call("get_context", { query: "(mobile)" })).updates.length, 1);
  const initial = await call("get_progress");
  assert.equal(initial.tasks[0].status, "in_progress");
  assert.equal(initial.tasks[0].project, "Legal Arena");
  assert.equal((await call("get_progress", { project: "Fitness" })).tasks.length, 0);
  assert.equal((await call("get_progress", { project: "legal arena" })).tasks.length, 1);
  const boardPath = new URL(initial.boardUrl).pathname;
  const board = await request(boardPath, { headers: { cookie } });
  assert.equal(board.status, 200);
  assert.match(await board.text(), /Fix checkout/);
  const outsider = await request(boardPath, { headers: { cookie: other.cookie } });
  assert.ok([303, 307, 404].includes(outsider.status));
  assert.equal((await other.call("get_context", { updateId: saved.updateId })).updates.length, 0);
  const completion = await call("record_update", { text: "I finished fixing checkout." });
  await waitForBoard(completion.updateId);
  assert.equal((await call("get_progress")).tasks[0].status, "done");
  console.log("Saved one update across retries, moved one real Kanban card, checked rendering and owner isolation.");

  const correction = { updateId: completion.updateId, expectedRevision: 1, text: "Checkout is still in progress." };
  await other.call("correct_update", correction, true);
  const revised = await call("correct_update", correction);
  assert.equal(revised.revision, 2);
  await waitForBoard(revised.updateId);
  assert.equal((await call("correct_update", correction)).replayed, true);
  await call("correct_update", { ...correction, text: "Stale overwrite" }, true);
  assert.equal((await call("get_context", { query: "finished" })).updates.length, 0);
  const revisedBoard = await call("get_progress");
  assert.equal(revisedBoard.tasks.length, 1);
  assert.equal(revisedBoard.tasks[0].status, "in_progress");
  const uncertain = await call("record_update", { text: "I finished it." });
  await waitForBoard(uncertain.updateId);
  const review = (await call("get_progress")).questions[0];
  const decision = { reviewId: review.reviewId, decision: "approve" };
  await other.call("resolve_review", decision, true);
  await call("resolve_review", decision);
  assert.equal((await call("get_progress")).tasks[0].status, "done");
  const entry = async (text, eventDate) => {
    const saved = await call("record_update", { text, eventDate });
    await waitForBoard(saved.updateId);
    return saved;
  };
  await entry("I chose Paddle for Legal Arena.", "2026-12-17");
  await entry("I will test mobile checkout.", "2026-12-18");
  await entry("Bench press 10 kg per hand.", "2026-12-19");
  const latest = await entry("Bench press 15 kg per hand.", "2026-12-23");
  assert.equal((await dashboard({ view: "trends", metric: "Bench press" })).events[0].value, 15);
  const corrected = await call("correct_update", {
    updateId: latest.updateId, expectedRevision: 1, text: "Bench press 12.5 kg per hand."
  });
  await waitForBoard(corrected.updateId);
  const series = await dashboard({ view: "trends", project: "fitness" });
  assert.deepEqual(series.events.map(item => [item.date, item.value, item.unit]), [["2026-12-23", 12.5, "kg"], ["2026-12-19", 10, "kg"]]);
  assert.equal(series.projects.length, 1);
  assert.equal((await dashboard({ since: "2026-12-23", before: "2026-12-24", view: "calendar" })).events.length, 1);
  assert.equal((await dashboard({ kind: "decision" })).events[0].project, "Legal Arena");
  assert.equal((await dashboard({ kind: "commitment" })).events.length, 1);
  assert.equal((await dashboard({})).projects.length, 2);
  assert.equal((await other.dashboard({})).events.length, 0);
  const detail = (await call("get_context", { updateId: latest.updateId })).updates[0];
  assert.equal(detail.events[0].value, 12.5);
  assert.equal(detail.eventDate, "2026-12-23");
  const widget = (await client.listResources()).resources[0];
  const template = (await client.readResource({ uri: widget.uri })).contents[0];
  assert.equal(template.mimeType, "text/html;profile=mcp-app");
  assert.ok(!template.text.includes("I chose Paddle"));
  const insights = new URL(series.dashboardUrl).pathname;
  const page = await request(insights, { headers: { cookie } });
  assert.equal(page.status, 200);
  assert.match(await page.text(), /I chose Paddle/);
  const forbidden = await request(insights, { headers: { cookie: other.cookie } });
  assert.ok([303, 307, 404].includes(forbidden.status));
  assert.doesNotMatch(await forbidden.text(), /I chose Paddle/);
  console.log("Personal dashboard, scoped projects, dated events, chart corrections and MCP App resource passed.");
  await db.collection("workspace_updates").updateOne({ body: first.text }, { $set: { aiPrivate: true } });
  assert.equal((await call("get_progress")).tasks.length, 0);
  assert.equal((await call("get_context", { updateId: saved.updateId })).updates.length, 0);
  assert.ok(!(await dashboard({})).events.some(item => item.updateId === saved.updateId));
  await request("/oauth/revoke", { method: "POST", body: new URLSearchParams({ client_id, token: access_token }) });
  assert.equal((await request("/api/mcp", { method: "POST", headers: { authorization: "Bearer " + access_token } })).status, 401);
  console.log("Corrections, stale writes, clarification, AI exclusions and revocation passed.");
} finally {
  await Promise.allSettled(clients.map(client => client.close()));
  await mongo?.close();
  model.close();
  for (const child of children.reverse()) {
    if (child.pid && child.exitCode === null && !child.signalCode) {
      const done = once(child, "exit");
      child.kill();
      await done;
    }
  }
  await rm(directory, { recursive: true, force: true });
}
