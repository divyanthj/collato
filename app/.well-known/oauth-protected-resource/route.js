import { resourceMetadata, oauthRoute } from "@/lib/mcp/oauth";

export const dynamic = "force-dynamic";
export const GET = oauthRoute(resourceMetadata);
