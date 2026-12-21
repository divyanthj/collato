import nextEnv from "@next/env";
nextEnv.loadEnvConfig(process.cwd());
const args = process.argv.slice(2);
const targetFlag = args.indexOf("--url");
const base = new URL(targetFlag >= 0 ? args[targetFlag + 1] : "http://localhost:3011");
if (!["http:", "https:"].includes(base.protocol) || base.username || base.password) throw new Error("Choose an HTTP(S) application origin.");
if (!process.env.CRON_SECRET) throw new Error("Configure the server-only CRON_SECRET before starting this worker.");
const target = new URL("/api/automation/worker", base.origin);
const once = async () => {
  const response = await fetch(target, { headers: { authorization: `Bearer ${process.env.CRON_SECRET}` }, signal: AbortSignal.timeout(290000) });
  const result = await response.json();
  console.log(JSON.stringify({ at: new Date().toISOString(), status: response.status, ...result }));
  if (!response.ok) throw new Error("The application could not run its automation worker.");
};
if (args.includes("--watch")) {
  console.log(`Processing durable work at ${target.origin} every 30 seconds. Press Ctrl+C to stop.`);
  while (true) { try { await once(); } catch (error) { console.error(error.message); } await new Promise(resolve => setTimeout(resolve, 30000)); }
} else await once();
