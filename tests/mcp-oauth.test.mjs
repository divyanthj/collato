import { test } from "node:test";
import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import { ObjectId } from "mongodb";
import { loadModule, memoryDatabase } from "./helpers/automation-fixture.mjs";

const origin = "https://collato.example";
const resource = origin + "/api/mcp";
const callback = "https://chatgpt.com/connector_platform_oauth_redirect";
const claude = "https://claude.ai/api/mcp/auth_callback";
const verifier = "a".repeat(43);
const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
const user = { _id: new ObjectId(), email: "owner@example.test" };
const publicClient = { redirect_uris: [callback], token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"] };

async function fixture(metadata = publicClient, custom = "") {
  const env = { NODE_ENV: "production", AUTH_SECRET: crypto.randomUUID(), MCP_BASE_URL: origin, MCP_EXTRA_REDIRECT_URIS: custom };
  const redirectUri = metadata.redirect_uris[0];
  const { db, rowsFor } = memoryDatabase({ auth_users: [user] });
  const database = { collection: name => ({ ...db.collection(name), createIndex: async () => {} }) };
  // A session field changed on the client must never override the DB identity.
  let session = { user: { id: String(user._id), email: "other@example.test" } };
  const oauth = await loadModule("lib/mcp/oauth.js", {
    "node:crypto": crypto, mongodb: { ObjectId },
    "@/auth": { auth: async () => session }, "@/lib/mongodb": { getDatabase: async () => database },
    "@/lib/mcp/oauth-consent": await loadModule("lib/mcp/oauth-consent.js", { "node:crypto": crypto })
  }, { URLSearchParams, process: { env } });
  function call(handler, path, options) {
    return oauth.oauthRoute(oauth[handler])(new Request(origin + path, options));
  }
  function register(meta) {
    return call("register", "/oauth/register", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(meta) });
  }
  const registration = await register(metadata);
  assert.equal(registration.status, 201);
  const registered = await registration.json();
  const { client_id } = registered;
  const params = { response_type: "code", client_id, resource, redirect_uri: redirectUri, code_challenge_method: "S256", code_challenge: challenge, state: "s&x" };
  const authorize = extra => call("authorize", "/oauth/authorize?" + new URLSearchParams({ ...params, ...extra }));
  const post = (handler, data, from = origin) => call(handler, "/oauth/" + (handler === "consent" ? "authorize" : handler), {
    method: "POST", headers: { origin: from }, body: new URLSearchParams(data)
  });
  const exchange = (code, extra) => post("token", { client_id, code, resource, grant_type: "authorization_code", redirect_uri: redirectUri, code_verifier: verifier, ...extra });
  const refresh = (refresh_token, extra) => post("token", { client_id, refresh_token, grant_type: "refresh_token", resource, ...extra });
  const revoke = token => post("revoke", { client_id, token });
  const authenticate = value => oauth.authenticateMcp(new Request(resource, { headers: { Authorization: "Bearer " + value } }));
  async function approve(extra) {
    const response = await authorize(extra);
    assert.equal(response.status, 200);
    const csrf = (await response.text()).match(/name="csrf" value="([^"]+)"/)[1];
    const result = await post("consent", { csrf, decision: "allow" });
    assert.equal(result.status, 303);
    const url = new URL(result.headers.get("location"));
    assert.equal(url.origin + url.pathname, redirectUri);
    assert.equal(url.searchParams.get("iss"), origin);
    assert.equal(url.searchParams.get("state"), params.state);
    return url.searchParams.get("code");
  }
  return { env, call, register, authorize, post, exchange, refresh, revoke, authenticate, approve, client_id, rowsFor, registered,
    allowedOrigin: sender => oauth.allowedMcpOrigin(sender, origin),
    grants: rowsFor("mcp_oauth_grants"), setSession: value => { session = value; } };
}

