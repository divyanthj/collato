import assert from "node:assert/strict";
import { test } from "node:test";
import { loadModule } from "./helpers/automation-fixture.mjs";

async function selectedDatabase(env) {
  class MongoClient {
    async connect() { return this; }
    db(name) { return name; }
  }
  const { getDatabase } = await loadModule("lib/mongodb.js", { mongodb: { MongoClient } },
    { global: {}, process: { env: { MONGODB_URI: "mongodb://localhost", ...env } } });
  return getDatabase();
}

test("only an explicitly configured preview can use the isolated trial database", async () => {
  assert.equal(await selectedDatabase({}), "collato");
  assert.equal(await selectedDatabase({ VERCEL_ENV: "production" }), "collato");
  assert.equal(await selectedDatabase({ VERCEL_ENV: "preview" }), "collato");
  assert.equal(await selectedDatabase({ VERCEL_ENV: "preview", COLLATO_MCP_TRIAL: "1" }), "collato_mcp_trial");
  for (const env of [{ COLLATO_MCP_TRIAL: "1" }, { COLLATO_MCP_TRIAL: "1", VERCEL_ENV: "production" },
    { COLLATO_MCP_TRIAL: "true", VERCEL_ENV: "preview" }]) {
    await assert.rejects(selectedDatabase(env), /only valid on a preview/);
  }
});
