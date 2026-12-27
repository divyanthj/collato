import { register, oauthRoute } from "@/lib/mcp/oauth";

export const dynamic = "force-dynamic";
export const POST = oauthRoute(register);