test("OAuth discovery pins the configured issuer, ChatGPT callback, resource and S256", async () => {
  const f = await fixture();
  const metadata = await (await f.call("authorizationMetadata", "/.well-known/oauth-authorization-server")).json();
  assert.equal(metadata.issuer, origin);
  assert.equal(metadata.authorization_response_iss_parameter_supported, true);
  assert.deepEqual(metadata.code_challenge_methods_supported, ["S256"]);
  const protectedResource = await (await f.call("resourceMetadata", "/.well-known/oauth-protected-resource/api/mcp")).json();
  assert.equal(protectedResource.resource, resource);
  assert.deepEqual(protectedResource.authorization_servers, [origin]);
  assert.equal((await f.register({ ...publicClient, redirect_uris: [callback + "?next=evil"] })).status, 400);
  assert.equal((await f.register({ ...publicClient, client_name: "a".repeat(20000) })).status, 400);
  assert.equal((await f.authorize({ redirect_uri: "https://other.test" })).status, 400);
  assert.equal((await f.authorize({ client_id: "invalid" })).status, 400);
  for (const data of [{ resource: origin }, { code_challenge_method: "plain" }, { scope: "admin" }]) {
    const url = new URL((await f.authorize(data)).headers.get("location"));
    assert.equal(url.searchParams.get("iss"), origin);
    assert.ok(url.searchParams.get("error"));
  }
  assert.equal(f.grants.length, 0);
  delete f.env.MCP_BASE_URL;
  assert.equal((await f.call("resourceMetadata", "/")).status, 503);
});

test("sign-in returns to the validated request and consent is bound to the authenticated account and origin", async () => {
  const f = await fixture();
  f.setSession(null);
  const login = new URL((await f.authorize()).headers.get("location"));
  assert.equal(login.origin + login.pathname, origin + "/sign-in");
  assert.match(login.searchParams.get("callbackUrl"), /^\/oauth\/authorize\?/);
  f.setSession({ user: { id: String(user._id) } });
  const response = await f.authorize({ scope: "collato:read" });
  assert.equal(response.headers.get("x-frame-options"), "DENY");
  assert.equal(response.headers.get("referrer-policy"), "strict-origin");
  const html = await response.text();
  assert.match(html, /owner@example.test/);
  assert.doesNotMatch(html, /Save and correct/);
  const csrf = html.match(/name="csrf" value="([^"]+)"/)[1];
  const form = { csrf, decision: "allow" };
  assert.equal((await f.post("consent", form, "https://other.test")).status, 400);
  const stranger = { _id: new ObjectId(), email: "other@example.test" };
  f.rowsFor("auth_users").push(stranger);
  f.setSession({ user: { id: String(stranger._id) } });
  assert.equal((await f.post("consent", form)).status, 400);
  f.setSession({ user: { id: String(user._id) } });
  const denied = await f.post("consent", { ...form, decision: "deny" });
  assert.equal(new URL(denied.headers.get("location")).searchParams.get("error"), "access_denied");
  assert.equal((await f.post("consent", form)).status, 400);
});

test("PKCE exchange binds client, audience, scopes and redirect, and consumes the code once", async () => {
  const f = await fixture();
  const code = await f.approve({ scope: "collato:read" });
  const second = await (await f.register(publicClient)).json();
  assert.ok(!JSON.stringify(f.grants).includes(code));
  for (const data of [{ code_verifier: "x".repeat(43) }, { redirect_uri: callback + "/" },
    { client_id: second.client_id }, { scope: "collato:write" }, { resource: origin }]) {
    assert.equal((await f.exchange(code, data)).status, 400);
  }
  const responses = await Promise.all([f.exchange(code), f.exchange(code)]);
  assert.deepEqual(responses.map(r => r.status).sort(), [200, 400]);
  const result = await responses.find(r => r.ok).json();
  assert.ok(!JSON.stringify(f.grants).includes(result.access_token));
  assert.ok(!JSON.stringify(f.grants).includes(result.refresh_token));
  assert.equal(await f.authenticate(result.refresh_token), null);
  const actor = await f.authenticate(result.access_token);
  assert.equal(actor.email, user.email);
  assert.deepEqual([...actor.scopes], ["collato:read"]);
  f.env.MCP_BASE_URL = "https://staging.example";
  assert.equal(await f.authenticate(result.access_token), null);
  f.env.MCP_BASE_URL = origin;
  f.rowsFor("auth_users").length = 0;
  assert.equal(await f.authenticate(result.access_token), null);
});

test("refresh cannot expand scope and replay revokes the whole grant", async () => {
  const f = await fixture();
  const tokens = await (await f.exchange(await f.approve({ scope: "collato:read" }))).json();
  assert.equal((await f.refresh(tokens.refresh_token, { scope: "collato:write" })).status, 400);
  const next = await (await f.refresh(tokens.refresh_token)).json();
  assert.notEqual(next.refresh_token, tokens.refresh_token);
  assert.equal(await f.authenticate(tokens.access_token), null);
  assert.ok(await f.authenticate(next.access_token));
  assert.equal((await f.refresh(tokens.refresh_token)).status, 400);
  assert.equal(await f.authenticate(next.access_token), null);
  assert.equal((await f.refresh(next.refresh_token)).status, 400);
});

