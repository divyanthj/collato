import { authenticateMcp, mcpOrigin } from "@/lib/mcp/oauth";
import { handleMcpRequest, challenge } from "@/lib/mcp/server";
import { executeTool } from "@/lib/mcp/tools";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const headers = { "Cache-Control": "private, no-store", "Vary": "Authorization, Origin" };

// Browser sessions authenticate the consent page only. Every MCP request
// must carry its own resource-bound bearer token, including discovery calls.
export async function POST(request) {
  try {
    const origin = mcpOrigin(request);
    const sender = request.headers.get("origin");
    if (sender !== null && sender !== origin && sender !== "https://chatgpt.com") {
      return new Response(null, { status: 403, headers });
    }
    const identity = await authenticateMcp(request);
    if (!identity) {
      const error = request.headers.has("authorization") ? "invalid_token" : "";
      return Response.json({ error: error || "unauthorized" }, {
        status: 401, headers: { ...headers, "WWW-Authenticate": challenge(origin, error) }
      });
    }
    const response = await handleMcpRequest(request, { identity, origin, executeTool });
    for (const [key, value] of Object.entries(headers)) response.headers.set(key, value);
    return response;
  } catch {
    return Response.json({ error: "temporarily_unavailable" }, { status: 503, headers });
  }
}

// No server-initiated stream or resumable session. MCP clients POST each RPC.
export function GET() {
  return new Response(null, { status: 405, headers: { ...headers, Allow: "POST" } });
}
