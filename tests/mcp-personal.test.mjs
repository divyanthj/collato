import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { test } from "node:test";
import { ObjectId } from "mongodb";
import { memoryDatabase, loadModule } from "./helpers/automation-fixture.mjs";

const owner = "person@example.test", other = "colleague@example.test";
const personal = { includePersonal: true };

async function fixture() {
  const store = memoryDatabase();
  const getDatabase = async () => ({
    collection(name) {
      const collection = store.db.collection(name);
      if (name === "auth_users") collection.find = () => ({ project: () => ({ toArray: async () => [] }) });
      return collection;
    }
  });
  const common = { "@/lib/mongodb": { getDatabase }, mongodb: { ObjectId } };
  const board = await loadModule("lib/mcp/personal.js", { ...common, "node:crypto": { createHash, randomUUID } });
  const data = await loadModule("lib/data.js", {
    ...common,
    "@/lib/rag": Object.fromEntries(["clearWorkspaceChunksForSource", "ensureWorkspaceChunkCoverage", "indexWorkspaceFile", "indexWorkspaceUpdate", "retrieveWorkspaceChunks"].map(name => [name, () => {}])),
    "@/lib/workspace-summary": { readStoredWorkspaceKnowledgeSummary: () => null, buildKnowledgeSummaryFallback: () => ({}) },
    "@/lib/billing": {
      assertOrganizationCanAddSeat: () => { throw new Error("Must not add a seat"); },
      getCheckoutRequirementForUser: async ({ organization }) => {
        assert.ok(!organization?.isPersonal);
        return { requiresCheckout: organization?.slug !== "paid" };
      }
    }
  });
  const billing = await loadModule("lib/billing.js", {
    ...common, "@/config/app": { default: { lemonsqueezy: { plans: { monthly: {}, annual: {} } } } }
  });
  const worker = await loadModule("lib/automation-context.js", {
    ...common, "@/lib/data": data, "@/lib/automation-jobs": { automationId: () => "" }
  });
  return { ...store, ...board, ...data, ...worker, ...billing };
}

test("personal lookup is read-only, concurrent provisioning is idempotent and a partial write can be retried", async () => {
  const f = await fixture();
  assert.equal(await f.findPersonalWorkspace(owner), null);
  assert.equal(f.rowsFor("organizations").length + f.rowsFor("workspaces").length, 0);
  await assert.rejects(f.getPersonalWorkspace(" "), /Sign in/);
  const [a, b] = await Promise.all([f.getPersonalWorkspace(owner), f.getPersonalWorkspace(" Person@Example.test ")]);
  assert.deepEqual(a, b);
  assert.equal(f.rowsFor("organizations").length, 1);
  assert.equal(f.rowsFor("workspaces").length, 1);
  assert.doesNotMatch(JSON.stringify(a), /person@example|members|_id/);
  assert.deepEqual(a, await f.findPersonalWorkspace(owner));
  assert.equal(await f.findPersonalWorkspace(other), null);
  f.rowsFor("workspaces").length = 0;
  assert.equal(await f.findPersonalWorkspace(owner), null);
  const repaired = await f.getPersonalWorkspace(owner);
  assert.equal(repaired.organizationSlug, a.organizationSlug);
  assert.notEqual((await f.getPersonalWorkspace(other)).slug, repaired.slug);
});