test("expiry is enforced independently of TTL deletion and revoking either token disconnects both", async () => {
  const f = await fixture();
  const expired = await f.approve();
  f.grants[0].expiresAt = new Date(0);
  assert.equal((await f.exchange(expired)).status, 400);
  for (const kind of ["refresh_token", "access_token"]) {
    const result = await (await f.exchange(await f.approve())).json();
    assert.ok(await f.authenticate(result.access_token));
    f.grants.at(-1).accessExpiresAt = new Date(0);
    assert.equal(await f.authenticate(result.access_token), null);
    const next = await (await f.refresh(result.refresh_token)).json();
    assert.equal((await f.revoke(next[kind])).status, 200);
    assert.equal(await f.authenticate(next.access_token), null);
    assert.equal((await f.refresh(next.refresh_token)).status, 400);
  }
});

test("an explicit reports authorization is separate from default scopes and refresh", async () => {
  const f = await fixture();
  const metadata = await (await f.call("authorizationMetadata", "/.well-known/oauth-authorization-server")).json();
  const resourceInfo = await (await f.call("resourceMetadata", "/.well-known/oauth-protected-resource/api/mcp")).json();
  assert.ok(metadata.scopes_supported.includes("collato:reports"));
  assert.deepEqual(resourceInfo.scopes_supported, ["collato:read", "collato:write"]);
  assert.equal(f.registered.scope, "collato:read collato:write");
  const tokens = await (await f.exchange(await f.approve())).json();
  assert.equal(tokens.scope, "collato:read collato:write");
  assert.equal((await f.refresh(tokens.refresh_token, { scope: "collato:reports" })).status, 400);
  const onlyReports = { scope: "collato:reports" };
  const page = await (await f.authorize(onlyReports)).text();
  assert.match(page, /Read team and organization reports/);
  assert.doesNotMatch(page, /Save and correct|Read updates/);
  const reports = await (await f.exchange(await f.approve(onlyReports))).json();
  assert.equal(reports.scope, "collato:reports");
  assert.equal((await f.refresh(reports.refresh_token, { scope: "collato:read" })).status, 400);
  const all = { scope: "collato:read collato:write collato:reports" };
  assert.equal((await (await f.exchange(await f.approve(all))).json()).scope, all.scope);
  assert.deepEqual([...(await f.authenticate(tokens.access_token)).scopes], ["collato:read", "collato:write"]);
  assert.doesNotMatch(await (await f.authorize()).text(), /organization reports/);
  const restricted = await fixture({ ...publicClient, scope: "collato:read" });
  const denied = await restricted.authorize(onlyReports);
  assert.equal(new URL(denied.headers.get("location")).searchParams.get("error"), "invalid_scope");
});

test("Claude is bound to its trusted callback and name throughout approval, errors, exchange and refresh", async () => {
  const f = await fixture({ ...publicClient, redirect_uris: [claude], client_name: "Untrusted <script>" });
  assert.equal(f.allowedOrigin("https://claude.ai"), true);
  assert.equal(f.allowedOrigin("https://claude.ai.evil.test"), false);
  const consent = await f.authorize();
  assert.match(consent.headers.get("content-security-policy"), /form-action 'self' https:\/\/claude\.ai$/);
  const html = await consent.text();
  assert.match(html, /Connect Claude to Collato/);
  assert.doesNotMatch(html, /Untrusted|ChatGPT/);
  assert.equal((await f.authorize({ redirect_uri: callback })).status, 400);
  const errorUrl = new URL((await f.authorize({ resource: origin })).headers.get("location"));
  assert.equal(errorUrl.origin + errorUrl.pathname, claude);
  assert.equal(errorUrl.searchParams.get("error"), "invalid_target");
  const code = await f.approve();
  assert.equal((await f.exchange(code, { redirect_uri: callback })).status, 400);
  const tokens = await (await f.exchange(code)).json();
  const next = await (await f.refresh(tokens.refresh_token)).json();
  assert.equal((await f.authenticate(next.access_token)).assistant, "Claude");
});

