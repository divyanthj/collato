import assert from "node:assert/strict";
import { test } from "node:test";
import { checkDeployment } from "../lib/mcp/deployment-check.js";

const origin = "https://trial.example";
const resourcePath = "/.well-known/oauth-protected-resource/api/mcp";
const scopes_supported = ["collato:read", "collato:write"];
function fixture(base = origin, resource = {}, issuer = {}, header = `Bearer resource_metadata="${base + resourcePath}", scope="collato:read"`) {
  return url => {
    if (url === base + "/api/mcp") return new Response(null, { status: 401, headers: { "WWW-Authenticate": header } });
    if (url === base + resourcePath) return Response.json({
      resource: base + "/api/mcp", authorization_servers: [base], bearer_methods_supported: ["header"], scopes_supported, ...resource
    });
    return Response.json({
      issuer: base, registration_endpoint: base + "/oauth/register", authorization_endpoint: base + "/oauth/authorize",
      token_endpoint: base + "/oauth/token", revocation_endpoint: base + "/oauth/revoke", scopes_supported,
      code_challenge_methods_supported: ["S256"], token_endpoint_auth_methods_supported: ["none"],
      response_types_supported: ["code"], grant_types_supported: ["authorization_code", "refresh_token"], ...issuer
    });
  };
}

test("checks exactly two public metadata documents and one anonymous MCP challenge", async () => {
  const calls = [];
  const result = await checkDeployment(origin + "/", (url, opts) => {
    calls.push([url, opts]);
    return fixture()(url);
  });
  assert.equal(result.ok, true);
  assert.equal(result.local, false);
  assert.equal(result.endpoint, origin + "/api/mcp");
  assert.deepEqual(calls.map(([url, opts]) => [url, opts.method]), [
    [origin + resourcePath, "GET"], [origin + "/.well-known/oauth-authorization-server", "GET"], [origin + "/api/mcp", "POST"]
  ]);
  for (const [, options] of calls) {
    assert.equal(options.credentials, "omit");
    assert.equal(options.redirect, "manual");
    assert.ok(!new Headers(options.headers).has("authorization"));
    assert.ok(!new Headers(options.headers).has("cookie"));
  }
  assert.equal(JSON.parse(calls[2][1].body).method, "tools/list");
});

test("accepts local HTTP only on loopback and rejects credentialed URLs before any request", async () => {
  for (const local of ["http://127.0.0.1:3200", "http://localhost:3000", "http://[::1]"]) {
    const result = await checkDeployment(local, fixture(local));
    assert.ok(result.ok && result.local);
  }
  for (const invalid of [undefined, "http://public.example", "https://user:password@example.test",
    origin + "/api/mcp", origin + "?query=secret", origin + "#secret"]) {
    await assert.rejects(checkDeployment(invalid, () => assert.fail()), /HTTPS origin/);
  }
});

test("wrong OAuth targets, missing PKCE and bogus challenge headers fail the relevant check", async () => {
  for (const [resource, issuer, header, reason] of [
    [{ resource: origin + "/other" }, {}, undefined, /Expected resource/],
    [{ authorization_servers: [origin, "https://untrusted.example"] }, {}, undefined, /sole authorization server/],
    [{}, { issuer: "https://wrong.example" }, undefined, /Expected issuer/],
    [{}, { registration_endpoint: origin + "/wrong" }, undefined, /registration_endpoint/],
    [{}, { code_challenge_methods_supported: ["plain"] }, undefined, /PKCE/],
    [{}, {}, `Basic resource_metadata="${origin + resourcePath}"`, /Bearer/],
    [{}, {}, `Bearer resource_metadata="${origin + resourcePath}-other"`, /Bearer/]
  ]) {
    const result = await checkDeployment(origin, fixture(origin, resource, issuer, header));
    assert.equal(result.ok, false);
    assert.equal(result.checks.filter(check => check.error).length, 1);
    assert.match(result.checks.find(check => check.error).error, reason);
  }
});

test("reports login walls, unavailable deployments and invalid responses without returning secrets", async () => {
  for (const [request, pattern] of [
    [() => ({ type: "opaqueredirect", status: 0 }), /redirected.*hosting login/],
    [() => Response.redirect("https://vercel.com/sso-api?nonce=secret"), /Vercel Authentication/],
    [() => Response.json({ vercel_auth_callback: "secret" }, { status: 401 }), /Vercel Authentication/],
    [() => Response.redirect("https://other.example/login?token=secret"), /redirect/],
    [() => new Response("secret", { status: 503 }), /MCP_BASE_URL/],
    [() => new Response("secret", { headers: { "content-type": "application/json" } }), /Invalid JSON/],
    [() => { throw new Error("secret"); }, /Connection failed/]
  ]) {
    const result = await checkDeployment(origin, request);
    assert.equal(result.ok, false);
    assert.match(result.checks[0].error, pattern);
    assert.doesNotMatch(JSON.stringify(result), /secret/);
  }
});
