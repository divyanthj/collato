import assert from "node:assert/strict";
import { test } from "node:test";
import { loadModule } from "./helpers/automation-fixture.mjs";
import * as history from "../lib/history-import.js";

function node(id, role, parent, text, extra = {}) {
  return {
    parent, message: {
      id, author: { role }, create_time: Date.parse("2026-12-27T00:30:00.000Z") / 1000,
      content: { content_type: "multimodal_text", parts: [text, { asset_pointer: "private-photo" }] },
      ...extra
    }
  };
}

test("only the active branch of visible user text is previewed, without attached media or other roles", async () => {
  const conversation = {
    title: "Private title", id: "secret-conversation", current_node: "end",
    mapping: {
      root: { message: null }, system: node("system", "system", "root", "System message"),
      bot: node("bot", "assistant", "system", "Try lifting 50 kg"),
      tool: node("tool", "tool", "bot", "Tool result"),
      hidden: node("hidden", "user", "tool", "Hidden", { metadata: { is_visually_hidden_from_conversation: true } }),
      image: node("image", "user", "hidden", "", { content: { parts: [{ asset_pointer: "private-photo" }] } }),
      alternate: node("alternate", "user", "image", "An edit I discarded"),
      end: node("secret-id", "user", "image", "Bench press 10 kg.")
    }
  };
  const { rows, skipped, duplicates } = history.parseHistory(JSON.stringify([conversation, conversation]));
  assert.equal(skipped, 2);
  assert.equal(duplicates, 1);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].text, "Bench press 10 kg.");
  const local = new Date("2026-12-27T00:30:00.000Z");
  assert.equal(rows[0].eventDate, "2026-12-" + local.getDate());
  const saved = await history.prepareImport({ ...rows[0], text: "  Redacted text. ", eventDate: "2026-12-10" });
  assert.deepEqual(saved, { text: "Redacted text.", eventDate: "2026-12-10", sourceId: saved.sourceId });
  assert.match(saved.sourceId, /^chatgpt:[a-f\d]{64}$/);
  assert.equal((await history.prepareImport(rows[0])).sourceId, saved.sourceId);
  assert.doesNotMatch(JSON.stringify(saved), /secret|Private|Bench|photo/);
});

test("malformed conversations cannot loop, include a hidden role or invent a date", () => {
  const chat = { current_node: "a", mapping: {
    a: node("a", "user", "a", "Unknown date", { create_time: null }),
    b: node("b", "user", null, "Hidden draft")
  } };
  const { rows } = history.parseHistory(JSON.stringify({ conversations: [chat] }));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].eventDate, "");
  assert.match(history.importIssue(rows[0]), /date/);
  assert.throws(() => history.parseHistory(JSON.stringify([{ role: "assistant", text: "Never import this" }])));
  assert.throws(() => history.parseHistory(JSON.stringify([{ mapping: { a: node("a", "user", null, "Developer instructions", { content: { content_type: "user_editable_context", parts: ["Profile"] } }) } }])));
  for (const text of ["", "{broken", "{}", "[]", "binary\0data"]) assert.throws(() => history.parseHistory(text));
});

test("dated text and JSON keep civil dates, reject overlong selections and deduplicate independently of file order", async () => {
  const { rows, duplicates } = history.parseHistory("2026-12-19 Walked to work.\r\n2026-12-20,Shipped.\n2026-12-20,Shipped.\nMissing a date");
  assert.equal(duplicates, 1);
  assert.deepEqual(rows.map(item => item.eventDate), ["2026-12-20", "2026-12-19", ""]);
  assert.equal(rows[0].text, "Shipped.");
  const reversed = history.parseHistory("2026-12-20 Shipped.\n2026-12-19 Walked to work.");
  assert.deepEqual(await history.prepareImport(rows[0]), await history.prepareImport(reversed.rows[0]));
  const { rows: json } = history.parseHistory(JSON.stringify({ updates: [
    { id: "a", date: "2026-02-29", text: "Invalid day" },
    { id: "b", eventDate: "2024-02-29", text: "Shipped." }
  ] }));
  assert.equal(json[0].eventDate, "2024-02-29");
  assert.match(history.importIssue(json[1]), /date/);
  assert.ok(history.importIssue({ ...json[0], text: " " }));
  assert.ok(history.importIssue({ ...json[0], text: "a".repeat(4001) }));
  assert.equal(history.importIssue({ ...json[0], text: "a".repeat(4000) }), "");
  assert.match((await history.prepareImport(json[0])).sourceId, /^json:/);
});

const origin = "https://collato.test";
const body = { text: "Bench press 10 kg.", eventDate: "2026-12-19", sourceId: "chatgpt:c1:m1" };
const signedIn = { id: "owner", email: "alice@example.test" };

async function endpoint(savePersonalEntry, user = signedIn) {
  const { POST } = await loadModule("app/api/dashboard/import/route.js", {
    "@/auth": { auth: async () => ({ user }) },
    "@/lib/mcp/intake": { savePersonalEntry },
    "@/lib/history-import": history
  }, { process: { env: { AUTH_URL: origin } } });
  return (input, headers) => POST(new Request(origin + "/api/dashboard/import", {
    method: "POST", headers: { origin, "content-type": "application/json", ...headers },
    body: typeof input === "string" ? input : JSON.stringify(input)
  }));
}

test("import route binds the signed-in account and import mode, exposing only a receipt", async () => {
  const post = await endpoint(async input => {
    assert.deepEqual({ ...input }, { ...body, email: signedIn.email, source: "import" });
    return { status: "saved", revision: 1, updateId: "record", replayed: true, workspaceSlug: "personal_123", captureId: "private" };
  });
  const result = await post(body, { "x-collato-account": signedIn.id });
  assert.equal(result.status, 200);
  assert.match(result.headers.get("cache-control"), /no-store/);
  assert.deepEqual(await result.json(), { status: "saved", revision: 1, updateId: "record", replayed: true, workspaceSlug: "personal_123" });
});

test("account switches, malformed input, cross-origin and oversized requests cannot write", async () => {
  const post = await endpoint(() => assert.fail());
  assert.equal((await (await endpoint(() => assert.fail(), null))(body)).status, 401);
  assert.equal((await post(body, { origin: "https://other.test" })).status, 403);
  assert.equal((await post(body, { "x-collato-account": "somebody" })).status, 403);
  assert.equal((await post(body, { "content-type": "text/plain" })).status, 415);
  assert.equal((await post(body, { "content-length": "999999" })).status, 413);
  assert.equal((await post("x".repeat(32769))).status, 413);
  for (const input of [
    "not JSON", {}, { ...body, email: "other@example.test" }, { ...body, workspaceSlug: "other" }, { ...body, source: "whatsapp" },
    { ...body, text: [] }, { ...body, text: "x".repeat(4001) }, { ...body, sourceId: "wrong" }, { ...body, eventDate: "2026-02-30" }
  ]) assert.equal((await post(input)).status, 400);
});

test("rate limits are actionable and unexpected server failures stay private", async () => {
  const limited = await endpoint(() => { throw Object.assign(new Error("internal"), { status: 429, publicMessage: "Wait a minute." }); });
  assert.equal((await limited(body)).status, 429);
  const failed = await endpoint(() => { throw new Error("database details"); });
  const response = await failed(body);
  assert.equal(response.status, 503);
  assert.doesNotMatch(await response.text(), /database details/);
});
