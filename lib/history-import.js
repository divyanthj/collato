// Runs entirely in the browser. Never send the file or an unselected record
// to the server. Keep conversation titles for local search and review only.
export const MAX_FILE_BYTES = 64 * 1024 * 1024;
export const MAX_IMPORT_TEXT = 4000;
export const MAX_SELECTION = 25;

const validDay = day => typeof day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(day) &&
  !day.startsWith("0000") && Number.isFinite(Date.parse(day)) && new Date(day).toISOString().slice(0, 10) === day;

function localDay(seconds) {
  if (!Number.isFinite(seconds)) return "";
  const date = new Date(seconds * 1000);
  if (!Number.isFinite(+date)) return "";
  return [String(date.getFullYear()).padStart(4, "0"), String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0")].join("-");
}

// An edited chat can contain several alternate branches. Follow the chosen
// branch only, and avoid looping on a malformed export.
function* chatMessages(chat) {
  const map = chat.mapping;
  if (!map || typeof map !== "object" || Array.isArray(map)) return;
  if (!chat.current_node) {
    yield* Object.values(map);
    return;
  }
  const seen = new Set();
  let id = chat.current_node;
  while (typeof id === "string" && Object.hasOwn(map, id) && !seen.has(id)) {
    seen.add(id);
    yield map[id];
    id = map[id]?.parent;
  }
}

export function parseHistory(raw, format = "auto") {
  const input = raw.trim();
  if (!input || input.includes("\0")) throw new Error("Open a non-empty UTF-8 text or JSON file.");
  const rows = [];
  const seen = new Set();
  let duplicates = 0;
  let skipped = 0;
  function add(source, value, day, identity, title) {
    if (typeof value !== "string" || !value.trim()) { skipped++; return; }
    const text = value.trim();
    const eventDate = validDay(day) ? day : "";
    const key = JSON.stringify([source, identity || [eventDate, text]]);
    if (seen.has(key)) { duplicates++; return; }
    if (rows.length >= 100000) throw new Error("Open a smaller file with up to 100,000 updates.");
    seen.add(key);
    rows.push({ identity, source, text, eventDate, title, index: rows.length });
  }

  if (format === "json" || (format === "auto" && (input.startsWith("[") || input.startsWith("{")))) {
    let data;
    try { data = JSON.parse(input); }
    catch { throw new Error("Invalid JSON. Open conversations.json or paste a list of dated updates."); }
    const records = Array.isArray(data) ? data : data?.conversations ?? data?.updates ?? [data];
    if (!Array.isArray(records)) throw new Error("Expected a list of conversations or dated updates.");
    for (const item of records) {
      if (item?.mapping) {
        const title = typeof item.title === "string" && item.title.trim() ? item.title.trim().slice(0, 160) : "ChatGPT conversation";
        for (const node of chatMessages(item)) {
          const message = node?.message;
          if (message?.author?.role !== "user" || message.metadata?.is_visually_hidden_from_conversation) continue;
          const content = message.content;
          if ((content?.content_type && !["text", "multimodal_text"].includes(content.content_type)) ||
              !Array.isArray(content?.parts)) { skipped++; continue; }
          const value = content.parts.filter(part => typeof part === "string").join("\n");
          const id = message.id || node.id;
          const chatId = item.conversation_id || item.id;
          const identity = typeof id === "string" && id ? [typeof chatId === "string" ? chatId : "", id] : null;
          add("chatgpt", value, localDay(message.create_time), identity, title);
        }
      } else if (item && typeof item === "object" && Object.keys(item).every(field => ["text", "date", "eventDate", "id"].includes(field))) {
        const identity = typeof item.id === "string" && item.id ? item.id : null;
        add("json", item.text, item.eventDate ?? item.date, identity, "JSON update");
      } else skipped++;
    }
  } else {
    for (const line of input.split(/\r\n?|\n/)) {
      if (!line.trim()) continue;
      const match = line.trim().match(/^(\d{4}-\d{2}-\d{2})[\t ,|]+(.*)$/);
      add("text", match ? match[2] : line, match?.[1], null, "Text update");
    }
  }
  if (!rows.length) throw new Error("No user messages or updates found. Choose conversations.json or a file with dated updates.");
  rows.sort((a, b) => b.eventDate.localeCompare(a.eventDate) || a.index - b.index);
  return { rows, duplicates, skipped };
}

export function importIssue(row) {
  if (!validDay(row.eventDate)) return "Choose a valid date.";
  if (!row.text.trim()) return "Add update text.";
  if (row.text.trim().length > MAX_IMPORT_TEXT) return "Shorten this update to 4,000 characters.";
  return "";
}

export async function prepareImport(row) {
  // A stable opaque key allows retries even after a network interruption.
  // Neither chat titles nor upstream message identifiers are transmitted.
  const key = JSON.stringify([row.source, row.identity || [row.eventDate, row.text.trim()]]);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  const id = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
  return { text: row.text.trim(), eventDate: row.eventDate, sourceId: row.source + ":" + id };
}
