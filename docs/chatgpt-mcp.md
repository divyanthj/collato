# Connect ChatGPT to Collato

Milestone 1 gives each connected account a private **Personal board**. ChatGPT can save an update, find it from another chat, check the board and correct a detail. The account needs no team or paid seat. Personal records are excluded from team routing, invitations and billing.

## Try it on a preview

1. Deploy `feature/chatgpt-mcp` to a stable HTTPS origin. Use a separate preview database and configure sign-in for that origin. ChatGPT must be able to reach the MCP and OAuth endpoints without a hosting-provider login prompt.
2. Set the environment variables below and redeploy. The server uses the existing Auth.js Google or email sign-in. For Google, register the preview callback at `/api/auth/callback/google`.
3. Check `/.well-known/oauth-protected-resource/api/mcp`. Its `resource` must exactly match the full MCP URL. An unauthenticated POST to `/api/mcp` should return HTTP 401 with a Bearer challenge.
4. In ChatGPT on the web, where custom MCP connections are available, add a custom MCP server called **Collato**. Enter the full URL, for example `https://preview.example.com/api/mcp`. Select OAuth with dynamic client registration. Leave client credentials empty. Sign in to Collato, check the account and grant access.
5. Install or select Collato in a chat. The first successful save creates the board and returns its link. Try the prompts below, allowing a write if ChatGPT asks.

| Setting | Value |
| --- | --- |
| `MCP_BASE_URL` | Exact public HTTPS origin with no path, for example `https://preview.example.com`. Required on production builds. Development can use loopback HTTP. |
| `AUTH_URL`, `NEXTAUTH_URL` | Same public origin, including any port. |
| `AUTH_SECRET` | Stable, high-entropy secret for Auth.js and signed client registrations. Rotating it requires a new registration. |
| `MONGODB_URI` | Existing Collato MongoDB configuration. The app uses the `collato` database. Allow creation of the expiry index on `mcp_oauth_grants`. |
| `OPENAI_API_KEY` | Collato's server-side key for task interpretation. Model selection stays in `lib/ai-models.js`. |
| `CRON_SECRET` | Existing automation worker secret. Keep the [worker schedule](ai-automation.md) active so retries and interrupted jobs recover. On previews without cron, use the documented local worker or a scheduler for the preview only. |

## A short trial

- “@Collato, track my checkout work in this chat. I started fixing the mobile checkout bug.”
- “I finished fixing mobile checkout. Update my progress.”
- In a new chat, “@Collato, what changed on mobile checkout? Show my current board.”
- “Correct that last update. I finished reproducing the bug, but the fix is still in progress.”
- “@Collato, save today's bench press workout. Three sets of 12 at 12.5 kg per hand.”

Check **Updates** for saved facts, **Board** for current cards and **Reviews** for uncertain changes. A measurement can be saved without creating a task. If the existing automation detects an ambiguous or conflicting change, ChatGPT can retrieve the question and submit your decision. Previous versions remain stored for audit and retry safety. Excluding a source from AI hides it and cards derived from it from future MCP reads.

ChatGPT chooses when to call tools and may request confirmation. Connecting does not give Collato a feed of conversations or permission to import a transcript. Ask ChatGPT to save the relevant facts from a conversation you choose. Disconnecting leaves saved records intact.

## Server contract

The endpoint uses stateless Streamable HTTP with the official MCP SDK. Send JSON-RPC via POST with `Accept: application/json, text/event-stream`. There is no persistent GET stream. Requests use a bearer token scoped to this resource. Browser cookies alone grant no tool access. Tool arguments cannot select an email, organization or workspace.

| Tool | Use |
| --- | --- |
| `record_update` | Send `text` up to 4,000 characters. Identical trimmed text deduplicates within a UTC day. For intentional repeats supply different `entryKey` values. Always reuse a key on retry, including across midnight. |
| `get_context` | Search current updates using a literal `query` or a specific `updateId`. Optional `since` inclusive and `before` exclusive take ISO timestamps. Lists return excerpts. Fetch by ID for the full entry and current revision. |
| `get_progress` | Read recently updated cards, optionally by title phrase or `open`, `in_progress` or `done`. Also returns pending review questions. Reads accept a `limit` of 1 to 20. |
| `correct_update` | Supply `updateId`, `expectedRevision` and the full corrected `text`. The update keeps its ID and original date. Re-read on a conflict. |
| `resolve_review` | Show the user the question and proposed change first. Send `reviewId`, `decision` of `approve` or `dismiss`, and the user's `answer` when clarification is needed. |

A write receipt confirms persistence. The automation job updates the existing Kanban board asynchronously. Its state can be pending, queued, running, succeeded, blocked or failed. Check actual cards and questions before reporting a task change. Writes are limited to 30 calls per account per minute. The service stores that counter in `mcp_write_limits`.

Authorization uses the ChatGPT callback `https://chatgpt.com/connector_platform_oauth_redirect`, a public client, authorization code with PKCE S256, issuer identification and a resource-bound token. Read tools require `collato:read`. Writes also require `collato:write`. Access lasts up to one hour. Rotating refresh tokens expire at most 30 days after initial authorization. Reuse of a spent refresh token revokes its grant. The revocation endpoint is `/oauth/revoke`.

## Verify locally

Use Node 22.12+ and install dependencies with `npm ci`. Run the following from the repository root.

```sh
node --experimental-vm-modules --test scripts/tests/*.test.cjs tests/*.test.mjs
npm run lint
npm run build
node scripts/verify-chatgpt-mcp.mjs
```

The build requires the usual app environment. The integration check requires a local `mongod` executable on PATH or in `MONGOD_BIN`. It starts its own disposable loopback database, local Next server, Auth.js test sessions and simulated model endpoint. It exercises discovery, registration, consent, real MCP SDK calls, card creation and movement, cross-account denial, retry deduplication, corrections, review approval, AI exclusion and revocation. It does not contact ChatGPT or evaluate a live model.