test("only the owner can open the private board, its history and capture automation", async () => {
  const f = await fixture();
  const board = await f.getPersonalWorkspace(owner);
  const slug = board.slug;
  f.rowsFor("workspace_updates").push({ _id: new ObjectId(), workspaceSlug: slug, body: "Private", inputMethod: "chatgpt" });
  f.rowsFor("workspace_tasks").push({ _id: new ObjectId(), workspaceSlug: slug, title: "Personal task" });
  // A stray membership must not grant access or surface an invite.
  for (const name of ["workspaces", "organizations"]) {
    f.rowsFor(name)[0].members.push({ email: other, role: "admin", status: "active" });
  }
  const page = await f.resolveWorkspaceRouteForUser(slug, owner, "", personal);
  assert.equal(page.type, "workspace");
  assert.equal(page.data.tasks[0].title, "Personal task");
  assert.equal(page.data.updates[0].inputMethod, "chatgpt");
  assert.equal(page.data.permissions.canManageWorkspaceMembers, false);
  assert.equal(page.data.organization.members.length, 1);
  assert.equal((await f.resolveWorkspaceRouteForUser(slug, other, "", personal)).type, "not_found");
  assert.equal(await f.getAuthorizedWorkspace(slug, other, personal), null);
  assert.equal(await f.getAuthorizedKnowledgeWorkspace(slug, other, personal), null);
  assert.equal(await f.getAuthorizedOwnerWorkspace(slug, other, personal), null);
  assert.equal((await f.getAuthorizedOwnerWorkspace(slug, owner, personal)).slug, slug);
  assert.equal(await f.getAuthorizedOwnerWorkspace(slug, owner), null);
  assert.equal(await f.getWorkspaceDetailData(slug, owner), null);
  assert.equal(await f.getWorkspaceBySlug("Personal board"), null);
  const scope = await f.getAutomationScope({ workspaceSlug: slug, kind: "capture", requestedBy: owner });
  assert.equal(scope.ownerEmail, owner);
  for (const kind of ["assistant", "report"]) {
    await assert.rejects(f.getAutomationScope({ workspaceSlug: slug, kind, requestedBy: owner }), /access is unavailable/);
  }
});

test("private workspaces cannot be shared, billed or routed from ordinary team captures", async () => {
  const f = await fixture();
  const board = await f.getPersonalWorkspace(owner);
  const input = { workspaceSlug: board.slug, organizationSlug: board.organizationSlug, ownerEmail: owner, requesterEmail: owner, memberEmail: other, role: "admin" };
  for (const method of ["addWorkspaceMember", "addOrganizationMember", "updateWorkspaceMemberRole", "updateOrganizationMemberRole", "createWorkspace"]) {
    await assert.rejects(f[method](input), /permission|Only organization owners/);
  }
  assert.equal(await f.resolveOrganizationForUser(owner), null);
  assert.equal(await f.resolveOrganizationForUser(owner, board.organizationSlug), null);
  assert.equal(await f.getOwnedOrganizationSettings(board.organizationSlug, owner), null);
  assert.equal((await f.getAccessGateData(owner)).hasOwnedOrganization, false);
  assert.equal((await f.getCaptureContext(owner)).workspaces.length, 0);
  assert.equal((await f.getCaptureContext(owner, personal)).workspaces[0].slug, board.slug);

  for (const slug of ["paid", "unpaid"]) {
    f.rowsFor("organizations").push({ slug, ownerEmail: owner });
    f.rowsFor("workspaces").push({ slug, organizationSlug: slug, ownerEmail: owner });
  }
  const normal = await f.getCaptureContext(owner);
  assert.deepEqual(Array.from(normal.workspaces, item => item.slug), ["paid"]);
  assert.deepEqual(Array.from(normal.organizations, item => item.slug), ["paid"]);
  assert.equal((await f.resolveOrganizationForUser(owner)).slug, "paid");
  assert.equal(await f.getAuthorizedOwnerWorkspace("unpaid", owner, personal), null);
  assert.equal((await f.getAuthorizedOwnerWorkspace("paid", owner, personal)).slug, "paid");
  assert.equal((await f.getCaptureContext(owner, personal)).workspaces.length, 2);
});

test("a manual change on the personal board breaks the automatic correction stamp", async () => {
  const f = await fixture();
  const board = await f.getPersonalWorkspace(owner);
  const task = { _id: new ObjectId(), workspaceSlug: board.slug, title: "Call vendor", status: "open",
    updatedAt: new Date(1), automationAppliedAt: new Date(1) };
  f.rowsFor("workspace_tasks").push(task);
  await f.updateWorkspaceTask({ workspaceSlug: board.slug, taskId: String(task._id), status: "in_progress" });
  assert.equal(task.status, "in_progress");
  assert.ok(+task.updatedAt > 1);
  assert.equal(task.automationAppliedAt, undefined);
});
