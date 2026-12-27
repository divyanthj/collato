import { createHash } from "node:crypto";
import { ObjectId } from "mongodb";
import { enqueueAutomationJob } from "@/lib/automation-jobs";
import { startAutomationInBackground } from "@/lib/automation-background";

// Browser and ChatGPT submissions have different routing and retry lifecycles,
// but store the same evidence and enqueue exactly the same board automation.
export function captureDocument(capture, workspace) {
  const body = capture.text || "Image update";
  return {
    _id: new ObjectId(createHash("sha256").update(`${capture._id}:update`).digest("hex").slice(0, 24)),
    workspaceSlug: workspace.slug, workspaceName: workspace.name, organizationSlug: workspace.organizationSlug,
    channel: "Update", inputMethod: capture.inputMethod, body,
    createdBy: capture.createdBy, createdByName: capture.createdByName, createdAt: capture.createdAt,
    aiPrivate: false, captureId: capture._id, reviewState: "needs_review", actionItemStates: {},
    structured: {
      summary: String(capture.interpretation?.summary || body).slice(0, 4000),
      keyPoints: [], actionItems: [],
      knowledgeContribution: "Original update retained. AI interpretation awaits review."
    }
  };
}

export async function queueSavedCapture(db, capture) {
  const { _id: captureId, workspaceSlug, createdBy: requestedBy } = capture;
  try {
    const job = await enqueueAutomationJob({ workspaceSlug, kind: "capture", key: `capture:${captureId}`, payload: { captureId }, requestedBy });
    startAutomationInBackground({ workspaceSlug, jobId: job.id });
    await db.collection("update_captures").updateOne({ _id: captureId, workspaceSlug, automationState: "pending" }, { $set: { automationQueuedAt: new Date() } });
  } catch {
    // status=saved retains the durable outbox marker for worker reconciliation.
    console.error("Capture automation enqueue deferred; pending marker retained");
  }
}
