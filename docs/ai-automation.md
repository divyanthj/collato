# Collato AI execution harness

The contributor flow stays record, stop, submit. The saved capture is the input to a durable execution layer. Owners use `/dashboard/<workspace>/automation` for requests, results, questions, pause/resume and retries. Admins continue to use Knowledge; contributors cannot read this workbench.

## What runs

- **Field updates:** saving a capture writes an automation outbox marker and queues an idempotent capture job. Luna proposes source-grounded ticket creation, assignment, due dates and status changes. Exact quotes, high confidence, current membership and workspace scope are checked before writes. Ambiguous changes and photo-only conclusions become owner review questions.
- **Reports:** owners set a weekly or monthly UTC schedule in Reports, or ask the assistant to configure one. The scheduler queues each due occurrence once, covering the preceding seven days or calendar month. A worker generates and saves a cited draft with the existing report engine, then advances that occurrence. Approval and external distribution remain separate actions.
- **Owner requests:** the Responses API runs a persisted function-calling loop. Its tools can search evidence, list/create/update tickets, generate a report draft, configure report schedules, save a labeled AI-authored note, save Markdown/JSON deliverables, or request clarification. Checklists, briefs, summaries and action plans are real downloadable records, not just promises in a chat answer.

The tool executor fixes workspace and actor on the server. It has no shell, arbitrary network, email-sending, billing or permission tools. Generated Markdown cannot automatically load remote images. AI-private evidence and tasks derived from it are excluded. A privacy change interrupts an unfinished assistant journal so an owner can retry with fresh context.

## Execution and scheduling

New capture jobs and owner instructions start immediately through Vercel's `waitUntil`. The same promise executes on the local Node server. Durable Mongo jobs remain authoritative if the process stops. The authenticated worker reconciles accepted captures whose queue acknowledgement was lost, enqueues due reports, reclaims expired leases and retries transient failures.

`vercel.json` calls `/api/automation/worker` every five minutes. Deployments need scheduler support for this frequency and a server-only `CRON_SECRET`; the caller supplies `Authorization: Bearer <CRON_SECRET>`. The endpoint rejects requests when that secret is absent. An external scheduler can call the same endpoint if the hosting plan uses another scheduling mechanism. No hosting or production-secret changes are performed by the source implementation.

For a local server on port 3011:

```powershell
npm run dev -- --port 3011
node scripts/run-automation-worker.mjs --watch
```

The worker reads the existing `.env.local` credentials. Run without `--watch` for one tick; supply `--url https://your-app.example` only when intentionally targeting that installation. Running the worker processes real queued records in the configured database and can incur model usage. Owners can also use **Run queued work** in the app for their own workspace.

The model configuration remains entirely in `lib/ai-models.js`. Keys and worker authentication belong in environment secrets. App pricing and payment-plan configuration are unchanged.

## Recovery and bounds

- Deterministic job, effect and report IDs prevent duplicate persistence on retry. The exact task plan and assistant tool journal are saved before mutations.
- Job and workspace leases serialize automatic changes within a workspace. Expired leases can be reclaimed; stale workers cannot finish another worker's job. Optimistic task snapshots preserve intervening human edits.
- Jobs retry up to five attempts with backoff. A tick runs at most three jobs by default and stops claiming work after its execution budget. Monitor queue depth and adjust worker capacity for larger installations.
- Assistant requests are limited to eight model turns and twelve tool calls. Already completed effects are shown even if the rest of a request fails.
- Reports are drafts. There is no automatic customer email, Jira synchronization, general internet action agent, or durable device-side offline queue in this change.
- The outbox reconciler includes all new pending captures and recent previously unmarked captures from the last seven days. It does not reinterpret the entire historical archive.

Collections: `automation_jobs`, `automation_workspace_leases`, `automation_runs`, `automation_tool_calls`, `automation_reviews`, `automation_artifacts`, and `automation_settings`. Existing captures, tasks and versioned reports remain the business records.

## Verification

```powershell
node --experimental-vm-modules --test scripts/tests/*.test.cjs tests/*.test.mjs
npm run lint
npm run build
node --experimental-vm-modules scripts/verify-ai-automation.mjs --live
```

The opt-in live check calls the configured Luna model with synthetic evidence and an in-memory database. It verifies evidence search, an actual saved checklist tool call, and ticket creation followed by completion without accessing customer Mongo records. Integration tests use the actual queue, leases, worker, processors, report persistence, tool executor and harness; OpenAI, Mongo and identity boundaries are controlled fixtures.
