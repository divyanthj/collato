import { ObjectId } from "mongodb";
import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { getAuthorizedOwnerWorkspace } from "@/lib/data";
import { getDatabase } from "@/lib/mongodb";
import { enqueueAutomationJob, isAutomationId, retryAutomationJob } from "@/lib/automation-jobs";
import { runAutomationWorker } from "@/lib/automation-worker";
import { applyTaskProposal } from "@/lib/automation-tasks";
import { startAutomationInBackground } from "@/lib/automation-background";

export const runtime = "nodejs";
export const maxDuration = 300;
const json = (body, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
const record = item => ({ ...item, _id: undefined, id: String(item._id), createdAt: item.createdAt?.toISOString?.() || item.createdAt, updatedAt: item.updatedAt?.toISOString?.() || item.updatedAt });
const jobView = item => record({ _id: item._id, kind: item.kind, state: item.state, attempts: item.attempts, message: item.kind === "assistant" ? item.payload?.message : "", title: item.kind === "capture" ? "Process a field update" : item.kind === "report" ? "Generate a report draft" : "Owner request", result: item.result, error: item.error, createdAt: item.createdAt, updatedAt: item.updatedAt, availableAt: item.availableAt });

export const GET = auth(async request => {
  const email = request.auth?.user?.email?.trim().toLowerCase();
  if (!email) return json({ error: "Unauthorized" }, 401);
  const workspaceSlug = new URL(request.url).searchParams.get("workspaceSlug") || "";
  if (!await getAuthorizedOwnerWorkspace(workspaceSlug, email, { includePersonal: true })) return json({ error: "Workspace unavailable" }, 403);
  const db = await getDatabase();
  const [jobs, reviews, artifacts, settings] = await Promise.all([
    db.collection("automation_jobs").find({ workspaceSlug }).sort({ createdAt: -1 }).limit(50).toArray(),
    db.collection("automation_reviews").find({ workspaceSlug, state: { $in: ["pending", "applying"] } }).sort({ createdAt: -1 }).limit(50).toArray(),
    db.collection("automation_artifacts").find({ workspaceSlug }).sort({ createdAt: -1 }).limit(30).toArray(),
    db.collection("automation_settings").findOne({ _id: workspaceSlug })
  ]);
  return json({ jobs: jobs.map(jobView), reviews: reviews.map(item => ({ ...record(item), proposed: item.proposal })), artifacts: artifacts.map(record), settings: { enabled: settings?.enabled !== false }, canManage: true });
});

export const POST = auth(async request => {
  const email = request.auth?.user?.email?.trim().toLowerCase();
  if (!email) return json({ error: "Unauthorized" }, 401);
  let input;
  try { input = await request.json(); } catch { return json({ error: "Enter a workspace action." }, 400); }
  const workspaceSlug = typeof input.workspaceSlug === "string" ? input.workspaceSlug : "";
  const workspace = await getAuthorizedOwnerWorkspace(workspaceSlug, email, { includePersonal: true });
  if (!workspace || (workspace.isPersonal && input.action === "ask")) return json({ error: "Only the organization owner can run workspace automation." }, 403);
  const db = await getDatabase();
  try {
    if (input.action === "ask") {
      if (typeof input.message !== "string" || !input.message.trim() || input.message.length > 12000 || !/^[a-zA-Z0-9_-]{16,100}$/.test(input.requestKey || "")) return json({ error: "Enter an instruction of up to 12,000 characters with a valid request key." }, 400);
      const settings = await db.collection("automation_settings").findOne({ _id: workspaceSlug });
      if (settings?.enabled === false) return json({ error: "Resume automation before submitting an instruction." }, 409);
      const job = await enqueueAutomationJob({ workspaceSlug, kind: "assistant", key: `assistant:${email}:${input.requestKey}`, requestedBy: email, payload: { message: input.message.trim() } });
      startAutomationInBackground({ workspaceSlug, jobId: job.id });
      return json({ job: jobView(job) }, 202);
    }
    if (input.action === "run") return json({ result: await runAutomationWorker({ workspaceSlug, limit: 3 }) });
    if (input.action === "retry") {
      if (!isAutomationId(input.jobId)) return json({ error: "Choose a job." }, 400);
      const job = await retryAutomationJob({ workspaceSlug, jobId: input.jobId });
      if (!job) return json({ error: "Only queued, failed, or paused jobs can be retried." }, 409);
      startAutomationInBackground({ workspaceSlug, jobId: String(job._id) });
      return json({ job: jobView(job) });
    }
    if (input.action === "settings") {
      if (typeof input.enabled !== "boolean") return json({ error: "Choose whether automation is enabled." }, 400);
      await db.collection("automation_settings").updateOne({ _id: workspaceSlug }, { $set: { enabled: input.enabled, updatedBy: email, updatedAt: new Date() } }, { upsert: true });
      if (input.enabled) await db.collection("automation_jobs").updateMany({ workspaceSlug, state: "blocked" }, { $set: { state: "queued", attempts: 0, availableAt: new Date(), updatedAt: new Date(), error: null } });
      return json({ settings: { enabled: input.enabled } });
    }
    if (input.action === "review") {
      if (!ObjectId.isValid(input.reviewId) || !["approve", "dismiss"].includes(input.decision) || (input.answer !== undefined && (typeof input.answer !== "string" || input.answer.length > 4000))) return json({ error: "Choose a valid review decision." }, 400);
      const review = await db.collection("automation_reviews").findOne({ _id: new ObjectId(input.reviewId), workspaceSlug });
      if (!review) return json({ error: "Review not found." }, 404);
      if (input.decision === "dismiss") {
        const result = await db.collection("automation_reviews").updateOne({ _id: review._id, workspaceSlug, state: "pending" }, { $set: { state: "dismissed", resolvedBy: email, resolvedAt: new Date() } });
        return result.matchedCount ? json({ success: true }) : json({ error: "This review is already being processed." }, 409);
      }
      const assertOwner = async () => { if (!await getAuthorizedOwnerWorkspace(workspaceSlug, email, { includePersonal: true })) throw Object.assign(new Error("Workspace access changed."), { status: 403 }); };
      if (review.kind === "task_proposal") {
        const result = await applyTaskProposal(review, { ownerEmail: email, answer: input.answer, assertLease: assertOwner });
        return json({ success: true, result });
      }
      if (workspace.isPersonal || review.kind !== "clarification" || !input.answer?.trim()) return json({ error: "Answer the question before continuing." }, 400);
      if (review.state !== "pending") return json({ success: true });
      // The follow-up instruction is durable before closing the question. A
      // retry reuses the same job and cannot submit the action twice.
      const job = await enqueueAutomationJob({ workspaceSlug, kind: "assistant", key: `clarification:${review._id}`, requestedBy: email, payload: { message: `Original owner instruction: ${review.originalInstruction || "Continue the requested work."}\nQuestion: ${review.question}\nOwner clarification: ${input.answer.trim()}` } });
      await db.collection("automation_reviews").updateOne({ _id: review._id, workspaceSlug, state: "pending" }, { $set: { state: "answered", answer: input.answer.trim(), resolvedBy: email, resolvedAt: new Date(), followUpJobId: job.id } });
      startAutomationInBackground({ workspaceSlug, jobId: job.id });
      return json({ success: true, job: jobView(job) });
    }
    return json({ error: "Unknown workspace action." }, 400);
  } catch (error) {
    if ([400, 403, 404, 409].includes(error.status)) return json({ error: error.message }, error.status);
    console.error("Workspace automation action failed", input.action, error.code || "unavailable");
    return json({ error: "This action could not finish. Saved work is retained; please retry." }, 503);
  }
});
