import { createHash } from "node:crypto";
import { getDatabase } from "@/lib/mongodb";
import { getPersonalWorkspace } from "@/lib/mcp/personal";
import { recordUpdate } from "@/lib/mcp/capture";

export const entryKey = parts => createHash("sha256").update(JSON.stringify(parts)).digest("hex");
const sources = new Map([["import", "History import"], ["whatsapp", "WhatsApp"], ["telegram", "Telegram"]]);

// All personal write paths share one counter, even across instances.
export async function checkWriteLimit(db, email) {
  const minute = Math.floor(Date.now() / 60000);
  const counter = await db.collection("mcp_write_limits").findOneAndUpdate(
    { _id: entryKey([email]) },
    [{ $set: { minute, count: { $cond: [{ $eq: ["$minute", minute] }, { $add: ["$count", 1] }, 1] } } }],
    { upsert: true, returnDocument: "after" }
  );
  if (counter.count > 30) throw Object.assign(new Error("Write limit reached."), {
    status: 429, publicMessage: "Too many updates. Wait a minute and retry with the same inputs."
  });
}

// Callers have authenticated the account and derived the channel themselves.
// Hash external IDs so no original message identifiers enter an update.
export async function savePersonalEntry({ email, text, eventDate, source, sourceId }) {
  const actor = typeof email === "string" && email.trim().toLowerCase();
  if (!actor || !sources.has(source) || typeof sourceId !== "string" || !sourceId.trim() || sourceId.length > 300 ||
    typeof text !== "string" || !text.trim() || text.length > 4000 || typeof eventDate !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(eventDate) || eventDate.startsWith("0000") || !Number.isFinite(Date.parse(eventDate)) ||
    new Date(eventDate).toISOString().slice(0, 10) !== eventDate) {
    throw Object.assign(new Error("Invalid entry."), { status: 400, publicMessage: "Check the date and update text." });
  }
  await checkWriteLimit(await getDatabase(), actor);
  const workspace = await getPersonalWorkspace(actor);
  const result = await recordUpdate({
    email: actor, workspace, text: text.trim(), eventDate,
    requestId: entryKey(["external", source, sourceId]), source: sources.get(source), historical: source === "import"
  });
  return { ...result, workspaceSlug: workspace.slug };
}
