import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import { test } from "node:test";
import { ObjectId } from "mongodb";
import { loadModule, memoryDatabase } from "./helpers/automation-fixture.mjs";

const phone = "919012345678";
const telegramId = 34891527;
const now = Date.parse("2026-12-27T20:15:00Z") / 1000;
const owner = { email: "owner@example.test", id: String(new ObjectId()) };
const other = { email: "other@example.test", id: String(new ObjectId()) };
const wa = (text, item = {}, value = {}) => ({
  object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value: {
    messaging_product: "whatsapp", metadata: { phone_number_id: "12345" },
    messages: [{ type: "text", from: phone, timestamp: String(now), id: "wamid.one", text: { body: text }, ...item }],
    ...value
  } }] }]
});
const tg = (text, item = {}) => ({
  message: { message_id: 1, date: now, text, chat: { type: "private", id: telegramId },
    from: { id: telegramId, is_bot: false }, ...item }
});

async function fixture() {
  const env = {
    AUTH_SECRET: crypto.randomUUID(), WHATSAPP_APP_SECRET: crypto.randomUUID(), WHATSAPP_VERIFY_TOKEN: "verify",
    WHATSAPP_ACCESS_TOKEN: "test-only", WHATSAPP_GRAPH_VERSION: "v22.0", WHATSAPP_PHONE_NUMBER_ID: "12345",
    WHATSAPP_NUMBER: "918111111111", TELEGRAM_WEBHOOK_SECRET: crypto.randomUUID(),
    TELEGRAM_BOT_TOKEN: "12345:test-only", TELEGRAM_BOT_USERNAME: "collato_test"
  };
  const store = memoryDatabase({ auth_users: [owner, other].map(user => ({ _id: new ObjectId(user.id), email: user.email })) });
  const db = { collection: name => ({ ...store.db.collection(name), createIndex: async () => {} }) };
  const sent = [], saves = [];
  const state = { replyOk: true, saveError: null, seconds: now };
  class Clock extends Date {
    constructor(...args) { super(...(args.length ? args : [Clock.now()])); }
    static now() { return state.seconds * 1000; }
  }
  const globals = { process: { env }, Date: Clock, AbortSignal, fetch: async (url, options) => {
    sent.push({ url, ...options, body: JSON.parse(options.body) });
    return { ok: state.replyOk };
  } };
  const providers = await loadModule("lib/channels/providers.js", { "node:crypto": crypto }, globals);
  const links = await loadModule("lib/channels/links.js", {
    "node:crypto": crypto, mongodb: { ObjectId }, "@/lib/channels/providers": providers,
    "@/lib/mcp/intake": { savePersonalEntry: async input => {
      saves.push({ ...input });
      if (state.saveError) throw Object.assign(new Error("Private database detail"), { status: state.saveError });
    } }
  }, globals);
  const route = await loadModule("app/api/channels/[provider]/route.js", {
    "@/lib/mongodb": { getDatabase: () => db }, "@/lib/channels/providers": providers, "@/lib/channels/links": links
  }, globals);
  const url = "https://collato.example/api/channels/";
  const challenge = (provider, token = "verify", id = "42") => route.GET(new Request(url + provider +
    "?hub.mode=subscribe&hub.challenge=" + id + "&hub.verify_token=" + token), { params: { provider } });
  const signature = body => "sha256=" + crypto.createHmac("sha256", env.WHATSAPP_APP_SECRET).update(body).digest("hex");
  const post = (provider, payload, headers = {}) => {
    const body = typeof payload === "string" ? payload : JSON.stringify(payload);
    const auth = provider === "telegram" ? { "x-telegram-bot-api-secret-token": env.TELEGRAM_WEBHOOK_SECRET }
      : { "x-hub-signature-256": signature(body) };
    return route.POST(new Request(url + provider, { method: "POST", body,
      headers: { "content-type": "application/json", ...auth, ...headers } }), { params: { provider } });
  };
  const code = () => {
    const { body } = sent.at(-1);
    return (body.text.body || body.text).match(/[a-f0-9]{24}$/)[0];
  };
  const connect = (provider, token = code(), user = owner, timeZone = "Asia/Kolkata") =>
    links.changeConnection(db, user, { provider, action: "connect", code: token, timeZone });
  return { env, providers, links, state, db, post, connect, code, challenge, signature, sent, saves,
    accounts: store.rowsFor("auth_users"), records: store.rowsFor("personal_channels") };
}

