import { createHmac, timingSafeEqual } from "node:crypto";

const same = (actual, expected) => {
  if (!actual || !expected) return false;
  const a = Buffer.from(actual), b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
};

export const providers = ["whatsapp", "telegram"];

// Only expose the public chat destination to the browser.
export function providerInfo(provider) {
  const env = process.env;
  if (!env.AUTH_SECRET || env.AUTH_SECRET === "collato-dev-secret-change-me") return null;
  if (provider === "whatsapp" && env.WHATSAPP_APP_SECRET && env.WHATSAPP_VERIFY_TOKEN && env.WHATSAPP_ACCESS_TOKEN &&
      /^v\d+\.\d+$/.test(env.WHATSAPP_GRAPH_VERSION) && /^\d+$/.test(env.WHATSAPP_PHONE_NUMBER_ID) &&
      /^\d{7,15}$/.test(env.WHATSAPP_NUMBER)) {
    return { name: "WhatsApp", href: "https://wa.me/" + env.WHATSAPP_NUMBER + "?text=CONNECT" };
  }
  if (provider === "telegram" && /^[\w-]{24,256}$/.test(env.TELEGRAM_WEBHOOK_SECRET) &&
      /^\d+:[\w-]+$/.test(env.TELEGRAM_BOT_TOKEN) && /^\w{5,32}$/.test(env.TELEGRAM_BOT_USERNAME || "")) {
    return { name: "Telegram", href: "https://t.me/" + env.TELEGRAM_BOT_USERNAME + "?start=connect" };
  }
  return null;
}

export function verifyChallenge(request) {
  const query = new URL(request.url).searchParams;
  const challenge = query.get("hub.challenge");
  if (!providerInfo("whatsapp") || query.get("hub.mode") !== "subscribe" ||
    !same(query.get("hub.verify_token"), process.env.WHATSAPP_VERIFY_TOKEN) || !/^\d{1,100}$/.test(challenge)) return null;
  return challenge;
}

export function verifyDelivery(provider, headers, bytes) {
  if (!providerInfo(provider)) return false;
  if (provider === "telegram") return same(headers.get("x-telegram-bot-api-secret-token"), process.env.TELEGRAM_WEBHOOK_SECRET);
  const signature = createHmac("sha256", process.env.WHATSAPP_APP_SECRET).update(bytes).digest("hex");
  return same(headers.get("x-hub-signature-256"), "sha256=" + signature);
}

const list = input => Array.isArray(input) ? input : [];
function message(sender, id, seconds, text) {
  if (!Number.isSafeInteger(seconds) || seconds < 1 || seconds * 1000 > Date.now() + 60000 ||
      typeof id !== "string" || !id || id.length > 200 || typeof text !== "string" || !text.trim()) return [];
  return [{ sender, id, timestamp: seconds * 1000, text: text.trim() }];
}

export function parseMessages(provider, payload) {
  if (provider === "telegram") {
    const item = payload?.message;
    if (item?.chat?.type !== "private" || !Number.isSafeInteger(item.chat.id) || item.chat.id <= 0 ||
      item.from?.id !== item.chat.id || item.from.is_bot !== false || item.sender_chat ||
      !Number.isSafeInteger(item.message_id) || item.message_id <= 0) return [];
    return message(String(item.chat.id), String(item.message_id), item.date, item.text);
  }
  if (provider !== "whatsapp" || payload?.object !== "whatsapp_business_account") return [];
  const messages = [];
  for (const entry of list(payload.entry)) for (const change of list(entry?.changes)) {
    const data = change?.value;
    if (change?.field !== "messages" || data?.messaging_product !== "whatsapp" ||
        data.metadata?.phone_number_id !== process.env.WHATSAPP_PHONE_NUMBER_ID) continue;
    for (const item of list(data.messages)) {
      if (item?.type !== "text" || item.group_id || data.group_id || item.context?.group_id ||
          typeof item.from !== "string" || !/^\d{6,20}$/.test(item.from)) continue;
      messages.push(...message(item.from, item.id, Number(item.timestamp), item.text?.body));
    }
  }
  return messages;
}

// Replies are only in response to a command from the same direct chat.
// Never include stored evidence, account details or a user-provided URL.
export async function reply(provider, sender, text) {
  const env = process.env;
  const telegram = provider === "telegram";
  const url = telegram ? "https://api.telegram.org/bot" + env.TELEGRAM_BOT_TOKEN + "/sendMessage"
    : "https://graph.facebook.com/" + env.WHATSAPP_GRAPH_VERSION + "/" + env.WHATSAPP_PHONE_NUMBER_ID + "/messages";
  const response = await fetch(url, {
    method: "POST", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(8000),
    headers: { "Content-Type": "application/json", ...(!telegram && { Authorization: "Bearer " + env.WHATSAPP_ACCESS_TOKEN }) },
    body: JSON.stringify(telegram ? { chat_id: sender, text }
      : { messaging_product: "whatsapp", recipient_type: "individual", to: sender, type: "text", text: { body: text } })
  });
  if (!response.ok) throw new Error("Could not deliver the connection message.");
}
