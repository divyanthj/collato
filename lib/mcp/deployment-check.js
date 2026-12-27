// Anonymous smoke check. No registration, sign-in, tool execution or redirects.
const resourcePath = "/.well-known/oauth-protected-resource/api/mcp";
const issuerPath = "/.well-known/oauth-authorization-server";
const mcpPath = "/api/mcp";
const loginWall = "Vercel Authentication blocked the request. Use a deployment that allows anonymous OAuth discovery and MCP challenges.";
const contains = (list, ...items) => Array.isArray(list) && items.every(item => list.includes(item));

function originFor(value) {
  let url;
  try { url = new URL(value); } catch { /* Handled with other invalid origins below. */ }
  const local = url && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (!url || !(url.protocol === "https:" || (local && url.protocol === "http:")) ||
      ![url.origin, url.origin + "/"].includes(value)) {
    throw new Error("Pass an HTTPS origin without credentials, path or query, or set MCP_BASE_URL. HTTP is allowed only on loopback.");
  }
  return { origin: url.origin, local };
}

function validateMetadata(path, data, origin) {
  const expected = path === resourcePath ? { resource: origin + mcpPath } : {
    issuer: origin, registration_endpoint: origin + "/oauth/register", authorization_endpoint: origin + "/oauth/authorize",
    token_endpoint: origin + "/oauth/token", revocation_endpoint: origin + "/oauth/revoke"
  };
  for (const [key, value] of Object.entries(expected)) {
    if (data?.[key] !== value) return `Expected ${key} to be ${value}. Check MCP_BASE_URL and redeploy.`;
  }
  if (!contains(data.scopes_supported, "collato:read", "collato:write")) return "Missing personal read or write scope.";
  if (path === resourcePath) {
    if (data.authorization_servers?.length !== 1 || data.authorization_servers[0] !== origin) return "Expected this deployment as the sole authorization server. Check MCP_BASE_URL.";
    if (!contains(data.bearer_methods_supported, "header")) return "Missing bearer token header support.";
  } else {
    if (!contains(data.code_challenge_methods_supported, "S256")) return "Missing PKCE S256 support.";
    if (!contains(data.token_endpoint_auth_methods_supported, "none") || !contains(data.response_types_supported, "code") ||
        !contains(data.grant_types_supported, "authorization_code", "refresh_token")) return "Missing public client authorization code or refresh token support.";
  }
  return null;
}

async function probe(request, origin, path) {
  const challenge = path === mcpPath;
  const options = challenge ? {
    method: "POST", headers: { Accept: "application/json, text/event-stream", "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" })
  } : { method: "GET", headers: { Accept: "application/json" } };
  let response;
  try {
    response = await request(origin + path, {
      ...options, signal: AbortSignal.timeout(12000), redirect: "manual", credentials: "omit", cache: "no-store", referrerPolicy: "origin"
    });
    // Browsers hide the destination and status for a manual redirect.
    if (response.type === "opaqueredirect") return "The deployment redirected this request. Check for a hosting login such as Vercel Authentication.";
    const { headers, status } = response;
    // Provider redirects and response bodies may contain secrets. Never echo them.
    if (/^https:\/\/vercel\.com\/(?:sso-api|login)\b/i.test(headers.get("location"))) return loginWall;
    if (status >= 300 && status < 400) return `HTTP ${status} redirect. Use the direct public origin and check hosting access.`;
    if (status === 503) return "HTTP 503. Check MCP_BASE_URL and deployment configuration.";
    const json = /^application\/json(?:\s*;|$)/i.test(headers.get("content-type"));
    if (challenge && status === 401) {
      const header = headers.get("www-authenticate") || "";
      const metadata = /^Bearer\s+(.+)$/i.exec(header)?.[1].match(/(?:^|,\s*)resource_metadata="([^"]+)"/i)?.[1];
      if (metadata === origin + resourcePath) return null;
    }
    if (status === 401 || status === 403) {
      const body = await response.text();
      if (/vercel_auth_callback|Vercel Authentication/i.test(body)) return loginWall;
      return challenge ? `Expected HTTP 401 with a Bearer resource_metadata challenge for ${origin + resourcePath}.`
        : `HTTP ${status}. OAuth discovery must be accessible without signing in.`;
    }
    if (challenge) return `Expected an anonymous HTTP 401 Bearer challenge. Received HTTP ${status}.`;
    if (status !== 200 || !json) return `Expected public JSON metadata. Received HTTP ${status}. Check the route and hosting access.`;
    return validateMetadata(path, await response.json(), origin);
  } catch (error) {
    if (error instanceof SyntaxError) return "Invalid JSON metadata.";
    return error.name === "TimeoutError" ? "Timed out after 12 seconds." : "Connection failed. Check the hostname, TLS and network access.";
  } finally {
    if (response?.body && !response.bodyUsed) await response.body.cancel().catch(() => {});
  }
}

export async function checkDeployment(value, request = fetch) {
  const { origin, local } = originFor(value);
  const checks = await Promise.all([resourcePath, issuerPath, mcpPath].map(async path =>
    ({ path, error: await probe(request, origin, path) })));
  return { origin, local, endpoint: origin + mcpPath, checks, ok: checks.every(check => !check.error) };
}