test("provider setup and challenge disclose only public destinations and validated challenges", async () => {
  const f = await fixture();
  const valid = f.challenge("whatsapp");
  assert.equal(valid.status, 200);
  assert.equal(await valid.text(), "42");
  assert.equal(f.challenge("whatsapp", "wrong").status, 403);
  assert.equal(f.challenge("whatsapp", "verify", "invalid").status, 403);
  assert.equal(f.challenge("telegram").status, 404);
  const data = await f.links.connectionStatus(f.db, owner);
  assert.deepEqual(Array.from(data, item => item.href), ["https://wa.me/918111111111?text=CONNECT", "https://t.me/collato_test?start=connect"]);
  assert.doesNotMatch(JSON.stringify(data), /test-only|verify/);
  delete f.env.AUTH_SECRET;
  assert.equal(f.providers.providerInfo("telegram"), null);
  assert.equal((await f.post("whatsapp", wa("CONNECT"))).status, 404);
});

test("unsigned, changed, oversized and malformed webhooks cannot initiate pairing", async () => {
  const f = await fixture();
  const message = wa("CONNECT");
  const stale = f.signature(JSON.stringify(message, null, 2));
  assert.equal((await f.post("whatsapp", message, { "x-hub-signature-256": stale })).status, 401);
  assert.equal((await f.post("telegram", tg("/start"), { "x-telegram-bot-api-secret-token": "invalid" })).status, 401);
  assert.equal((await f.post("whatsapp", message, { "content-type": "text/plain" })).status, 415);
  assert.equal((await f.post("whatsapp", "{")).status, 400);
  assert.equal((await f.post("whatsapp", "x".repeat(256 * 1024 + 1))).status, 413);
  assert.equal((await f.post("unknown", message)).status, 404);
  assert.equal(f.sent.length + f.records.length + f.saves.length, 0);
});

test("only direct human text addressed to this bot or business number can reach intake", async () => {
  const f = await fixture();
  for (const message of [
    wa("CONNECT", {}, { metadata: { phone_number_id: "999" } }),
    wa("CONNECT", { type: "audio" }), wa("CONNECT", { group_id: "g" }),
    wa("CONNECT", {}, { group_id: "g" }), wa("CONNECT", { context: { group_id: "g" } }),
    wa("CONNECT", { from: "bad" }), wa("CONNECT", { timestamp: now + 3600 }),
    wa("CONNECT", {}, { messages: [], statuses: [{ status: "delivered" }] })
  ]) assert.equal((await f.post("whatsapp", message)).status, 200);
  for (const message of [
    tg("/start", { chat: { type: "group", id: telegramId } }),
    tg("/start", { from: { id: telegramId + 1, is_bot: false } }),
    tg("/start", { from: { id: telegramId, is_bot: true } }),
    tg("/start", { sender_chat: { id: telegramId } }), { edited_message: tg("/start").message }
  ]) assert.equal((await f.post("telegram", message)).status, 200);
  await f.post("telegram", tg("This unlinked message is ignored."));
  await f.post("whatsapp", wa("This unlinked message is ignored."));
  assert.equal(f.sent.length + f.records.length + f.saves.length, 0);
});

test("WhatsApp code is single-use and scoped to the provider, sender and active Collato account", async () => {
  const f = await fixture();
  await f.post("whatsapp", wa("CONNECT"));
  const code = f.code(), [outbound] = f.sent;
  assert.equal(outbound.url, "https://graph.facebook.com/v22.0/12345/messages");
  assert.equal(outbound.redirect, "error");
  assert.equal(outbound.body.to, phone);
  assert.ok(!JSON.stringify(f.records).includes(phone));
  assert.ok(!JSON.stringify(f.records).includes(code));
  assert.equal(await f.connect("telegram", code), false);
  assert.equal(await f.connect("whatsapp", code, { ...owner, email: other.email }), false);
  assert.equal(await f.connect("whatsapp", code, owner, "Invalid/Zone"), false);
  assert.equal(await f.connect("whatsapp", code), true);
  assert.equal(await f.connect("whatsapp", code, other), false);
  assert.equal(f.records[0].codeHash, undefined);
  assert.equal(f.records[0].expiresAt, undefined);
  assert.ok((await f.links.connectionStatus(f.db, owner))[0].linkedAt);
  assert.equal((await f.links.connectionStatus(f.db, other))[0].linkedAt, null);
  await f.post("whatsapp", wa("Ignored", { from: "918765432100" }));
  await f.post("whatsapp", wa("Before linking", { timestamp: now - 1 }));
  await f.post("whatsapp", wa("  Pressed 12.5 kg  ", { id: "wamid.two", timestamp: now + 1, email: other.email }));
  assert.equal(f.saves.length, 1);
  assert.equal(f.saves[0].email, owner.email);
  assert.equal(f.saves[0].source, "whatsapp");
  assert.equal(f.saves[0].eventDate, "2026-12-28");
  assert.equal(f.saves[0].text, "Pressed 12.5 kg");
  assert.ok(!f.saves[0].sourceId.includes(phone));
  f.accounts.shift();
  await f.post("whatsapp", wa("Removed account", { id: "wamid.three", timestamp: now + 2 }));
  assert.equal(f.saves.length, 1);
});

