// Integration check for a local production build. Starts a fresh, loopback-only
// MongoDB and Next server, plus a deterministic stand-in for model responses.
// Never connect to a developer's configured database or call a live provider.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createHash, createHmac, randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { MongoClient } from "mongodb";
import { encode } from "next-auth/jwt";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { checkDeployment } from "../lib/mcp/deployment-check.js";

const host = "127.0.0.1";
const publicOrigin = "https://collato.example.test";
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

const replies = new Map();
const waSecret = secret(), tgSecret = secret();
const model = createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = JSON.parse(Buffer.concat(chunks));
  res.setHeader("content-type", "application/json");
  if (req.url.startsWith("/reply/")) {
    replies.set(req.url.endsWith("telegram.org") ? "telegram" : "whatsapp", body.text.body || body.text);
    return res.end(JSON.stringify({ ok: true }));
  }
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
  const trial = process.argv.includes("--trial");
  const db = mongo.db(trial ? "collato_mcp_trial" : "collato");
  model.listen(0, host);
  await once(model, "listening");
  const appPort = await port();
  const local = `http://${host}:${appPort}`;
  await start(process.execPath, ["--import", "./scripts/tests/local-channel-transport.mjs", "node_modules/next/dist/bin/next", "start", "-H", host, "-p", String(appPort)], {
    ...(trial && { VERCEL_ENV: "preview", COLLATO_MCP_TRIAL: "1" }),
    PATH: process.env.PATH, HOME: process.env.HOME, MONGODB_URI: uri, AUTH_SECRET: authSecret,
    MCP_BASE_URL: publicOrigin, AUTH_URL: local, NEXTAUTH_URL: local, CRON_SECRET: secret(),
    OWNER_FREE_SEATS_JSON: JSON.stringify({ "alice@example.test": 3 }),
    TELEGRAM_WEBHOOK_SECRET: tgSecret, TELEGRAM_BOT_TOKEN: "123:fake", TELEGRAM_BOT_USERNAME: "collato_fixture_bot",
    WHATSAPP_APP_SECRET: waSecret, WHATSAPP_ACCESS_TOKEN: secret(), WHATSAPP_PHONE_NUMBER_ID: "123456",
    WHATSAPP_GRAPH_VERSION: "v25.0", WHATSAPP_VERIFY_TOKEN: "fixture", WHATSAPP_NUMBER: "15555550123",
    OPENAI_API_KEY: "test-only", OPENAI_BASE_URL: `http://${host}:${model.address().port}/v1`, NEXT_TELEMETRY_DISABLED: "1"
  });
  const request = (path, options) => fetch(local + path, { ...options, redirect: "manual" });
  const meta = await until(() => request("/.well-known/oauth-protected-resource/api/mcp").catch(() => null));
  assert.equal(meta.status, 200);
  assert.equal((await meta.json()).resource, resource);
  const denied = await request("/api/mcp", { method: "POST" });
  assert.equal(denied.status, 401);
  assert.match(denied.headers.get("www-authenticate"), /resource_metadata/);
  const discovery = await checkDeployment(publicOrigin, (url, options) => request(new URL(url).pathname, options));
  assert.equal(discovery.ok, true, JSON.stringify(discovery.checks));
  const connect = async (email, scope, redirect_uri = "https://chatgpt.com/connector_platform_oauth_redirect") => {
    const registration = await request("/oauth/register", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ redirect_uris: [redirect_uri], token_endpoint_auth_method: "none" })
    });
    assert.equal(registration.status, 201);
    const { client_id } = await registration.json();
    const existing = await db.collection("auth_users").findOne({ email });
    const insertedId = existing?._id || (await db.collection("auth_users").insertOne({ email, name: "Test User", emailVerified: new Date() })).insertedId;
    const salt = "authjs.session-token";
    const session = await encode({ token: { sub: String(insertedId), email }, secret: authSecret, salt });
    const cookie = salt + "=" + session;
    const code_verifier = secret();
    const code_challenge = createHash("sha256").update(code_verifier).digest("base64url");
    const params = new URLSearchParams({ response_type: "code", state: "test", client_id, redirect_uri, resource, code_challenge, code_challenge_method: "S256" });
    if (scope) params.set("scope", scope);
    const page = await request("/oauth/authorize?" + params, { headers: { cookie } });
    assert.equal(page.status, 200);
    const csrf = (await page.text()).match(/name="csrf" value="([^"]+)"/)[1];
    const grant = await request("/oauth/authorize", {
      method: "POST", headers: { cookie, origin: publicOrigin }, body: new URLSearchParams({ csrf, decision: "allow" })
    });
    assert.equal(grant.status, 303);
    const callback = new URL(grant.headers.get("location"));
    assert.equal(callback.searchParams.get("iss"), publicOrigin);
    assert.equal(callback.origin + callback.pathname, redirect_uri);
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
    return { call, cookie, access_token, dashboard, client, client_id, account: String(insertedId) };
  };
  const { call, cookie, access_token, dashboard, client, client_id, account } = await connect("alice@example.test");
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
  const outcome = ({ updateId, revision }) => call("get_progress", { updateId, revision });
  const submitted = await client.callTool({ name: "record_update", arguments: first });
  const saved = submitted.structuredContent;
  assert.ok(["processing", "applied"].includes(saved.receipt.status));
  assert.deepEqual(submitted._meta.filters, { updateId: saved.updateId, revision: 1 });
  assert.equal(submitted._meta.board.compact, true);
  const duplicate = await call("record_update", first);
  assert.equal(saved.updateId, duplicate.updateId);
  assert.equal(duplicate.replayed, true);
  await waitForBoard(saved.updateId);
  assert.equal((await call("get_context", { query: "(mobile)" })).updates.length, 1);
  const initial = await call("get_progress");
  const cardResult = await client.callTool({ name: "get_progress", arguments: submitted._meta.filters });
  assert.equal(cardResult.structuredContent.receipt.status, "applied");
  assert.deepEqual(cardResult.structuredContent.receipt.taskIds, [initial.tasks[0].taskId]);
  assert.equal(cardResult._meta.board.tasks[0].sourceQuote, first.text);
  assert.ok(!JSON.stringify(cardResult.content).includes(first.text));
  const unavailable = await other.call("get_progress", submitted._meta.filters);
  assert.equal(unavailable.receipt.status, "unavailable");
  assert.deepEqual(unavailable.tasks, []);
  assert.equal(await db.collection("workspaces").countDocuments(), 1);
  const replay = await call("record_update", first);
  assert.equal(replay.replayed, true);
  assert.equal(replay.receipt.status, "applied");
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
  const previousCard = await client.callTool({ name: "get_progress", arguments: submitted._meta.filters });
  assert.equal(previousCard._meta.board.tasks[0].sourceQuote, first.text);
  assert.equal(previousCard._meta.board.tasks[0].status, "done");
  console.log("Saved one update across retries, moved one real Kanban card, checked rendering and owner isolation.");

  const correction = { updateId: completion.updateId, expectedRevision: 1, text: "Checkout is still in progress." };
  await other.call("correct_update", correction, true);
  const revised = await call("correct_update", correction);
  assert.equal(revised.revision, 2);
  await waitForBoard(revised.updateId);
  assert.equal((await call("correct_update", correction)).replayed, true);
  await call("correct_update", { ...correction, text: "Stale overwrite" }, true);
  assert.equal((await call("get_context", { query: "finished" })).updates.length, 0);
  const original = await outcome(completion);
  assert.equal(original.receipt.status, "superseded");
  assert.deepEqual(original.tasks, []);
  const oldRetry = await call("record_update", { text: "I finished fixing checkout." });
  assert.equal(oldRetry.revision, 2);
  assert.equal(oldRetry.receipt.status, "superseded");
  assert.equal(oldRetry.receipt.revision, 1);
  assert.equal((await outcome(revised)).receipt.status, "applied");
  const revisedBoard = await call("get_progress");
  assert.equal(revisedBoard.tasks.length, 1);
  assert.equal(revisedBoard.tasks[0].status, "in_progress");
  const uncertain = await call("record_update", { text: "I finished it." });
  await waitForBoard(uncertain.updateId);
  const review = (await call("get_progress")).questions[0];
  const awaiting = await outcome(uncertain);
  assert.equal(awaiting.receipt.status, "needs_review");
  assert.deepEqual(awaiting.questions, [review]);
  assert.deepEqual((await outcome(revised)).questions, []);
  const decision = { reviewId: review.reviewId, decision: "approve" };
  await other.call("resolve_review", decision, true);
  await call("resolve_review", decision);
  const approved = await outcome(uncertain);
  assert.equal(approved.receipt.status, "applied");
  assert.deepEqual(approved.questions, []);
  assert.equal(approved.tasks[0].status, "done");
  console.log("Receipts for retries, superseded updates, pending and approved changes passed.");
  assert.equal((await call("get_progress")).tasks[0].status, "done");
  const entry = async (text, eventDate) => {
    const saved = await call("record_update", { text, eventDate });
    await waitForBoard(saved.updateId);
    return saved;
  };
  const choice = await entry("I chose Paddle for Legal Arena.", "2026-12-17");
  const note = await outcome(choice);
  assert.equal(note.receipt.status, "recorded");
  assert.deepEqual(note.tasks, []);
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
  const { resources } = await client.listResources();
  assert.equal(resources.length, 2);
  const widget = resources.find(item => item.uri.includes("personal-dashboard"));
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
  const post = (endpoint, data, session = { cookie, account }, origin = local) => request("/api/dashboard/" + endpoint, {
    method: "POST", headers: { cookie: session.cookie, "x-collato-account": session.account, origin, "content-type": "application/json" },
    body: JSON.stringify(data)
  });
  const claude = await connect("alice@example.test", undefined, "https://claude.ai/api/mcp/auth_callback");
  const replayFromClaude = await claude.call("record_update", first);
  assert.equal(replayFromClaude.updateId, saved.updateId);
  assert.equal(replayFromClaude.replayed, true);
  const fromClaude = await claude.call("record_update", { text: "Bench press 19 kg per hand.", eventDate: "2026-12-24" });
  await waitForBoard(fromClaude.updateId);
  assert.equal((await call("get_context", { updateId: fromClaude.updateId })).updates[0].source, "Claude");
  const history = { sourceId: "chatgpt:example:entry", text: "I started testing the mobile store.", eventDate: "2021-06-15" };
  assert.equal((await post("import", history, undefined, "https://other.test")).status, 403);
  assert.equal((await post("import", { ...history, email: "someone@example.test" })).status, 400);
  const savedHistory = await (await post("import", history)).json();
  assert.equal(savedHistory.status, "saved");
  await waitForBoard(savedHistory.updateId);
  assert.equal((await (await post("import", history)).json()).replayed, true);
  const historyCorrection = await call("correct_update", { text: "I started testing checkout.", expectedRevision: 1, updateId: savedHistory.updateId });
  await waitForBoard(historyCorrection.updateId);
  assert.equal((await outcome(historyCorrection)).receipt.status, "recorded");
  const historical = await dashboard({ since: "2021-06-15", before: "2021-06-16" });
  assert.equal(historical.events.length, 1);
  assert.equal(historical.events[0].source, "History import");
  assert.equal((await call("get_progress")).tasks[0].status, "done");
  assert.equal((await call("get_progress")).questions.length, 0);
  console.log("Second assistant, local history import, correction, source labels and unchanged Kanban passed.");

  // Simulate each provider over HTTP, with outbound responses redirected to loopback.
  for (const provider of ["whatsapp", "telegram"]) {
    const send = async (text, id) => {
      const now = Math.floor(Date.now() / 1000);
      const payload = provider === "telegram"
        ? { message: { message_id: id, date: now, from: { id: 801234, is_bot: false }, chat: { type: "private", id: 801234 }, text } }
        : { object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value: {
          messaging_product: "whatsapp", metadata: { phone_number_id: "123456" },
          messages: [{ id: "wamid." + id, from: "15555550177", timestamp: String(now), type: "text", text: { body: text } }]
        } }] }] };
      const body = JSON.stringify(payload);
      const headers = provider === "telegram" ? { "x-telegram-bot-api-secret-token": tgSecret }
        : { "x-hub-signature-256": "sha256=" + createHmac("sha256", waSecret).update(body).digest("hex") };
      const result = await request("/api/channels/" + provider, { method: "POST", headers: { "content-type": "application/json", ...headers }, body });
      assert.equal(result.status, 200, provider + " webhook " + id);
    };
    await send("CONNECT", 1);
    const code = replies.get(provider)?.match(/[a-f0-9]{24}$/)?.[0];
    assert.ok(code, provider + " missing pairing code");
    const bind = { action: "connect", provider, code, timeZone: "Asia/Kolkata" };
    assert.equal((await post("connections", bind, undefined, "https://wrong.example")).status, 403);
    assert.equal((await post("connections", bind)).status, 200);
    assert.equal((await post("connections", bind, other)).status, 400);
    const text = "Bench press 22 kg via " + provider + ".";
    await send(text, 2);
    await send(text, 2);
    const { updates } = await call("get_context", { query: text });
    assert.equal(updates.length, 1);
    assert.equal(updates[0].source.toLowerCase(), provider);
    await waitForBoard(updates[0].updateId);
    if (provider === "telegram") await send("STOP", 3);
    else assert.equal((await post("connections", { action: "disconnect", provider })).status, 200);
    await send("This message must stay outside Collato.", 4);
    assert.equal((await call("get_context", { query: "outside Collato" })).updates.length, 0);
  }
  assert.deepEqual((await other.dashboard({})).events, []);
  console.log("WhatsApp and Telegram pairing, verified hooks, duplicate handling and disconnection passed.");

  const ownerEmail = "alice@example.test";
  const team = { organizationSlug: "acme", workspaceSlug: "alpha", createdAt: new Date() };
  await db.collection("organizations").insertOne({ slug: "acme", name: "Acme", ownerEmail });
  await db.collection("workspaces").insertOne({ organizationSlug: "acme", slug: "alpha", name: "Alpha", ownerEmail });
  await db.collection("workspace_updates").insertMany([{ ...team, body: "Team shipped." }, { ...team, body: "Hidden team note", aiPrivate: true }]);
  await db.collection("workspace_tasks").insertOne({ ...team, title: "Review release", status: "open" });
  const reporter = await connect(ownerEmail, "collato:reports");
  const outsiderReports = await connect("bob@example.test", "collato:reports");
  await call("list_report_targets", {}, true);
  await reporter.call("get_context", {}, true);
  await outsiderReports.call("get_team_report", { organizationSlug: "acme" }, true);
  const targets = await reporter.call("list_report_targets");
  assert.deepEqual(targets.organizations.map(org => org.slug), ["acme"]);
  const report = await reporter.call("get_team_report", { organizationSlug: "acme" });
  assert.equal(report.totals.open, 1);
  assert.equal(report.totals.updates, 1);
  assert.equal(report.workspaces[0].highlights[0].excerpt, "Team shipped.");
  assert.doesNotMatch(JSON.stringify(report), /Bench press|Hidden team note/);
  const settings = await request("/dashboard/connections", { headers: { cookie } });
  assert.equal(settings.status, 200);
  const html = await settings.text();
  assert.ok(html.includes("Claude") && !html.includes(claude.access_token) && !html.includes(tgSecret));
  const remove = { provider: "assistant", action: "disconnect", id: claude.access_token.split(".")[0] };
  assert.equal((await post("connections", remove, other)).status, 400);
  assert.equal((await post("connections", remove)).status, 200);
  assert.equal((await request("/api/mcp", { method: "POST", headers: { authorization: "Bearer " + claude.access_token } })).status, 401);
  console.log("Team reports, separate consent, private-source exclusions and guest denial passed.");
  await db.collection("workspace_updates").updateOne({ body: first.text }, { $set: { aiPrivate: true } });
  assert.equal((await call("get_progress")).tasks.length, 0);
  assert.equal((await call("get_context", { updateId: saved.updateId })).updates.length, 0);
  assert.equal((await outcome(saved)).receipt.status, "unavailable");
  assert.deepEqual((await outcome(uncertain)).tasks, []);
  assert.ok(!(await dashboard({})).events.some(item => item.updateId === saved.updateId));
  await request("/oauth/revoke", { method: "POST", body: new URLSearchParams({ client_id, token: access_token }) });
  assert.equal((await request("/api/mcp", { method: "POST", headers: { authorization: "Bearer " + access_token } })).status, 401);
  console.log("Corrections, stale writes, clarification, AI exclusions and revocation passed.");
  if (trial) {
    assert.deepEqual(await mongo.db("collato").listCollections().toArray(), []);
    console.log("The trial left the primary database untouched.");
  }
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
