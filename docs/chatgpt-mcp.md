# Connect ChatGPT to Collato

Each connected account has a private **Personal board**. ChatGPT can save an update, find it from another chat, check the board and correct a detail. Milestone 2 adds automatic project grouping and interactive views inside ChatGPT and Collato. The account needs no team or paid seat. Personal records are excluded from team routing, invitations and billing.

Milestone 3 lets you [connect other assistants](mcp-clients.md), [read team reports](mcp-team-reports.md), [log WhatsApp or Telegram messages](messaging.md) and [import selected historical entries](history-import.md). Open **Dashboard → Connections** to copy the MCP URL and review or revoke individual grants. Existing personal tokens stay personal. Grant team access separately.

## Try it on a preview

1. Deploy `feature/chatgpt-mcp` to a stable HTTPS origin. Use a separate preview database and configure sign-in for that origin. ChatGPT must be able to reach the MCP and OAuth endpoints without a hosting-provider login prompt.
2. Set the environment variables below and redeploy. The server uses the existing Auth.js Google or email sign-in. For Google, register the preview callback at `/api/auth/callback/google`.
3. Check `/.well-known/oauth-protected-resource/api/mcp`. Its `resource` must exactly match the full MCP URL. An unauthenticated POST to `/api/mcp` should return HTTP 401 with a Bearer challenge.
4. In ChatGPT on the web, where custom MCP connections are available, add a custom MCP server called **Collato**. Enter the full URL, for example `https://preview.example.com/api/mcp`. Select OAuth with dynamic client registration. Leave client credentials empty. Sign in to Collato, check the account and grant access.
5. Install or select Collato in a chat. The first successful save creates the board and returns its link. Try the prompts below, allowing a write if ChatGPT asks. If you connected before Milestone 2, refresh the connection’s tool list and check that it includes `show_dashboard`.

| Setting | Value |
| --- | --- |
| `MCP_BASE_URL` | Exact public HTTPS origin with no path, for example `https://preview.example.com`. Required on production builds. Development can use loopback HTTP. |
| `AUTH_URL`, `NEXTAUTH_URL` | Same public origin, including any port. |
| `AUTH_SECRET` | Stable, high-entropy secret for Auth.js and signed client registrations. Rotating it requires a new registration. |
| `MONGODB_URI` | Existing Collato MongoDB configuration. The app uses the `collato` database. Allow creation of the expiry index on `mcp_oauth_grants`. |
| `OPENAI_API_KEY` | Collato's server-side key for task and event interpretation. Model selection stays in `lib/ai-models.js`. |
| `CRON_SECRET` | Existing automation worker secret. Keep the [worker schedule](ai-automation.md) active so retries and interrupted jobs recover. On previews without cron, use the documented local worker or a scheduler for the preview only. |

## A short trial

- “@Collato, track my Legal Arena checkout work in this chat. I started fixing the mobile checkout bug.”
- “I finished fixing mobile checkout. Update my progress.”
- In a new chat, “@Collato, what changed on mobile checkout? Show my current board.”
- “Correct that last update. I finished reproducing the bug, but the fix is still in progress.”
- “@Collato, save today's bench press workout. Three sets of 12 at 12.5 kg per hand.”
- “@Collato, show my bench press trend this month.”
- “@Collato, show my workouts on a calendar.”
- “@Collato, show me a timeline of decisions for Legal Arena.”

Check **Updates** for saved facts, **Board** for current cards and **Reviews** for uncertain changes. A measurement can be saved without creating a task. If the existing automation detects an ambiguous or conflicting change, ChatGPT can retrieve the question and submit your decision. Previous versions remain stored for audit and retry safety. Excluding a source from AI hides it and cards derived from it from future MCP reads.

ChatGPT chooses when to call tools and may request confirmation. Connecting does not give Collato a feed of conversations or permission to import a transcript. Ask ChatGPT to save the relevant facts from a conversation you choose. Disconnecting leaves saved records intact.

## Explore your progress

Ask for a dashboard in ChatGPT or open **Personal board → Insights**. Pick a project and switch between **Timeline**, **Calendar** and **Trends**. Select a day to see its events. Choose a point on a chart or use the arrows to step through readings. Expand an entry to see a quote from the source. Each series groups one project, metric and unit. Readings appear in order with equal spacing, including multiple readings on the same day. Corrections replace earlier readings. Refresh to pick up changes.

