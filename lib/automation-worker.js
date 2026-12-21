import { getDatabase } from "@/lib/mongodb";
import { getAutomationScope } from "@/lib/automation-context";
import { AUTOMATION_LIMITS, claimAutomationJob, retainAutomationLease, finishAutomationJob, failAutomationJob, reconcileCaptureJobs, isWorkspaceAutomationEnabled, claimWorkspaceAutomationLease, retainWorkspaceAutomationLease, releaseWorkspaceAutomationLease, deferAutomationJob } from "@/lib/automation-jobs";
import { processCaptureAutomation } from "@/lib/automation-tasks";
import { processReportAutomation, scheduleDueReports } from "@/lib/automation-reports";
import { executeAssistantJob } from "@/lib/ai-harness";

export async function runAutomationWorker({ workspaceSlug, jobId, limit = AUTOMATION_LIMITS.maxJobsPerRun, includeScheduling = true } = {}) {
  const started = Date.now();
  const db = await getDatabase();
  const counts = { succeeded: 0, failed: 0, processed: 0, reconciled: 0 };
  // A process killed on its final attempt cannot strand a job as "running".
  await db.collection("automation_jobs").updateMany({ ...(workspaceSlug ? { workspaceSlug } : {}), state: "running", attempts: { $gte: AUTOMATION_LIMITS.attempts }, leaseUntil: { $lte: new Date() } }, { $set: { state: "failed", leaseToken: null, leaseUntil: null, error: "The last worker stopped. An owner can retry this job.", updatedAt: new Date() } });
  counts.reconciled = await reconcileCaptureJobs({ workspaceSlug });
  if (includeScheduling) counts.schedules = await scheduleDueReports({ limit: 25, workspaceSlug });
  for (let index = 0; index < Math.min(10, Math.max(1, limit)); index += 1) {
    if (Date.now() - started > 210000) break;
    const job = await claimAutomationJob({ workspaceSlug, jobId });
    if (!job) break;
    if (!await claimWorkspaceAutomationLease(job)) { await deferAutomationJob(job); continue; }
    counts.processed += 1;
    const assertLease = async () => {
      await retainAutomationLease(job);
      await retainWorkspaceAutomationLease(job);
      if (!await isWorkspaceAutomationEnabled(job.workspaceSlug)) throw Object.assign(new Error("Automation paused."), { code: "AUTOMATION_PAUSED" });
      await getAutomationScope(job);
    };
    const timer = setInterval(() => { void Promise.all([retainAutomationLease(job), retainWorkspaceAutomationLease(job)]).catch(() => {}); }, 30000);
    try {
      await assertLease();
      let result;
      if (job.kind === "capture") result = await processCaptureAutomation(job, { assertLease });
      else if (job.kind === "report") result = await processReportAutomation(job, { assertLease });
      else if (job.kind === "assistant") result = await executeAssistantJob(job, { assertLease });
      else throw Object.assign(new Error("Unknown automation job."), { status: 400 });
      await finishAutomationJob(job, result);
      if (job.kind === "capture") await db.collection("update_captures").updateOne({ _id: job.payload.captureId, workspaceSlug: job.workspaceSlug }, { $set: { automationState: "completed", automationCompletedAt: new Date() } });
      counts.succeeded += 1;
    } catch (error) {
      await failAutomationJob(job, error);
      counts.failed += 1;
      console.error("Workspace automation could not finish", job.kind, error.code || error.status || "unavailable");
    } finally { clearInterval(timer); await releaseWorkspaceAutomationLease(job); }
    if (jobId) break;
  }
  return counts;
}
