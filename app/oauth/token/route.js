import { token, oauthRoute } from "@/lib/mcp/oauth";

export const dynamic = "force-dynamic";
export const POST = oauthRoute(token);
