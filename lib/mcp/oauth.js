import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { ObjectId } from "mongodb";
import { auth } from "@/auth";
import { getDatabase } from "@/lib/mongodb";
import { consentPage } from "@/lib/mcp/oauth-consent";

const CHATGPT = "https://chatgpt.com/connector_platform_oauth_redirect";
const CLAUDE = "https://claude.ai/api/mcp/auth_callback";
const PERSONAL = ["collato:read", "collato:write"];
const SCOPES = [...PERSONAL, "collato:reports"];
const GRANTS = ["authorization_code", "refresh_token"];
const ACCESS_SECONDS = 3600;
const GRANT_SECONDS = 30 * 86400;
const NO_STORE = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" };
const random = () => randomBytes(32).toString("base64url");
const digest = value => createHash("sha256").update(value).digest("base64url");
const expires = seconds => new Date(Date.now() + seconds * 1000);
const isLocal = url => ["127.0.0.1", "[::1]", "localhost"].includes(url.hostname);

// Compare the entire registered URI, including the path. Ignore malformed
// configuration entries rather than broadening them to domains or prefixes.
function callbacks() {
  const allowed = new Set([CHATGPT, CLAUDE]);
  for (const item of (process.env.MCP_EXTRA_REDIRECT_URIS || "").split(",")) {
    const uri = item.trim();
    if (!uri || uri.length > 2048 || /[*?#]/.test(uri) || !URL.canParse(uri)) continue;
    const url = new URL(uri);
    if (url.href === uri && url.protocol === "https:" && /^[a-z0-9.-]+$/.test(url.hostname) &&
        !url.username && !url.password) allowed.add(uri);
  }
  return [...allowed];
}

export function allowedMcpOrigin(sender, origin) {
  return sender === origin || callbacks().some(uri => new URL(uri).origin === sender);
}

export function mcpOrigin(request) {
  const configured = process.env.MCP_BASE_URL;
  const url = new URL(configured || request.url);
  const local = process.env.NODE_ENV !== "production" && isLocal(url);
  if ((!configured && !local) || (url.protocol !== "https:" && !(local && url.protocol === "http:")) ||
      url.username || url.password || (configured && (url.pathname !== "/" || url.search || url.hash))) {
    throw new Error("Configure MCP_BASE_URL as the public HTTPS origin.");
  }
  return url.origin;
}

function audience(request) {
  const issuer = mcpOrigin(request);
  return { issuer, resource: issuer + "/api/mcp" };
}

function secret() {
  const value = process.env.AUTH_SECRET;
  if (!value || value === "collato-dev-secret-change-me") throw new Error("Configure AUTH_SECRET.");
  return value;
}

function json(data, status = 200) {
  return Response.json(data, { status, headers: NO_STORE });
}

class OAuthError extends Error {}
function requireValid(condition, error = "invalid_request") {
  if (!condition) throw new OAuthError(error);
}

export function oauthRoute(handler) {
  return async request => {
    try {
      return await handler(request);
    } catch (error) {
      if (error instanceof OAuthError) return json({ error: error.message }, 400);
      // Keep credentials, authorization parameters and database errors out of the response.
      return json({ error: "temporarily_unavailable" }, 503);
    }
  };
}

export function resourceMetadata(request) {
  const { issuer, resource } = audience(request);
  // Some clients request every scope in this document on first connect.
  // Report tools challenge separately for the additional permission.
  return json({ resource, authorization_servers: [issuer], scopes_supported: PERSONAL, bearer_methods_supported: ["header"] });
}

export function authorizationMetadata(request) {
  const issuer = mcpOrigin(request);
  return json({
    issuer, authorization_endpoint: issuer + "/oauth/authorize", registration_endpoint: issuer + "/oauth/register",
    token_endpoint: issuer + "/oauth/token", revocation_endpoint: issuer + "/oauth/revoke",
    authorization_response_iss_parameter_supported: true, token_endpoint_auth_methods_supported: ["none"],
    revocation_endpoint_auth_methods_supported: ["none"], response_types_supported: ["code"],
    code_challenge_methods_supported: ["S256"], grant_types_supported: GRANTS, scopes_supported: SCOPES
  });
}

function parameters(params) {
  const entries = [...params];
  requireValid(new Set(params.keys()).size === entries.length);
  return Object.fromEntries(entries);
}

async function body(request, isJson = false) {
  const type = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  requireValid(type === (isJson ? "application/json" : "application/x-www-form-urlencoded"));
  requireValid(request.body && Number(request.headers.get("content-length")) <= 16384);
  const chunks = [];
  let length = 0;
  for await (const chunk of request.body) {
    length += chunk.byteLength;
    requireValid(length <= 16384);
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  if (!isJson) return parameters(new URLSearchParams(text));
  try {
    const parsed = JSON.parse(text);
    requireValid(parsed && typeof parsed === "object" && !Array.isArray(parsed));
    return parsed;
  } catch {
    throw new OAuthError("invalid_client_metadata");
  }
}

function scopes(value, allowed = SCOPES) {
  if (value === undefined) return allowed;
  requireValid(typeof value === "string" && value.trim(), "invalid_scope");
  const requested = [...new Set(value.trim().split(/ +/))];
  requireValid(requested.every(scope => allowed.includes(scope)), "invalid_scope");
  return requested;
}

// Keep public registrations stateless. Each signed ID binds the issuer, scopes,
// refresh policy and digest of exactly one approved callback. Old IDs are
// permanently restricted to ChatGPT and the original personal permissions.
function signClient(issuer, id, legacy = false) {
  const data = legacy ? ["mcp-client-v1", issuer, CHATGPT, id] : ["mcp-client-v2", issuer, id];
  return createHmac("sha256", secret()).update(JSON.stringify(data)).digest("base64url");
}

function client(issuer, clientId) {
  const legacy = /^[\w-]{43}\.[01]{3}\.[\w-]{43}$/.test(clientId);
  requireValid(legacy || /^[\w-]{43}\.[01]{4}\.[\w-]{43}\.[\w-]{43}$/.test(clientId), "invalid_client");
  const end = clientId.lastIndexOf(".");
  const mac = signClient(issuer, clientId.slice(0, end), legacy);
  requireValid(timingSafeEqual(Buffer.from(clientId.slice(end + 1)), Buffer.from(mac)), "invalid_client");
  const [, flags, callbackHash] = clientId.split(".");
  const redirectUri = legacy ? CHATGPT : callbacks().find(uri => digest(uri) === callbackHash);
  requireValid(redirectUri, "invalid_client");
  const assistant = redirectUri === CHATGPT ? "ChatGPT" : redirectUri === CLAUDE ? "Claude" : new URL(redirectUri).host;
  const allowed = (legacy ? PERSONAL : SCOPES).filter((_, i) => flags[i] === "1");
  return { redirectUri, assistant, scopes: allowed, refresh: flags.at(-1) === "1" };
}

export async function register(request) {
  const meta = await body(request, true);
  const redirect = meta.redirect_uris;
  requireValid(Array.isArray(redirect) && redirect.length === 1 && callbacks().includes(redirect[0]), "invalid_redirect_uri");
  const grants = meta.grant_types ?? GRANTS;
  const types = meta.response_types ?? ["code"];
  requireValid(Array.isArray(grants) && grants.includes("authorization_code") && grants.every(g => GRANTS.includes(g)) &&
    Array.isArray(types) && types.length === 1 && types[0] === "code" &&
    (meta.token_endpoint_auth_method ?? "none") === "none", "invalid_client_metadata");
  const allowed = scopes(meta.scope);
  const flags = [...SCOPES.map(s => allowed.includes(s)), grants.includes("refresh_token")].map(Number).join("");
  const id = random() + "." + flags + "." + digest(redirect[0]);
  return json({
    client_id: id + "." + signClient(mcpOrigin(request), id),
    client_id_issued_at: Math.floor(Date.now() / 1000), redirect_uris: redirect, token_endpoint_auth_method: "none",
    grant_types: [...new Set(grants)], response_types: ["code"], scope: (meta.scope === undefined ? PERSONAL : allowed).join(" ")
  }, 201);
}

function redirect(url) {
  return new Response(null, { status: 303, headers: { ...NO_STORE, Location: url.toString() } });
}

function callback(issuer, redirectUri, state, result) {
  const url = new URL(redirectUri);
  url.search = new URLSearchParams({ ...result, iss: issuer, ...(state ? { state } : {}) });
  return redirect(url);
}

async function currentUser(db) {
  secret();
  const id = (await auth())?.user?.id;
  if (!ObjectId.isValid(id)) return null;
  const user = await db.collection("auth_users").findOne({ _id: new ObjectId(id) }, { projection: { email: 1 } });
  return user?.email ? { userId: user._id, email: user.email } : null;
}

const collection = db => db.collection("mcp_oauth_grants");
let ttlReady;
export async function authorize(request) {
  const target = audience(request);
  const url = new URL(request.url);
  requireValid(url.search.length <= 8192);
  const params = parameters(url.searchParams);
  const { client_id: clientId, state, code_challenge: challenge } = params;
  const registered = client(target.issuer, clientId);
  requireValid(params.redirect_uri === registered.redirectUri);
  let requested;
  try {
    requireValid(params.response_type === "code", "unsupported_response_type");
    requireValid(params.resource === target.resource, "invalid_target");
    requireValid(params.code_challenge_method === "S256" && /^[\w-]{43}$/.test(challenge));
    // An omitted scope never opts the user into team or organization access,
    // even if a previous authorization for this client included reports.
    requested = params.scope === undefined ? registered.scopes.filter(s => PERSONAL.includes(s)) : scopes(params.scope, registered.scopes);
    requireValid(requested.length, "invalid_scope");
  } catch (error) {
    if (error instanceof OAuthError) return callback(target.issuer, registered.redirectUri, state, { error: error.message });
    throw error;
  }

  const db = await getDatabase();
  const user = await currentUser(db);
  if (!user) {
    const login = new URL("/sign-in", target.issuer);
    login.searchParams.set("callbackUrl", "/oauth/authorize" + url.search);
    return redirect(login);
  }

  const grants = collection(db);
  ttlReady ??= grants.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }).catch(error => { ttlReady = null; throw error; });
  await ttlReady;
  const id = random();
  const csrf = id + "." + random();
  await grants.insertOne({
    _id: id, ...target, ...user, clientId, assistant: registered.assistant, state: state || "", challenge, scopes: requested,
    stage: "consent", csrfHash: digest(csrf), expiresAt: expires(600)
  });
  return consentPage(user.email, requested, csrf, registered, NO_STORE);
}

// Each authorization has one Mongo document. A random selector is public, the
// independent secret after the dot is never stored. State transitions are CAS.
function selector(value) {
  requireValid(/^[\w-]{43}\.[\w-]{43}$/.test(value), "invalid_grant");
  return value.split(".")[0];
}

export async function consent(request) {
  const target = audience(request);
  requireValid(request.headers.get("origin") === target.issuer);
  const { csrf, decision } = await body(request);
  requireValid(decision === "allow" || decision === "deny");
  const db = await getDatabase();
  const user = await currentUser(db);
  requireValid(user, "access_denied");
  const id = selector(csrf);
  const code = id + "." + random();
  const result = decision === "allow" ? { stage: "code", codeHash: digest(code), expiresAt: expires(120) } :
    { stage: "denied", expiresAt: expires(0) };
  const grant = await collection(db).findOneAndUpdate({
    _id: id, ...target, ...user, stage: "consent", csrfHash: digest(csrf), expiresAt: { $gt: new Date() }
  }, { $set: result, $unset: { csrfHash: "" } }, { returnDocument: "after" });
  requireValid(grant, "access_denied");
  const registered = client(target.issuer, grant.clientId);
  return callback(target.issuer, registered.redirectUri, grant.state, decision === "allow" ? { code } : { error: "access_denied" });
}

export async function token(request) {
  const target = audience(request);
  const params = await body(request);
  const clientId = params.client_id;
  const registered = client(target.issuer, clientId);
  requireValid(params.resource === target.resource, "invalid_target");
  const refresh = params.grant_type === "refresh_token";
  requireValid(refresh ? registered.refresh : params.grant_type === "authorization_code", "unsupported_grant_type");
  const value = refresh ? params.refresh_token : params.code;
  const id = selector(value);
  const query = { _id: id, ...target, clientId, expiresAt: { $gt: new Date() } };
  const grants = collection(await getDatabase());
  let match;
  if (refresh) {
    match = { ...query, stage: "active", refreshHash: digest(value) };
  } else {
    requireValid(params.redirect_uri === registered.redirectUri && /^[\w.~-]{43,128}$/.test(params.code_verifier), "invalid_grant");
    match = { ...query, stage: "code", codeHash: digest(value), challenge: digest(params.code_verifier) };
  }

  const grant = await grants.findOne(match);
  const accessScopes = grant && scopes(params.scope, grant.scopes);
  const access = id + "." + random();
  const nextRefresh = id + "." + random();
  const expiresAt = refresh ? grant?.expiresAt : expires(GRANT_SECONDS);
  const expiresIn = Math.min(ACCESS_SECONDS, Math.floor((expiresAt - Date.now()) / 1000));
  const rotated = grant && expiresIn > 0 && await grants.updateOne(match, {
    $set: {
      stage: "active", accessHash: digest(access), accessScopes, accessExpiresAt: expires(expiresIn),
      expiresAt: registered.refresh ? expiresAt : expires(expiresIn),
      ...(registered.refresh ? { refreshHash: digest(nextRefresh) } : {})
    },
    $unset: { codeHash: "", challenge: "", state: "" },
    ...(refresh ? { $addToSet: { spentRefreshHashes: digest(value) } } : {})
  });
  if (!rotated?.matchedCount) {
    // A previously consumed refresh token indicates theft. Invalidate its family.
    if (refresh) await grants.updateOne({ ...query, stage: "active", spentRefreshHashes: { $in: [digest(value)] } },
      { $set: { stage: "revoked", expiresAt: expires(0) } });
    throw new OAuthError("invalid_grant");
  }
  return json({
    access_token: access, token_type: "Bearer", expires_in: expiresIn, scope: accessScopes.join(" "),
    ...(registered.refresh ? { refresh_token: nextRefresh } : {})
  });
}

export async function revoke(request) {
  const target = audience(request);
  const { client_id: clientId, token: value } = await body(request);
  client(target.issuer, clientId);
  requireValid(value);
  if (/^[\w-]{43}\.[\w-]{43}$/.test(value)) {
    const hash = digest(value);
    await collection(await getDatabase()).updateOne({
      _id: selector(value), ...target, clientId, stage: "active", $or: [{ accessHash: hash }, { refreshHash: hash }]
    }, { $set: { stage: "revoked", expiresAt: expires(0) } });
  }
  return new Response(null, { status: 200, headers: NO_STORE });
}

export async function authenticateMcp(request) {
  const access = request.headers.get("authorization")?.match(/^Bearer +([\w-]{43}\.[\w-]{43})$/i)?.[1];
  if (!access) return null;
  const db = await getDatabase();
  const now = new Date();
  const grant = await collection(db).findOne({
    _id: selector(access), ...audience(request), stage: "active", accessHash: digest(access),
    accessExpiresAt: { $gt: now }, expiresAt: { $gt: now }
  }, { projection: { userId: 1, email: 1, accessScopes: 1, clientId: 1 } });
  if (!grant?.accessScopes?.length) return null;
  let registered;
  try {
    registered = client(mcpOrigin(request), grant.clientId);
  } catch (error) {
    if (error instanceof OAuthError) return null;
    throw error;
  }
  if (!grant.accessScopes.every(scope => registered.scopes.includes(scope))) return null;
  const user = await db.collection("auth_users").findOne({ _id: grant.userId, email: grant.email }, { projection: { _id: 1 } });
  return user ? { email: grant.email, scopes: grant.accessScopes, assistant: registered.assistant } : null;
}
