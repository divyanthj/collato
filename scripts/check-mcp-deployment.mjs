import { checkDeployment } from "../lib/mcp/deployment-check.js";

try {
  const result = await checkDeployment(process.argv[2] || process.env.MCP_BASE_URL);
  for (const { path, error } of result.checks) console.log(error ? `FAIL ${path} — ${error}` : `PASS ${path}`);
  if (!result.ok) process.exitCode = 1;
  else console.log(result.local ? "Local checks passed. A public HTTPS origin is required for ChatGPT." :
    `Discovery passed. Connect ${result.endpoint} with OAuth to test sign-in and tools.`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
