import { createHmac } from "node:crypto";
import { ObjectId } from "mongodb";
import { providers, providerInfo, reply } from "@/lib/channels/providers";
import { savePersonalEntry } from "@/lib/mcp/intake";

const lifetime = 600000;
const hash = (...parts) => createHmac("sha256", process.env.AUTH_SECRET).update(JSON.stringify(["channel-v1", ...parts])).digest("hex");
const links = db => db.collection("personal_channels");
const owner = user => ({ userId: new ObjectId(user.id), email: user.email.trim().toLowerCase() });

let ready;
async function ensureIndexes(db) {
  ready ??= Promise.all([
    links(db).createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    links(db).createIndex({ provider: 1, userId: 1 }, { unique: true, partialFilterExpression: { active: true } }),
    links(db).createIndex({ codeHash: 1 }, { sparse: true })
  ]).catch(error => { ready = null; throw error; });
  await ready;
}

export async function connectionStatus(db, user) {
  const records = await links(db).find({ ...owner(user), active: true }, { projection: { provider: 1, linkedAt: 1, timeZone: 1 } }).toArray();
  return providers.map(provider => {
    const record = records.find(item => item.provider === provider);
    return { provider, href: providerInfo(provider)?.href || null, linkedAt: record?.linkedAt?.toISOString() || null, timeZone: record?.timeZone || null };
  });
}

// Keep a short marker so a redelivered CONNECT cannot restore a consumed
// code after unlinking. Clear the identity as part of the same write.
async function unlink(db, match) {
  await links(db).updateOne(match, {
    $set: { active: false, issuedAt: new Date(), expiresAt: new Date(Date.now() + lifetime) },
    $unset: { userId: "", email: "", timeZone: "", linkedAt: "", codeHash: "" }
  });
}

export async function changeConnection(db, user, { provider, action, code, timeZone }) {
  if (!providers.includes(provider) || !ObjectId.isValid(user?.id) || !user?.email) return false;
  const identity = owner(user);
  if (action === "disconnect") {
    await unlink(db, { ...identity, provider, active: true });
    return true;
  }
  if (action !== "connect" || !providerInfo(provider) || typeof code !== "string" || !/^[a-f0-9]{24}$/i.test(code) ||
    typeof timeZone !== "string" || !timeZone || timeZone.length > 100) return false;
  try { new Intl.DateTimeFormat("en", { timeZone }); } catch { return false; }
  if (!await db.collection("auth_users").findOne({ _id: identity.userId, email: identity.email }, { projection: { _id: 1 } })) return false;
  await ensureIndexes(db);
  const now = new Date();
  try {
    const result = await links(db).updateOne({
      provider, active: false, codeHash: hash("code", provider, code.toLowerCase()), expiresAt: { $gt: now }
    }, {
      $set: { ...identity, timeZone, active: true, linkedAt: now },
      $unset: { expiresAt: "", codeHash: "", issuedAt: "" }
    });
    return Boolean(result.matchedCount);
  } catch (error) {
    if (error.code === 11000) return false;
    throw error;
  }
}

function dayOf(timestamp, timeZone) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(timestamp);
  return ["year", "month", "day"].map(type => parts.find(part => part.type === type).value).join("-");
}

async function issueCode(db, provider, id, { sender, timestamp, id: messageId }) {
  if (timestamp + lifetime <= Date.now()) return;
  // A future issue time could outlive a subsequent unlink marker. Let the
  // provider retry once the server clock catches up.
  if (timestamp > Date.now()) throw new Error("Pairing request is ahead of server time.");
  // Scope the code to this sender and provider message. A provider retry
  // can redeliver the same code without extending or replacing a newer one.
  const code = hash("pair", id, timestamp, messageId).slice(0, 24);
  const codeHash = hash("code", provider, code);
  const issuedAt = new Date(timestamp);
  await ensureIndexes(db);
  try {
    await links(db).updateOne({ _id: id, active: { $ne: true }, $or: [
      { issuedAt: { $lt: issuedAt } }, { codeHash }
    ] }, { $set: { provider, active: false, codeHash, issuedAt, expiresAt: new Date(timestamp + lifetime) } }, { upsert: true });
  } catch (error) {
    if (error.code === 11000) return;
    throw error;
  }
  await reply(provider, sender, "To link this chat, enter the code below in Collato → Connections within 10 minutes. Never share it. Once linked, direct text messages here are saved on your personal board. Send STOP to unlink.\n\n" + code);
}

export async function receiveMessage(db, provider, item) {
  const { timestamp, sender, text } = item;
  const id = hash("sender", provider, sender);
  const linked = await links(db).findOne({ _id: id, provider, active: true });
  if (/^\/?(?:connect|start(?: connect)?)$/i.test(text)) {
    if (!linked) return issueCode(db, provider, id, item);
    return reply(provider, sender, "This chat is already connected to Collato. Send STOP to unlink it.");
  }
  if (/^\/?(?:stop|disconnect)$/i.test(text)) {
    await unlink(db, { _id: id, provider, $or: [
      { active: true, linkedAt: { $lt: new Date(timestamp + 1000) } },
      { active: false, issuedAt: { $lte: new Date(timestamp) } }
    ] });
    return;
  }
  // Ignore messages from before pairing, late provider retries after relinking,
  // and bot commands. A sender ID is never itself a Collato identity.
  if (!linked || timestamp < Math.floor(+linked.linkedAt / 1000) * 1000 || text.startsWith("/")) return;
  const account = await db.collection("auth_users").findOne({ _id: linked.userId, email: linked.email }, { projection: { _id: 1 } });
  if (!account) return;
  if (text.length > 4000) return reply(provider, sender, "Update too long. Send up to 4,000 characters at a time.");
  try {
    await savePersonalEntry({ email: linked.email, source: provider, sourceId: id + ":" + item.id,
      eventDate: dayOf(timestamp, linked.timeZone), text });
  } catch (error) {
    // An excluded, corrected or already-saved source must never be recreated.
    if (![404, 409].includes(error.status)) throw error;
  }
}
