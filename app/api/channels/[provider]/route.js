import { getDatabase } from "@/lib/mongodb";
import { providerInfo, verifyChallenge, verifyDelivery, parseMessages } from "@/lib/channels/providers";
import { receiveMessage } from "@/lib/channels/links";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;
const maxBody = 256 * 1024;
const respond = (status, text = null) => new Response(text, { status, headers: { "Cache-Control": "no-store", "Content-Type": "text/plain" } });

export function GET(request, { params }) {
  if (params.provider !== "whatsapp") return respond(404);
  const challenge = verifyChallenge(request);
  return challenge ? respond(200, challenge) : respond(403);
}

export async function POST(request, { params: { provider } }) {
  if (!providerInfo(provider)) return respond(404);
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") return respond(415);
  if (!request.body || Number(request.headers.get("content-length")) > maxBody) return respond(413);
  let messages;
  try {
    const chunks = [];
    let length = 0;
    for await (const chunk of request.body) {
      length += chunk.byteLength;
      if (length > maxBody) return respond(413);
      chunks.push(chunk);
    }
    const raw = Buffer.concat(chunks);
    if (!verifyDelivery(provider, request.headers, raw)) return respond(401);
    messages = parseMessages(provider, JSON.parse(raw.toString("utf8")));
  } catch { return respond(400); }
  if (!messages.length) return respond(200);
  try {
    const db = await getDatabase();
    for (const message of messages) await receiveMessage(db, provider, message);
    return respond(200);
  } catch {
    // Let the provider retry transient failures. Do not report private data.
    return respond(503);
  }
}
