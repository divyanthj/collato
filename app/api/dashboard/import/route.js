import { auth } from "@/auth";
import { savePersonalEntry } from "@/lib/mcp/intake";
import { importIssue } from "@/lib/history-import";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BYTES = 32 * 1024;
const reply = (data, status) => Response.json(data, { status, headers: { "Cache-Control": "private, no-store" } });
const invalid = () => reply({ error: "Send one dated text update and its import identifier." }, 400);

export async function POST(request) {
  const origin = new URL(process.env.AUTH_URL || process.env.NEXTAUTH_URL || request.url).origin;
  if (request.headers.get("origin") !== origin) return reply({ error: "Open the import page on Collato." }, 403);
  const { user } = await auth() || {};
  if (!user?.email) return reply({ error: "Sign in again before importing." }, 401);
  const account = request.headers.get("x-collato-account");
  if (account && account !== user.id) return reply({ error: "Account changed. Reload and select your updates again." }, 403);
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return reply({ error: "Expected JSON." }, 415);
  }
  if (!request.body) return invalid();
  if (Number(request.headers.get("content-length")) > MAX_BYTES) return reply({ error: "Update too large." }, 413);
  let input;
  try {
    const chunks = [];
    let size = 0;
    for await (const chunk of request.body) {
      size += chunk.byteLength;
      if (size > MAX_BYTES) return reply({ error: "Update too large." }, 413);
      chunks.push(chunk);
    }
    input = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return invalid();
  }
  if (!input || typeof input.text !== "string" || typeof input.sourceId !== "string" ||
      Object.keys(input).some(key => !["text", "eventDate", "sourceId"].includes(key)) ||
      input.sourceId.length > 300 || !/^(?:chatgpt|json|text):[A-Za-z0-9._:-]+$/.test(input.sourceId) || importIssue(input)) return invalid();
  try {
    const { status, updateId, revision, replayed, workspaceSlug } = await savePersonalEntry({
      email: user.email, source: "import", sourceId: input.sourceId, text: input.text.trim(), eventDate: input.eventDate
    });
    return reply({ status, updateId, revision, replayed, workspaceSlug }, 200);
  } catch (error) {
    if ([400, 403, 404, 409, 429].includes(error.status) && error.publicMessage) {
      return reply({ error: error.publicMessage }, error.status);
    }
    return reply({ error: "Couldn’t confirm this update. Retry with the same selection." }, 503);
  }
}
