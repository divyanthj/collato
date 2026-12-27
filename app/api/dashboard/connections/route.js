import { auth } from "@/auth";
import { getDatabase } from "@/lib/mongodb";
import { changeConnection } from "@/lib/channels/links";
import { disconnectAssistant } from "@/lib/mcp/connections";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const reply = (status, error) => Response.json(error ? { error } : { ok: true }, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(request) {
  const origin = new URL(process.env.AUTH_URL || process.env.NEXTAUTH_URL || request.url).origin;
  if (request.headers.get("origin") !== origin) return reply(403, "Open Connections in Collato.");
  const user = (await auth())?.user;
  if (!user?.id || !user.email) return reply(401, "Sign in again.");
  if (request.headers.get("x-collato-account") !== user.id) return reply(403, "Account changed. Reload Connections.");
  if (!request.body || request.headers.get("content-type")?.split(";")[0] !== "application/json") return reply(400, "Check the request.");
  let input;
  try {
    let size = 0;
    const chunks = [];
    for await (const chunk of request.body) {
      size += chunk.byteLength;
      if (size > 2048) return reply(413, "Request too large.");
      chunks.push(chunk);
    }
    input = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch { return reply(400, "Check the request."); }
  if (!["connect", "disconnect"].includes(input?.action)) return reply(400, "Choose a connection.");
  try {
    const db = await getDatabase();
    const changed = input.provider === "assistant"
      ? input.action === "disconnect" && await disconnectAssistant(db, user, input.id)
      : await changeConnection(db, user, input);
    if (changed) return reply(200);
    return reply(400, input.action === "connect" ? "Check the code and channel. For a new code, send CONNECT again." : "Reload to see your current connections.");
  } catch { return reply(503, "Couldn’t confirm the change. Reload and try again."); }
}