Collato uses the same background model call for events and tasks. It looks for decisions, activities, commitments and observed measurements, up to 12 events per update. It uses visible project and metric names to keep recurring subjects together. Projects are labels inside the personal board. An uncertain topic can appear under **Unsorted**. Include the project, local date and units when they matter. Only measurements with a matching number and unit in the source can appear on a chart. Updates from before Milestone 2 and updates still awaiting analysis use simpler text rules. A missing event does not mean the original update was lost.

Each dashboard searches the latest 800 eligible updates and shows up to 200 matching events, most recent date first. A notice flags partial results. Ask for a specific project, metric or date range to narrow the view. The dashboard reads only the signed-in owner’s current personal entries that are available to AI, including imports and linked channels. Excluding a source or correcting it affects subsequent reads. It cannot retract results already delivered to a chat.

## Server contract

The endpoint uses stateless Streamable HTTP with the official MCP SDK. Send JSON-RPC via POST with `Accept: application/json, text/event-stream`. There is no persistent GET stream. Requests use a bearer token scoped to this resource. Browser cookies alone grant no tool access. Personal tools cannot select an email, organization or workspace. Only the reporting tools accept team targets, subject to separate permission and ownership checks.

| Tool | Use |
| --- | --- |
| `show_dashboard` | Display `timeline`, `calendar` or `trends` using `view`. Optional `project`, `kind`, `metric`, `since` (inclusive) and `before` (exclusive) restrict results. Dates refer to events in YYYY-MM-DD format. Optional `today` highlights the local day. |
| `record_update` | Send `text` up to 4,000 characters. Optional `eventDate` sets the local day of the update in YYYY-MM-DD format. Identical trimmed text deduplicates for that day, defaulting to the UTC day. For intentional repeats supply different `entryKey` values. Always reuse a key on retry, including across midnight. |
| `get_context` | Search current updates using a literal `query` or a specific `updateId`. Optional `since` inclusive and `before` exclusive take ISO timestamps. Lists return excerpts. Dates filter capture time. Results include event summaries. Fetch by ID for the full entry and current revision. |
| `get_progress` | Read recently updated cards, optionally by `project`, title phrase or `open`, `in_progress` or `done`. Also returns pending review questions. Reads accept a `limit` of 1 to 20. |
| `correct_update` | Supply `updateId`, `expectedRevision` and the full corrected `text`. The ID and creation time stay fixed. Omit `eventDate` to keep the local day or pass a replacement to correct it. Re-read on a conflict. |
| `resolve_review` | Show the user the question and proposed change first. Send `reviewId`, `decision` of `approve` or `dismiss`, and the user's `answer` when clarification is needed. |

The read-only `show_dashboard` tool returns counts, project names and an Insights link when a board exists. The MCP App resource at `ui://collato/personal-dashboard-v2.html` is static. Event rows and source excerpts travel in the authorized tool result’s `_meta` for the widget. The widget needs no external scripts or network requests. Its refresh button repeats the original read with the same filters. Clients without widget support can use the link to open the full view in Collato.

A write receipt confirms persistence. The automation job updates the existing Kanban board asynchronously. Its state can be pending, queued, running, succeeded, blocked or failed. Check actual cards and questions before reporting a task change. Writes are limited to 30 calls per account per minute. The service stores that counter in `mcp_write_limits`.

Authorization uses the ChatGPT callback `https://chatgpt.com/connector_platform_oauth_redirect`, a public client, authorization code with PKCE S256, issuer identification and a resource-bound token. Personal reads require `collato:read`. Personal writes also require `collato:write`. The read-only tools `list_report_targets` and `get_team_report` require `collato:reports`. Access lasts up to one hour. Rotating refresh tokens expire at most 30 days after initial authorization. Reuse of a spent refresh token revokes its grant. The revocation endpoint is `/oauth/revoke`.

## Verify locally

Use Node 22.12+ and install dependencies with `npm ci`. Run the following from the repository root.

```sh
node --experimental-vm-modules --test scripts/tests/*.test.cjs tests/*.test.mjs
npm run lint
npm run build
node scripts/verify-chatgpt-mcp.mjs
```

The build requires the usual app environment. The integration check requires a local `mongod` executable on PATH or in `MONGOD_BIN`. It starts its own disposable loopback database, local Next server, Auth.js test sessions and simulated model endpoint. It exercises discovery, registration, consent, real MCP SDK calls, card creation and movement, project filters, dated events, measurement corrections, dashboard resources, cross-account denial, retry deduplication, corrections, review approval, AI exclusion and revocation. It also checks a second OAuth client, message linking and disconnection, signed webhook deliveries, import behavior and report isolation. Provider replies use a loopback test server. It does not contact real assistants, messaging services or a live model.
