// Opt-in live model check. All records are synthetic and kept in memory;
// this script never connects to the application's Mongo database.
import nextEnv from "@next/env";
import OpenAI from "openai";
import { ObjectId } from "mongodb";
import { createHash, randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { memoryDatabase, loadModule, read } from "../tests/helpers/automation-fixture.mjs";

if (!process.argv.includes("--live")) throw new Error("Pass --live to authorize synthetic OpenAI requests.");
nextEnv.loadEnvConfig(process.cwd());
const model = await import(`data:text/javascript;base64,${Buffer.from(await read("lib/ai-models.js")).toString("base64")}`);
const crypto = { createHash, randomUUID };
const hash = value => createHash("sha256").update(String(value)).digest("hex");
const ownerEmail = "owner@example.test", memberEmail = "member@example.test";
const workspace = { slug: "synthetic-site", organizationSlug: "synthetic-org", name: "Synthetic field site", activeMembers: [{ email: memberEmail, name: "Member", status: "active" }] };
const organization = { slug: "synthetic-org", ownerEmail, ownerName: "Synthetic owner", members: [{ email: memberEmail, status: "active" }] };
const store = memoryDatabase({ workspaces: [workspace], organizations: [organization], auth_users: [{ email: memberEmail, name: "Member" }] });
let calls = 0;
const client = new OpenAI({ timeout: 90000, maxRetries: 1 });
const openai = { responses: { create: async input => { calls++; return client.responses.create(input); } } };
const data = {
  getAuthorizedOwnerWorkspace: async (slug, email) => slug === workspace.slug && email === ownerEmail ? workspace : null,
  getCaptureContext: async email => ({ workspaces: [ownerEmail, memberEmail].includes(email) ? [workspace] : [] }),
  getWorkspaceChatContext: async () => ({ retrievedContext: "Source S1: Synthetic field note. The fire exit is clear. Inspect the gate hinges, photograph corrosion, and confirm the latch closes before leaving.", sourceReferences: [{ sourceId: "synthetic-evidence", sourceType: "update", label: "Synthetic field note", href: `/dashboard/${workspace.slug}/knowledge` }] })
};
const knowledge = async () => ({ workspace, organization, files: [], updates: [], tasks: store.rowsFor("workspace_tasks").map(task => ({ ...task, id: String(task._id) })) });
const tools = await loadModule("lib/automation-tools.js", {
  mongodb: { ObjectId }, "@/lib/mongodb": { getDatabase: async () => store.db }, "@/lib/data": data,
  "@/lib/automation-context": { getAutomationKnowledge: knowledge }, "@/lib/report-generation": { generateWorkspaceReport: async () => { throw new Error("Report generation is outside this synthetic check."); } },
  "@/lib/automation-reports": { configureReportSchedule: async () => {} }, "@/lib/automation-jobs": { automationId: hash },
  "@/lib/evidence-utils": { normalizeDateOnly: value => /^\d{4}-\d{2}-\d{2}$/.test(value || "") ? value : null }, "@/lib/rag": { indexWorkspaceUpdate: async () => {} }
});
const harness = await loadModule("lib/ai-harness.js", {
  "@/lib/openai": { openai }, "@/lib/ai-models": model, "@/lib/mongodb": { getDatabase: async () => store.db },
  "@/lib/automation-jobs": { AUTOMATION_LIMITS: { maxTurns: 8, maxTools: 12 }, automationId: hash },
  "@/lib/automation-context": { getAutomationScope: async () => ({ ownerEmail, workspace }), getAutomationPrivacyVersion: async () => "stable-synthetic-privacy" }, "@/lib/automation-tools": tools
});
const ownerJob = { _id: hash("synthetic-owner-instruction"), workspaceSlug: workspace.slug, kind: "assistant", requestedBy: ownerEmail, payload: { message: "Search the workspace evidence, then save a concise Markdown inspection checklist using write_artifact. Title it Gate inspection checklist. Do not create tasks or notes. Tell me when the output is saved." } };
const result = await harness.executeAssistantJob(ownerJob, { assertLease: async () => {} });
assert.equal(store.rowsFor("automation_artifacts").length, 1);
assert.ok(result.effects.some(effect => effect.kind === "artifact_created"));
const processor = await loadModule("lib/automation-tasks.js", { "@/lib/mcp/events": await loadModule("lib/mcp/events.js", {}), "node:crypto": crypto, mongodb: { ObjectId }, "@/lib/mongodb": { getDatabase: async () => store.db }, "@/lib/data": data, "@/lib/openai": { openai }, "@/lib/ai-models": model });
async function capture(text, seed) {
  const id = hash(seed), now = new Date();
  store.rowsFor("update_captures").push({ _id: id, workspaceSlug: workspace.slug, committedWorkspaceSlug: workspace.slug, status: "saved", text, images: [], createdBy: memberEmail, createdAt: now });
  store.rowsFor("workspace_updates").push({ _id: new ObjectId(hash(`${id}:update`).slice(0, 24)), workspaceSlug: workspace.slug, captureId: id, body: text, aiPrivate: false });
  return processor.processCaptureAutomation({ _id: hash(`job:${seed}`), workspaceSlug: workspace.slug, requestedBy: memberEmail, payload: { captureId: id } }, { assertLease: async () => {} });
}
const created = await capture("We need a task called Inspect fire exit. It is open and unassigned. No due date has been set.", "create-task");
assert.ok(created.effects.some(effect => effect.kind === "task_created"), "The clear update should create its supported ticket.");
const completed = await capture("The Inspect fire exit task is now complete. The fire exit was inspected and is clear.", "complete-task");
assert.ok(completed.effects.some(effect => effect.kind === "task_updated"), "The clear completion should update its existing ticket.");
assert.equal(store.rowsFor("workspace_tasks").length, 1);
assert.equal(store.rowsFor("workspace_tasks")[0].status, "done");
console.log(JSON.stringify({ model: model.AI_TEXT_MODEL, syntheticOnly: true, modelCalls: calls, savedArtifacts: store.rowsFor("automation_artifacts").length, tickets: store.rowsFor("workspace_tasks").length, finalTicketStatus: store.rowsFor("workspace_tasks")[0].status, artifactToolExecuted: true }));
