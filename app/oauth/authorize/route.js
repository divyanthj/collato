import { authorize, consent, oauthRoute } from "@/lib/mcp/oauth";

export const dynamic = "force-dynamic";
export const GET = oauthRoute(authorize);
export const POST = oauthRoute(consent);
