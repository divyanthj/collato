import { createHash } from "node:crypto";
import { ObjectId } from "mongodb";
import { getCaptureContext } from "@/lib/data";
import { getDatabase } from "@/lib/mongodb";
import { getDisplayNameFromEmail } from "@/lib/user-display-name";
import { CAPTURE_LIMITS } from "@/lib/update-routing";
import { captureDocument, queueSavedCapture } from "@/lib/capture-persistence";
import { automationJobId, publishMcpCapture } from "@/lib/automation-jobs";
import { clearWorkspaceChunksForSource } from "@/lib/rag";

const hash = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const failure = (status, publicMessage) => Object.assign(new Error(publicMessage), { status, publicMessage });
const changed = () => failure(409, "The update has changed. Read its latest revision before making another correction.");

export function recordUpdate(input) {
  return save(input, false);
}

export function correctUpdate(input) {
  return save(input, true);
}

async function save({ email, workspace, text, requestId, updateId, expectedRevision, eventDate, source = "ChatGPT", historical = false }, correcting) {
  const actor = typeof email === "string" ? email.trim().toLowerCase() : "";
  if (!actor || !workspace?.isPersonal || !workspace.slug) throw failure(403, "A private personal board is required.");
  if (typeof requestId !== "string" || !/^[A-Za-z0-9_.:-]{1,100}$/.test(requestId)) throw failure(400, "A valid request ID is required.");
  if (typeof text !== "string" || !text.trim() || text.length > CAPTURE_LIMITS.text) throw failure(400, "Provide one non-empty update within the text limit.");
  if (correcting && (typeof updateId !== "string" || !/^[a-f0-9]{24}$/i.test(updateId) ||
      !Number.isSafeInteger(expectedRevision) || expectedRevision < 1)) {
    throw failure(400, "Provide a valid update ID and revision.");
  }
  const context = await getCaptureContext(actor, { includePersonal: true });
  const destination = context.workspaces.find(item => item.isPersonal && item.slug === workspace.slug && item.organizationSlug === workspace.organizationSlug);
  if (!destination) throw failure(403, "This workspace is unavailable.");
  const db = await getDatabase();
  const captures = db.collection("update_captures");
  const updates = db.collection("workspace_updates");
  const visible = { workspaceSlug: destination.slug, createdBy: actor, inputMethod: { $in: ["chatgpt", "personal"] }, aiPrivate: { $ne: true } };
  const previous = correcting ? await updates.findOne({ ...visible, _id: new ObjectId(updateId), mcpRevision: { $gte: 1 } }) : null;
  if (correcting && !previous) throw failure(404, "Your personal update was not found in this workspace.");
  // Keep the original source and historical-only behavior on every correction.
  const mcpSource = previous ? previous.mcpSource || "ChatGPT" : source;
  const mcpHistorical = previous ? Boolean(previous.mcpHistorical) : historical;
  const binding = { workspaceSlug: destination.slug, createdBy: actor,
    inputMethod: previous?.inputMethod || (mcpSource === "ChatGPT" ? "chatgpt" : "personal") };
  const id = hash(["mcp", actor, requestId]);
  const mcpDate = eventDate || previous?.mcpDate;
  const fingerprint = hash([destination.slug, previous ? String(previous._id) : null, text.trim(), expectedRevision ?? null, ...(correcting && eventDate ? [eventDate] : [])]);
  const now = new Date();
  // Pin the first revision seen by this request. A retry may repair a partial
  // save but cannot replay a correction over a more recent user edit.
  let staged = {
    _id: id, ...binding, mcpSource, mcpHistorical, committedWorkspaceSlug: destination.slug, createdByName: getDisplayNameFromEmail(actor),
    status: "staged", fingerprint, text: text.trim(), images: [], imageCount: 0,
    createdAt: previous?.createdAt || now, updatedAt: now, mcpRevision: previous ? previous.mcpRevision + 1 : 1,
    ...(mcpDate && { mcpDate }),
    ...(previous ? { sourceUpdateId: String(previous._id), replacesCaptureId: previous.captureId } : {})
  };
  let replayed = false;
  if (previous && expectedRevision !== previous.mcpRevision) {
    // The client may have lost the acknowledgement for this exact request.
    staged = await captures.findOne({ _id: id, ...binding, fingerprint });
    if (!staged) throw changed();
    replayed = true;
  } else {
    try { await captures.insertOne(staged); }
    catch (error) {
      if (error.code !== 11000) throw error;
      // Daily deduplication spans the personal assistants. A retry keeps
      // the first assistant's provenance, even if the second uses a new client.
      staged = await captures.findOne({ _id: id, ...binding, inputMethod: visible.inputMethod, fingerprint });
      // Supplying today explicitly on a retry of a default-dated save is
      // equivalent. Changing the day on an existing occurrence key is not.
      if (!staged || (!correcting && eventDate && eventDate !== (staged.mcpDate || staged.createdAt.toISOString().slice(0, 10)))) {
        throw failure(409, "The request ID was already used for another update.");
      }
      replayed = true;
    }
  }

  const doc = captureDocument(staged, destination);
  const _id = previous?._id || doc._id;
  if (staged.status === "staged") {
    const fields = { mcpSource: staged.mcpSource || "ChatGPT", mcpHistorical: Boolean(staged.mcpHistorical), ...(staged.mcpDate && { mcpDate: staged.mcpDate }), mcpRevision: staged.mcpRevision, mcpPending: true, updatedAt: staged.updatedAt };
    if (previous) {
      // Preserve the update ID, original date, creator, privacy controls and
      // references on existing tickets. The prior raw source remains auditable.
      await updates.updateOne({ ...visible, _id, captureId: staged.replacesCaptureId, mcpRevision: staged.mcpRevision - 1 }, {
        $set: { ...fields, captureId: id, body: doc.body, structured: doc.structured, reviewState: doc.reviewState, actionItemStates: {} },
        $unset: { mcpEvents: "", mcpEventsRevision: "" }
      });
    } else {
      await updates.updateOne({ _id }, { $setOnInsert: { ...doc, ...fields } }, { upsert: true });
    }
  }
  const current = await updates.findOne({ ...visible, _id });
  if (!current) throw failure(404, "Your personal update was not found in this workspace.");
  if (current.captureId !== id && staged.status !== "saved") {
    if (current.mcpRevision === staged.mcpRevision) {
      // A competing edit won this revision. Keep only a request tombstone.
      await captures.updateOne({ _id: id, ...binding, status: "staged" }, { $set: { status: "conflict" }, $unset: { text: "" } });
    }
    throw changed();
  }
  if (current.captureId === id && current.mcpPending) {
    if (previous) {
      await clearWorkspaceChunksForSource({ sourceType: "update", sourceId: String(_id) });
      await db.collection("automation_reviews").updateMany(
        { workspaceSlug: destination.slug, captureId: staged.replacesCaptureId, state: "pending" },
        { $set: { state: "superseded", resolvedAt: new Date() } }
      );
    }
    if (await publishMcpCapture(db, current)) await queueSavedCapture(db, staged);
  }
  const job = await db.collection("automation_jobs").findOne({
    _id: automationJobId(destination.slug, "capture", `capture:${current.captureId}`), workspaceSlug: destination.slug
  }, { projection: { state: 1 } });
  return {
    status: "saved", updateId: String(_id), revision: current.mcpRevision,
    ...(current.mcpRevision !== staged.mcpRevision && { submittedRevision: staged.mcpRevision }),
    captureId: current.captureId, automationState: job?.state || "pending", replayed
  };
}
