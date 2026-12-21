import { createHash, randomUUID } from "node:crypto";
import { ObjectId } from "mongodb";
import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { getCaptureContext } from "@/lib/data";
import { getDatabase } from "@/lib/mongodb";
import { openai } from "@/lib/openai";
import { textModelOptions } from "@/lib/ai-models";
import { uploadCaptureImageToBlob } from "@/lib/file-storage";
import { indexWorkspaceFile, indexWorkspaceUpdate } from "@/lib/rag";
import { getDisplayNameFromEmail } from "@/lib/user-display-name";
import { CAPTURE_LIMITS, safeWorkspaceChoices, chooseAutomaticDestination, isSupportedImage, captureModelInput, captureInterpretationSchema } from "@/lib/update-routing";
import { enqueueAutomationJob } from "@/lib/automation-jobs";
import { startAutomationInBackground } from "@/lib/automation-background";

export const runtime = "nodejs";
export const maxDuration = 300;
const hash = value => createHash("sha256").update(value).digest("hex");
const json = (body, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
const normalizeEmail = value => String(value || "").trim().toLowerCase();
const bytesFromStoredImage = image => Buffer.isBuffer(image.bytes) ? image.bytes : Buffer.from(image.bytes?.buffer || image.bytes || []);
const safeId = id => typeof id === "string" && /^[a-f0-9]{64}$/.test(id);
const leaseExpired = capture => !capture.leaseUntil || new Date(capture.leaseUntil) <= new Date();

function responseFor(capture, workspaces) {
  if (capture.status === "saved") {
    const workspace = workspaces.find(item => item.slug === capture.workspaceSlug);
    // A retry must not disclose the old destination after membership is removed.
    return workspace ? { status: "saved", captureId: capture._id, workspace: safeWorkspaceChoices([workspace])[0] } : { status: "saved", captureId: capture._id, workspace: null };
  }
  const choices = capture.committedWorkspaceSlug ? workspaces.filter(item => item.slug === capture.committedWorkspaceSlug) : workspaces;
  return { status: capture.status === "needs_destination" || leaseExpired(capture) ? "needs_destination" : "processing", captureId: capture._id, candidates: safeWorkspaceChoices(choices) };
}

async function assignCapture(capture, workspace, email) {
  if (capture.committedWorkspaceSlug && capture.committedWorkspaceSlug !== workspace.slug) return capture;
  const db = await getDatabase();
  const captures = db.collection("update_captures");
  const now = new Date();
  const leaseToken = randomUUID();
  // The destination is pinned by this same atomic claim. Two concurrent choices
  // cannot switch the destination while an earlier request is persisting files.
  const claimed = await captures.findOneAndUpdate({ _id: capture._id, createdBy: email, committedWorkspaceSlug: { $in: [null, workspace.slug] }, $or: [{ status: "needs_destination" }, { status: { $in: ["routing", "saving"] }, leaseUntil: { $lte: now } }] }, { $set: { status: "saving", workspaceSlug: workspace.slug, committedWorkspaceSlug: workspace.slug, leaseToken, leaseUntil: new Date(Date.now() + 120000), updatedAt: now } }, { returnDocument: "after" });
  if (!claimed) {
    const current = await captures.findOne({ _id: capture._id, createdBy: email });
    return current || capture;
  }
  const leaseFilter = { _id: capture._id, createdBy: email, status: "saving", leaseToken };
  async function retainLease() {
    const result = await captures.updateOne({ ...leaseFilter, leaseUntil: { $gt: new Date() } }, { $set: { leaseUntil: new Date(Date.now() + 120000), updatedAt: new Date() } });
    if (!result.matchedCount) throw new Error("Capture lease was taken over by another request.");
  }
  try {
    // Authorization is checked again after acquiring the persistence lease.
    const fresh = await getCaptureContext(email);
    if (!fresh.workspaces.some(item => item.slug === workspace.slug)) throw new Error("Destination is no longer available. Choose another workspace.");
    const interpretation = claimed.interpretation || {};
    const updateId = new ObjectId(hash(`${capture._id}:update`).slice(0, 24));
    const body = claimed.text || "Image update";
    const update = { _id: updateId, workspaceSlug: workspace.slug, workspaceName: workspace.name, organizationSlug: workspace.organizationSlug, channel: "Update", inputMethod: claimed.inputMethod, body, createdBy: email, createdByName: claimed.createdByName, createdAt: claimed.createdAt, aiPrivate: false, captureId: capture._id, reviewState: "needs_review", actionItemStates: {}, structured: { summary: String(interpretation.summary || body).slice(0, 4000), keyPoints: [], actionItems: [], knowledgeContribution: "Original update retained. AI interpretation awaits review." } };
    // Deterministic IDs and upserts prevent duplicate evidence after a retry or
    // a process interruption between individual attachments.
    // Once any workspace evidence exists, retries must finish in that same
    // destination. They cannot duplicate or move a partial update across orgs.
    await retainLease();
    await db.collection("workspace_updates").updateOne({ _id: updateId }, { $setOnInsert: update }, { upsert: true });
    for (let index = 0; index < claimed.images.length; index += 1) {
      const image = claimed.images[index];
      const fileId = new ObjectId(hash(`${capture._id}:image:${index}`).slice(0, 24));
      const previous = await db.collection("workspace_files").findOne({ _id: fileId });
      if (previous) continue;
      await retainLease();
      const file = new File([bytesFromStoredImage(image)], image.name, { type: image.type });
      let storage;
      try { storage = await uploadCaptureImageToBlob({ workspaceSlug: workspace.slug, captureId: capture._id, imageIndex: index, file }); }
      catch {
        // The original is already durable in Mongo. Existing installations may
        // have no private Blob store; serve this source through the same guarded
        // file-download endpoint rather than publishing it or losing the image.
        storage = { storageProvider: "capture", blobAccess: "private" };
        console.error("Private capture image storage unavailable; using retained original");
      }
      const note = String(interpretation.imageNotes?.[index] || "Image retained. Automatic interpretation is unavailable; inspect the original.").slice(0, 12000);
      const record = { _id: fileId, workspaceSlug: workspace.slug, workspaceName: workspace.name, organizationSlug: workspace.organizationSlug, fileName: image.name, fileType: image.type, sizeLabel: `${file.size} B`, knowledgeText: note, extractedText: interpretation.imageNotes?.[index] ? note : "", manualNotes: claimed.text, extractionStatus: interpretation.imageNotes?.[index] ? "ai_extracted" : "unsupported", extractionSummary: "Image submitted with a field update.", reviewState: "needs_review", aiPrivate: false, uploadedBy: email, createdAt: claimed.createdAt, captureId: capture._id, captureImageIndex: index, ...storage };
      await retainLease();
      await db.collection("workspace_files").updateOne({ _id: fileId }, { $setOnInsert: record }, { upsert: true });
      try { await indexWorkspaceFile({ ...record, id: String(fileId) }); } catch { console.error("Capture image indexing unavailable"); }
    }
    try { await indexWorkspaceUpdate({ ...update, id: String(updateId) }); } catch { console.error("Capture update indexing unavailable"); }
    await retainLease();
    const complete = await captures.updateOne(leaseFilter, { $set: { status: "saved", savedAt: new Date(), updatedAt: new Date(), leaseUntil: null, leaseToken: null, automationState: "pending" } });
    if (!complete.matchedCount) return await captures.findOne({ _id: capture._id, createdBy: email });
    try {
      const job = await enqueueAutomationJob({ workspaceSlug: workspace.slug, kind: "capture", key: `capture:${capture._id}`, payload: { captureId: capture._id }, requestedBy: email });
      startAutomationInBackground({ workspaceSlug: workspace.slug, jobId: job.id });
      await captures.updateOne({ _id: capture._id, workspaceSlug: workspace.slug, automationState: "pending" }, { $set: { automationQueuedAt: new Date() } });
    } catch {
      // The marker is part of the same durable write as status=saved. Worker
      // reconciliation recovers the outbox even when queue insertion fails.
      console.error("Capture automation enqueue deferred; pending marker retained");
    }
    return { ...claimed, status: "saved", workspaceSlug: workspace.slug };
  } catch (error) {
    // Raw text and all image bytes remain in the contributor's pending capture.
    await captures.updateOne(leaseFilter, { $set: { status: "needs_destination", leaseUntil: null, leaseToken: null, updatedAt: new Date() } });
    console.error("Capture assignment could not finish", error?.status || "unavailable");
    return await captures.findOne({ _id: capture._id, createdBy: email });
  }
}

export const GET = auth(async request => {
  const email = normalizeEmail(request.auth?.user?.email);
  if (!email) return json({ error: "Unauthorized" }, 401);
  const context = await getCaptureContext(email);
  const db = await getDatabase();
  const parameters = new URL(request.url).searchParams;
  const requestedKey = parameters.get("idempotencyKey");
  if (requestedKey !== null && !/^[a-zA-Z0-9_-]{16,100}$/.test(requestedKey)) return json({ error: "Capture not found" }, 404);
  const captureId = parameters.get("captureId") || (requestedKey ? hash(`${email}:${requestedKey}`) : "");
  if (captureId) {
    if (!safeId(captureId)) return json({ error: "Capture not found" }, 404);
    const capture = await db.collection("update_captures").findOne({ _id: captureId, createdBy: email });
    return capture ? json(responseFor(capture, context.workspaces)) : json({ error: "Capture not found" }, 404);
  }
  const captures = await db.collection("update_captures").find({ createdBy: email, status: { $ne: "saved" } }, { projection: { images: 0, interpretation: 0, fingerprint: 0 } }).sort({ createdAt: -1 }).limit(20).toArray();
  return json({ ...context, pendingCaptures: captures.map(capture => ({ id: capture._id, text: capture.text, imageCount: capture.imageCount, createdAt: capture.createdAt, ...responseFor(capture, context.workspaces) })) });
});

export const POST = auth(async request => {
  const email = normalizeEmail(request.auth?.user?.email);
  if (!email) return json({ error: "Unauthorized" }, 401);
  try {
    const context = await getCaptureContext(email);
    if (!context.workspaces.length) return json({ error: "You need an active workspace invitation and organization subscription before sending an update." }, 403);
    const form = await request.formData();
    const text = String(form.get("text") || "").trim();
    const key = String(form.get("idempotencyKey") || "");
    if (!/^[a-zA-Z0-9_-]{16,100}$/.test(key)) return json({ error: "A valid update key is required." }, 400);
    const files = form.getAll("files");
    if (text.length > CAPTURE_LIMITS.text || files.length > CAPTURE_LIMITS.images || (!text && !files.length)) return json({ error: "Add a voice update or up to six images." }, 400);
    if (files.some(file => !(file instanceof File)) || files.reduce((sum, file) => sum + file.size, 0) > CAPTURE_LIMITS.imageBytes) return json({ error: "Images must total 3 MB or less." }, 400);
    const images = [];
    for (const file of files) {
      const bytes = Buffer.from(await file.arrayBuffer());
      if (!isSupportedImage(bytes, file.type)) return json({ error: "Use JPEG, PNG, WebP, or GIF images." }, 400);
      images.push({ name: String(file.name || "image").replace(/[\\/:*?"<>|]/g, "-").slice(0, 180), type: file.type, bytes });
    }
    const id = hash(`${email}:${key}`);
    const fingerprint = hash(JSON.stringify({ text, images: images.map(image => ({ name: image.name, type: image.type, hash: hash(image.bytes) })) }));
    const db = await getDatabase();
    const collection = db.collection("update_captures");
    const createdAt = new Date();
    const capture = { _id: id, createdBy: email, createdByName: getDisplayNameFromEmail(email, "Teammate", request.auth.user.name), text, images, imageCount: images.length, inputMethod: form.get("inputMethod") === "voice" ? "voice" : "typed", fingerprint, status: "routing", createdAt, updatedAt: createdAt, leaseUntil: new Date(Date.now() + 120000) };
    try { await collection.insertOne(capture); }
    catch (error) {
      if (error.code !== 11000) throw error;
      const existing = await collection.findOne({ _id: id, createdBy: email });
      if (!existing || existing.fingerprint !== fingerprint) return json({ error: "This update key was already used. Start a new update." }, 409);
      return json(responseFor(existing, context.workspaces));
    }
    let interpretation = null;
    try {
      const response = await openai.responses.create({ ...textModelOptions(), input: captureModelInput({ text, images, workspaces: context.workspaces }), text: { format: { type: "json_schema", name: "capture_destination", strict: true, schema: captureInterpretationSchema } }, max_output_tokens: 3000 });
      interpretation = JSON.parse(response.output_text);
    } catch { console.error("Capture interpretation unavailable; original retained"); }
    const interpreted = await collection.updateOne({ _id: id, createdBy: email, status: "routing", leaseUntil: capture.leaseUntil }, { $set: { interpretation, status: "needs_destination", leaseUntil: null, updatedAt: new Date() } });
    if (!interpreted.matchedCount) return json(responseFor(await collection.findOne({ _id: id, createdBy: email }), context.workspaces));
    const ready = { ...capture, interpretation, status: "needs_destination", leaseUntil: null };
    const destination = chooseAutomaticDestination(context.workspaces, interpretation);
    if (!destination) return json(responseFor(ready, context.workspaces), 202);
    const saved = await assignCapture(ready, destination, email);
    return json(responseFor(saved, context.workspaces), saved.status === "saved" ? 201 : 202);
  } catch (error) {
    console.error("Capture submission failed", error?.status || "unavailable");
    return json({ error: "We could not finish sending your update. Keep this screen open and try again." }, 503);
  }
});

export const PATCH = auth(async request => {
  const email = normalizeEmail(request.auth?.user?.email);
  if (!email) return json({ error: "Unauthorized" }, 401);
  let input;
  try { input = await request.json(); } catch { return json({ error: "Choose a workspace." }, 400); }
  if (!safeId(input.captureId)) return json({ error: "Capture not found" }, 404);
  const context = await getCaptureContext(email);
  const workspace = context.workspaces.find(item => item.slug === input.workspaceSlug);
  if (!workspace) return json({ error: "This workspace is unavailable." }, 403);
  const db = await getDatabase();
  const capture = await db.collection("update_captures").findOne({ _id: input.captureId, createdBy: email });
  if (!capture) return json({ error: "Capture not found" }, 404);
  if (capture.status === "saved") return json(responseFor(capture, context.workspaces));
  if (capture.committedWorkspaceSlug && capture.committedWorkspaceSlug !== workspace.slug) return json({ error: "This update is already being saved to another workspace. Retry its original destination.", ...responseFor(capture, context.workspaces) }, 409);
  const saved = await assignCapture(capture, workspace, email);
  return json(responseFor(saved, context.workspaces), saved.status === "saved" ? 200 : 202);
});
