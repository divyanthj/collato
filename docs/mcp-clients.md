# Connect another assistant to Collato

Use the same HTTPS endpoint and Collato account across assistants. Each connection gets its own authorization. An assistant with personal read access can see eligible updates saved through other connections, messages and imports. Disconnecting one assistant leaves the other grants and the personal board in place.

## Connect

1. Complete the [deployment checks](chatgpt-mcp.md#try-it-on-a-preview) first. The MCP and OAuth routes must be reachable from outside the deployment provider’s login wall.
2. In your assistant, add a remote MCP connector for `https://YOUR-DOMAIN/api/mcp`. Choose OAuth with automatic registration (DCR). Use the public client flow and leave client credentials empty.
3. Sign in to Collato. Check the assistant name, account and listed permissions before connecting. If a custom client uses a domain you do not recognize, cancel.
4. Ask one assistant to save “I started fixing checkout for the shop.” Ask the other to find your checkout update. Open the returned Insights link if that client cannot display the interactive dashboard.

| Client | Callback accepted by default |
| --- | --- |
| [ChatGPT](chatgpt-mcp.md) | `https://chatgpt.com/connector_platform_oauth_redirect` |
| [Claude remote connector](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp) | `https://claude.ai/api/mcp/auth_callback` |

## Add a trusted client

For another public OAuth client, the deployment operator can set `MCP_EXTRA_REDIRECT_URIS` and redeploy. Use a comma-separated list of complete, canonical HTTPS callbacks. For example, two clients could use the following setting.

```dotenv
MCP_EXTRA_REDIRECT_URIS=https://assistant.example.com/oauth/callback,https://tools.example.net/mcp/return
```

Verify that each callback is controlled by the intended client. Collato also accepts the corresponding origins for MCP requests. Avoid open redirect endpoints. Wildcards, credentials, queries, fragments and HTTP URLs are unsupported. Removing a custom callback blocks that registration and its tokens while it is absent from the configuration.

Each registration accepts exactly one callback. The callback must match exactly at authorization and code exchange. The consent page uses the built-in assistant name or configured host. Collato ignores the client-supplied display name.

Clients need Streamable HTTP, dynamic client registration with `token_endpoint_auth_method=none`, the authorization code flow with PKCE S256, and a `resource` parameter matching the complete MCP URL on both authorization and token requests. Clients requesting refresh tokens should include `refresh_token` in their grant types and persist each rotated token. There is no shared static API key.

## Choose permissions

| Permission | What the connection can do |
| --- | --- |
| `collato:read` | Read personal updates, tasks and dashboards. |
| `collato:read collato:write` | Also save and correct personal updates and resolve proposals. These are the default permissions. |
| `collato:reports` | Discover owned organizations and workspaces and read their reports. This can be requested on its own. |

To enable reports, ask for a team report and approve the additional permission when the client reconnects. Collato advertises the reporting scope on the authorization server. Personal connections receive a scope challenge from `list_report_targets` and `get_team_report`. A client that cannot act on that challenge must explicitly include `collato:reports` in a new authorization request. Keep any personal scopes you still want. Refreshing an existing personal grant cannot add reporting access.

Clients can omit `scope` during registration to support [step-up authorization](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization#scope-selection-strategy) later. Reports always require an explicit scope in the authorization request and fresh consent. If the original registration supplied a restricted scope list, include all desired scopes when registering again. Registrations from before Milestone 3 continue to work for personal access and need a new registration for reports.

## Verify

Run `node --experimental-vm-modules --test tests/mcp-oauth.test.mjs tests/mcp-server.test.mjs`. These tests use the MCP SDK and local requests, including both built-in callback URLs. A live client test requires a public deployment.