test("Telegram retries reuse the same code without extending expiry or replacing a newer request", async () => {
  const f = await fixture();
  assert.equal((await f.post("telegram", tg("/start", { date: now + 10 }))).status, 503);
  assert.equal(f.sent.length, 0);
  const start = tg("/start connect");
  f.state.replyOk = false;
  assert.equal((await f.post("telegram", start)).status, 503);
  const code = f.code(), expires = +f.records[0].expiresAt;
  assert.equal(f.sent[0].url, "https://api.telegram.org/bot12345:test-only/sendMessage");
  assert.equal(f.sent[0].body.chat_id, String(telegramId));
  f.state.replyOk = true;
  f.state.seconds += 30;
  assert.equal((await f.post("telegram", start)).status, 200);
  assert.equal(f.code(), code);
  assert.equal(+f.records[0].expiresAt, expires);
  await f.post("telegram", tg("/start", { message_id: 2, date: f.state.seconds }));
  const latest = f.code();
  assert.notEqual(latest, code);
  await f.post("telegram", start);
  assert.equal(f.code(), latest);
  assert.equal(await f.connect("telegram", code), false);
  f.state.seconds += 601;
  assert.equal(await f.connect("telegram", latest), false);
  await f.post("telegram", start);
  assert.equal(f.sent.length, 3);
});

test("provider retries reuse the intake key and only transient failures ask for redelivery", async () => {
  const f = await fixture();
  await f.post("telegram", tg("/start connect"));
  assert.ok(await f.connect("telegram"));
  const payload = tg("Gym workout", { message_id: 2, date: now + 1 });
  f.state.saveError = 429;
  const res = await f.post("telegram", payload);
  assert.equal(res.status, 503);
  assert.equal(await res.text(), "");
  for (const status of [null, 404, 409]) {
    f.state.saveError = status;
    assert.equal((await f.post("telegram", payload)).status, 200);
  }
  assert.equal(f.saves.length, 4);
  assert.equal(new Set(f.saves.map(save => save.sourceId)).size, 1);
  assert.equal(f.saves[0].source, "telegram");
  assert.doesNotMatch(JSON.stringify(f.sent), /Gym workout/);
});

test("STOP and dashboard disconnect retire old pairing codes and reject late deliveries across relinking", async () => {
  const f = await fixture();
  const first = tg("/start");
  await f.post("telegram", first);
  const original = f.code();
  assert.ok(await f.connect("telegram", original));
  const disconnect = { provider: "telegram", action: "disconnect" };
  await f.links.changeConnection(f.db, other, disconnect);
  assert.ok(f.records[0].active);
  f.state.seconds += 5;
  const stop = tg("/stop", { message_id: 3, date: f.state.seconds });
  await f.post("telegram", stop);
  assert.equal(f.records[0].active, false);
  assert.equal(f.records[0].email, undefined);
  assert.equal(f.records[0].userId, undefined);
  await f.post("telegram", first);
  assert.equal(f.sent.length, 1);
  assert.equal(await f.connect("telegram", original, other), false);
  await f.post("telegram", tg("After STOP", { message_id: 4, date: f.state.seconds }));
  f.state.seconds += 10;
  const next = tg("/start", { message_id: 5, date: f.state.seconds });
  await f.post("telegram", next);
  const replacement = f.code();
  assert.notEqual(original, replacement);
  assert.ok(await f.connect("telegram", replacement, other));
  await f.post("telegram", stop);
  await f.post("telegram", tg("Previous owner's content", { message_id: 2, date: now + 2 }));
  await f.post("telegram", tg("Now linked", { message_id: 6, date: f.state.seconds + 1 }));
  assert.equal(f.saves.length, 1);
  assert.equal(f.saves[0].email, other.email);
  assert.equal(f.saves[0].text, "Now linked");
  f.state.seconds += 5;
  await f.links.changeConnection(f.db, other, disconnect);
  await f.post("telegram", next);
  assert.equal(f.sent.length, 2);
  assert.equal(await f.connect("telegram", replacement), false);
  assert.equal((await f.links.connectionStatus(f.db, other))[1].linkedAt, null);
});
