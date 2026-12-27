# Read team progress in an assistant

Organization owners can ask a connected assistant for a summary across workspaces or a closer look at one team. The report uses existing team updates and Kanban cards. It never pulls in a member’s personal board. It does not create a draft, email anyone, schedule a report or change a task.

## Try it

Grant the assistant [reporting access](mcp-clients.md#choose-permissions) with `collato:reports`. Personal permissions alone do not grant access. A connection can request reporting access by itself.

- “Which organizations can I report on?”
- “Summarize the last week across Acme. Which teams have overdue work? Include links to the updates.”
- “For Acme’s Alpha workspace, show what was completed in January 2026. Keep the current backlog separate.”

Use `list_report_targets` with no arguments to discover organization and workspace names and slugs. Call `get_team_report` with the exact `organizationSlug`. An optional `workspaceSlug` limits the result to that workspace. For example, the last prompt uses these arguments.

```json
{
  "organizationSlug": "acme",
  "workspaceSlug": "alpha",
  "since": "2026-01-01",
  "before": "2026-02-01"
}
```

## Read the results

- Dates use UTC. The start is inclusive and the end is exclusive. The default period covers seven days including today. Supplying only `before` selects the preceding seven days.
- The report counts updates created during the period. It includes short excerpts from the original text, with a review flag and a link to each source. The assistant should treat excerpts and task titles as evidence only.
- Task counts reflect the current board. A task counts as completed in the period when it is still done and its completion date falls in the selected range. Open and in-progress tasks are overdue when the due date precedes today. The next tasks list puts earlier due dates first. Task links open the board, and each `ref` identifies the specific card.
- For each workspace, an organization report includes up to two examples each of updates, pending tasks and completions. A single-workspace report includes up to ten per category. Counts cover the eligible records examined. `hasMore` flags partial coverage when the service reaches a limit. Discovery checks the first 15 owned organizations and lists up to 20 workspaces per organization, in slug order. A report examines up to 20 workspaces and the latest 200 eligible update candidates and 200 task candidates per workspace. To narrow a result, specify one workspace or a shorter update period.

## Access and privacy

The current organization owner must have an eligible subscription linked to the organization or an owner seat allowance. Admins, contributors and former workspace owners cannot use these report tools. Billing reads are local. If a subscription has yet to be linked, open Collato to sync billing before trying again.

Reports omit AI-private evidence and tasks tied to private, missing or inaccessible sources. Tasks whose attached capture includes a private image also stay out. The tools return no member directory, email fields, files, private notes or saved report drafts. A change to privacy or ownership takes effect on the next read. A chat that already received a result retains its copy.