test("custom assistant callbacks use exact HTTPS matches and are checked again on consent and token use", async () => {
  const uri = "https://example.test/oauth/callback";
  const invalid = ["http://example.test/cb", "https://*.test/cb", "https://user@example.test/cb", uri + "?next=foo", uri + "#foo", "broken"];
  const f = await fixture({ ...publicClient, redirect_uris: [uri] }, [uri, ...invalid].join(", "));
  for (const redirect of [...invalid, uri + "/", uri + ".test", "https://example.test/another"]) {
    assert.equal((await f.register({ ...publicClient, redirect_uris: [redirect] })).status, 400);
  }
  assert.equal((await f.register({ ...publicClient, redirect_uris: [callback, uri] })).status, 400);
  assert.equal(f.allowedOrigin("https://example.test"), true);
  const tokens = await (await f.exchange(await f.approve())).json();
  assert.equal((await f.authenticate(tokens.access_token)).assistant, "example.test");
  const html = await (await f.authorize()).text();
  const csrf = html.match(/name="csrf" value="([^"]+)"/)[1];
  f.env.MCP_EXTRA_REDIRECT_URIS = "";
  assert.equal(f.allowedOrigin("https://example.test"), false);
  assert.equal((await f.post("consent", { csrf, decision: "allow" })).status, 400);
  assert.equal((await f.authorize()).status, 400);
  assert.equal(await f.authenticate(tokens.access_token), null);
  assert.equal((await f.refresh(tokens.refresh_token)).status, 400);
});

test("existing ChatGPT registrations retain their original scope and callback restrictions", async () => {
  const f = await fixture();
  const id = crypto.randomBytes(32).toString("base64url") + ".111";
  const signed = crypto.createHmac("sha256", f.env.AUTH_SECRET)
    .update(JSON.stringify(["mcp-client-v1", origin, callback, id])).digest("base64url");
  const legacy = { client_id: id + "." + signed };
  const denied = await f.authorize({ ...legacy, scope: "collato:reports" });
  assert.equal(new URL(denied.headers.get("location")).searchParams.get("error"), "invalid_scope");
  assert.equal((await f.authorize({ ...legacy, redirect_uri: claude })).status, 400);
  const tokens = await (await f.exchange(await f.approve(legacy), legacy)).json();
  assert.equal(tokens.scope, "collato:read collato:write");
  assert.equal((await f.authenticate(tokens.access_token)).assistant, "ChatGPT");
  assert.equal((await f.refresh(tokens.refresh_token, legacy)).status, 200);
});

for (const [name, redirect] of [["ChatGPT", callback], ["Claude", claude]]) test(`the MCP SDK can discover, dynamically register, exchange and refresh the ${name} public client`, async () => {
  const sdk = await import("@modelcontextprotocol/sdk/client/auth.js");
  const clientMetadata = { ...publicClient, redirect_uris: [redirect] };
  const f = await fixture(clientMetadata);
  const fetchFn = (url, options) => {
    const { pathname, origin: target } = new URL(url);
    assert.equal(target, origin);
    const handler = {
      "/.well-known/oauth-protected-resource/api/mcp": "resourceMetadata",
      "/.well-known/oauth-authorization-server": "authorizationMetadata",
      "/oauth/register": "register",
      "/oauth/token": "token"
    }[pathname];
    assert.ok(handler, pathname);
    return f.call(handler, pathname, options);
  };
  const info = await sdk.discoverOAuthServerInfo(resource, { fetchFn });
  assert.equal(info.resourceMetadata.resource, resource);
  const metadata = info.authorizationServerMetadata;
  const clientInformation = await sdk.registerClient(origin, { metadata, clientMetadata, fetchFn });
  const common = { metadata, clientInformation, resource, fetchFn };
  const { authorizationUrl, codeVerifier } = await sdk.startAuthorization(origin, {
    ...common, redirectUrl: redirect, scope: info.resourceMetadata.scopes_supported.join(" "), state: "s&x"
  });
  const authorizationCode = await f.approve(Object.fromEntries(authorizationUrl.searchParams));
  const result = await sdk.exchangeAuthorization(origin, { ...common, authorizationCode, codeVerifier, redirectUri: redirect });
  const refreshed = await sdk.refreshAuthorization(origin, { ...common, refreshToken: result.refresh_token });
  const actor = await f.authenticate(refreshed.access_token);
  assert.equal(actor.email, user.email);
  assert.equal(actor.assistant, name);
  assert.deepEqual([...actor.scopes], ["collato:read", "collato:write"]);
});
