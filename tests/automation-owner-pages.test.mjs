import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { test } from "node:test";
import vm from "node:vm";

const require = createRequire(import.meta.url);
const { transform } = require("next/dist/build/swc");
const pageNames = ["automation", "chat", "tasks", "report"];
const compiledPages = new Map();

async function loadPage(name, { role = "owner", signedIn = true, canonicalSlug = "site", resolutionType = "workspace" } = {}) {
  if (!compiledPages.has(name)) {
    const path = `app/dashboard/[slug]/${name}/page.jsx`;
    const source = await readFile(new URL(`../${path}`, import.meta.url), "utf8");
    const compiled = await transform(source, { filename: path, jsc: { parser: { syntax: "ecmascript", jsx: true }, target: "es2022", transform: { react: { runtime: "automatic" } } }, module: { type: "es6" } });
    compiledPages.set(name, compiled.code);
  }
  const context = vm.createContext({ console });
  const reads = [];
  const sentinel = label => Object.assign(() => null, { label });
  const jsx = (type, props, key) => ({ type, props, key });
  const mocks = {
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "next/navigation": { redirect: destination => { const error = new Error("Redirect"); error.destination = destination; throw error; } },
    "@/auth": { auth: async () => signedIn ? { user: { email: "owner@example.test", name: "Owner" } } : null },
    "@/lib/data": {
      resolveWorkspaceRouteForUser: async () => ({ type: resolutionType, canonicalSlug, data: { workspace: { slug: canonicalSlug, name: "Site" }, organization: { name: "Team" }, permissions: { organizationRole: role, workspaceRole: "owner" }, files: [], updates: [], tasks: [] } }),
      getWorkspaceChatHistory: async () => { reads.push("chat"); return []; }
    },
    "@/components/automation-workbench": { AutomationWorkbench: sentinel("workbench") },
    "@/components/workspace-subnav": { WorkspaceSubnav: sentinel("navigation") },
    "@/components/report-cadence": { ReportCadence: sentinel("cadence") },
    "@/components/workspace-chat": { WorkspaceChat: sentinel("chat") },
    "@/components/workspace-task-board": { WorkspaceTaskBoard: sentinel("tasks") },
    "@/components/workspace-progress-report": { WorkspaceProgressReportView: sentinel("reports") },
    "@/lib/report-templates": { reportTemplateDefinitions: [{ id: "default-progress", name: "Progress", description: "Summary", promptGuidance: "Must stay server side" }] },
    "@/lib/user-display-name": { getDisplayNameFromEmail: () => "Owner" }
  };
  const module = new vm.SourceTextModule(compiledPages.get(name), { context });
  await module.link(specifier => {
    const mock = mocks[specifier]; assert.ok(mock, `Unexpected dependency ${specifier}`);
    return new vm.SyntheticModule(Object.keys(mock), function () { for (const [key, value] of Object.entries(mock)) this.setExport(key, value); }, { context });
  });
  await module.evaluate();
  return { render: slug => module.namespace.default({ params: { slug: slug || "site" } }), reads };
}

function flatten(node, result = []) {
  if (node && typeof node === "object") {
    result.push(node);
    const children = node.props?.children;
    for (const child of Array.isArray(children) ? children : [children]) flatten(child, result);
  }
  return result;
}

test("owner result pages reject non-owners before rendering any work or chat history", async () => {
  for (const name of pageNames) {
    for (const role of ["admin", "member", null]) {
      const page = await loadPage(name, { role });
      await assert.rejects(page.render(), error => error.destination === "/dashboard/site/knowledge");
      assert.equal(page.reads.length, 0);
    }
    const anonymous = await loadPage(name, { signedIn: false });
    await assert.rejects(anonymous.render(), error => error.destination === "/dashboard");
  }
});

test("owner pages canonicalize workspace links and never render missing workspaces", async () => {
  for (const name of pageNames) {
    const alias = await loadPage(name, { canonicalSlug: "canonical" });
    await assert.rejects(alias.render("old-name"), error => error.destination === `/dashboard/canonical/${name}`);
    const missing = await loadPage(name, { resolutionType: "not_found" });
    await assert.rejects(missing.render(), error => error.destination === "/dashboard");
  }
});

test("owner result pages render guarded clients scoped and keyed to the workspace", async () => {
  const labels = { automation: "workbench", chat: "chat", tasks: "tasks", report: "reports" };
  for (const name of pageNames) {
    const page = await loadPage(name);
    const tree = flatten(await page.render());
    const client = tree.find(node => node.type?.label === labels[name]);
    assert.ok(client, `Missing ${name} client`);
    assert.equal(client.key, "site", "workspace navigation must not retain another workspace's client state");
    const navigation = tree.find(node => node.type?.label === "navigation");
    assert.equal(navigation.props.canManage, true);
    if (name === "report") assert.equal(client.props.templates[0].promptGuidance, undefined);
  }
});
