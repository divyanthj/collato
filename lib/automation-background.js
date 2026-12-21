import { waitUntil } from "@vercel/functions";
import { runAutomationWorker } from "@/lib/automation-worker";

// On Vercel the official request context retains this work after the response.
// Local Node also executes the promise; the durable queue is the source of truth
// if either process stops. Cron repairs and retries unfinished work.
export function startAutomationInBackground({ workspaceSlug, jobId }) {
  const work = runAutomationWorker({ workspaceSlug, jobId, limit: 1, includeScheduling: false }).catch(() => { console.error("Immediate automation deferred to the durable worker."); });
  waitUntil(work);
}
