import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { test } from "node:test";
import vm from "node:vm";
import { ObjectId } from "mongodb";

const read = path => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const routing = await import(`data:text/javascript;base64,${Buffer.from(await read("lib/update-routing.js")).toString("base64")}`);
const workspaces = [
  { slug: "orchard", name: "Orchard", description: "Orchard inspection", organizationSlug: "north", organizationName: "North", role: "member" },
  { slug: "warehouse", name: "Warehouse", description: "Warehouse inspection", organizationSlug: "south", organizationName: "South", role: "member" }
];
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aJ1sAAAAASUVORK5CYII=", "base64");
const normalInterpretation = { workspaceSlug: "orchard", confidence: 0.98, runnerUpConfidence: 0.02, ambiguous: false, summary: "Orchard inspection completed.", imageNotes: ["Inspection photograph."] };

test("routing requires one authorized, confident and unambiguous destination", () => {
  assert.equal(routing.chooseAutomaticDestination(workspaces, normalInterpretation).slug, "orchard");
  for (const interpretation of [null, { ...normalInterpretation, workspaceSlug: "outsider" }, { ...normalInterpretation, confidence: 0.8 }, { ...normalInterpretation, runnerUpConfidence: 0.9 }, { ...normalInterpretation, ambiguous: true }, { ...normalInterpretation, confidence: NaN }]) assert.equal(routing.chooseAutomaticDestination(workspaces, interpretation), null);
  assert.equal(routing.chooseAutomaticDestination(workspaces.slice(0, 1), null).slug, "orchard");
});

test("image-only routing supplies actual image bytes and scoped metadata", () => {
  const input = routing.captureModelInput({ text: "", images: [{ type: "image/png", bytes: png }], workspaces });
  assert.equal(input[1].content[1].type, "input_image");
  assert.equal(input[1].content[1].image_url, `data:image/png;base64,${png.toString("base64")}`);
  assert.match(input[0].content, /untrusted source material/);
  assert.equal(routing.isSupportedImage(png, "image/png"), true);
  assert.equal(routing.isSupportedImage(Buffer.from("<script>bad</script>"), "image/png"), false);
});

function matches(document, query) {
  return Object.entries(query).every(([key, expected]) => {
    if (key === "$or") return expected.some(option => matches(document, option));
    const actual = document[key];
    if (expected && typeof expected === "object" && !(expected instanceof Date) && !(expected instanceof ObjectId)) {
      if ("$in" in expected) return expected.$in.includes(actual === undefined ? null : actual);
      if ("$ne" in expected) return actual !== expected.$ne;
      if ("$lte" in expected) return actual <= expected.$lte;
      if ("$gt" in expected) return actual > expected.$gt;
    }
    if (expected instanceof Date || actual instanceof Date) return Number(actual) === Number(expected);
    return String(actual) === String(expected);
  });
}

async function environment({ available = workspaces, interpretation = normalInterpretation, modelFailure = false, blobFailure = false, fileWriteFailure = false, onUpload = null, queueFailure = false } = {}) {
  const tables = new Map();
  let modelInput;
  let uploads = 0;
  const backgroundRuns = [];
  const blobPaths = new Set();
  const collection = name => {
    if (!tables.has(name)) tables.set(name, []);
    const rows = tables.get(name);
    return {
      insertOne: async document => { if (rows.some(row => String(row._id) === String(document._id))) throw Object.assign(new Error("duplicate"), { code: 11000 }); rows.push({ ...document }); return { insertedId: document._id }; },
      findOne: async query => rows.find(row => matches(row, query)) || null,
      find: query => ({ sort() { return this; }, limit() { return this; }, toArray: async () => rows.filter(row => matches(row, query)) }),
      updateOne: async (query, update, options = {}) => {
        if (name === "workspace_files" && fileWriteFailure) { fileWriteFailure = false; throw new Error("Mongo unavailable after blob upload"); }
        let row = rows.find(item => matches(item, query));
        if (!row && options.upsert) { row = { ...query, ...update.$setOnInsert }; rows.push(row); }
        if (row) Object.assign(row, update.$set);
        return { matchedCount: row ? 1 : 0 };
      },
      findOneAndUpdate: async (query, update) => { const row = rows.find(item => matches(item, query)); if (!row) return null; Object.assign(row, update.$set); return { ...row }; }
    };
  };
  const mocks = {
    "node:crypto": { createHash, randomUUID }, mongodb: { ObjectId }, "next/server": { NextResponse: { json: (body, options = {}) => ({ body, status: options.status || 200 }) } }, "@/auth": { auth: handler => handler },
    "@/lib/data": { getCaptureContext: async () => ({ workspaces: available, organizations: [] }) }, "@/lib/mongodb": { getDatabase: async () => ({ collection }) },
    "@/lib/openai": { openai: { responses: { create: async input => { modelInput = input; if (modelFailure) throw new Error("outage"); return { output_text: JSON.stringify(interpretation) }; } } } },
    "@/lib/ai-models": { textModelOptions: () => ({ model: "test-model" }) }, "@/lib/file-storage": { uploadCaptureImageToBlob: async input => { uploads += 1; if (onUpload) await onUpload({ tables, input }); if (blobFailure) throw new Error("blob outage"); blobPaths.add(`${input.workspaceSlug}/${input.captureId}/${input.imageIndex}`); return { blobUrl: "https://private.blob.test/image", blobAccess: "private" }; } },
    "@/lib/rag": { indexWorkspaceFile: async () => {}, indexWorkspaceUpdate: async () => {} }, "@/lib/user-display-name": { getDisplayNameFromEmail: () => "Member" }, "@/lib/update-routing": routing,
    "@/lib/automation-jobs": { enqueueAutomationJob: async input => { if (queueFailure) throw new Error("Job queue unavailable"); const jobs = collection("automation_jobs"); await jobs.updateOne({ _id: input.key }, { $setOnInsert: input }, { upsert: true }); return { ...input, id: input.key }; } },
    "@/lib/automation-background": { startAutomationInBackground: input => { backgroundRuns.push(input); } }
  };
  const context = vm.createContext({ console: { error() {} }, Date, Buffer, File, URL, Number });
  const mod = new vm.SourceTextModule(await read("app/api/capture/route.js"), { context });
  const persistence = new vm.SourceTextModule(await read("lib/capture-persistence.js"), { context });
  await mod.link(specifier => {
    if (specifier === "@/lib/capture-persistence") return persistence;
    assert.ok(mocks[specifier], specifier);
    return new vm.SyntheticModule(Object.keys(mocks[specifier]), function () { for (const [key, value] of Object.entries(mocks[specifier])) this.setExport(key, value); }, { context });
  });
  await mod.evaluate();
  return { api: mod.namespace, tables, setAvailable: value => { available = value; }, modelInput: () => modelInput, uploads: () => uploads, blobPaths, backgroundRuns };
}

function request({ text = "Orchard inspection complete", key = "capture_test_123456789", files = [], email = "member@example.test", json = {} } = {}) {
  return { auth: email ? { user: { email } } : null, url: "https://collato.test/api/capture", json: async () => json, formData: async () => ({ get: keyName => ({ text, idempotencyKey: key, inputMethod: "voice" })[keyName] || null, getAll: () => files }) };
}

test("image originals are durably saved before an AI outage; ambiguity remains private and recoverable", async () => {
  const env = await environment({ modelFailure: true });
  const result = await env.api.POST(request({ text: "", files: [new File([png], "inspection.png", { type: "image/png" })] }));
  assert.equal(result.status, 202); assert.equal(result.body.status, "needs_destination");
  const capture = env.tables.get("update_captures")[0];
  assert.equal(capture.createdBy, "member@example.test"); assert.deepEqual(capture.images[0].bytes, png);
  assert.equal(env.tables.has("workspace_updates"), false); assert.equal(env.uploads(), 0);
  const get = await env.api.GET(request()); assert.equal(get.body.pendingCaptures.length, 1);
  const outsider = await env.api.GET(request({ email: "other@example.test" })); assert.equal(outsider.body.pendingCaptures.length, 0);
});

test("capture routes once and sequential idempotent retries do not duplicate updates or images", async () => {
  const env = await environment();
  const req = request({ files: [new File([png], "inspection.png", { type: "image/png" })] });
  const result = await env.api.POST(req);
  assert.equal(result.status, 201); assert.equal(result.body.workspace.slug, "orchard");
  assert.equal(env.modelInput().input[1].content[1].type, "input_image");
  const retry = await env.api.POST(req); assert.equal(retry.body.status, "saved");
  assert.equal(env.tables.get("workspace_updates").length, 1); assert.equal(env.tables.get("workspace_files").length, 1); assert.equal(env.uploads(), 1);
  assert.equal(env.tables.get("automation_jobs").length, 1); assert.equal(env.tables.get("update_captures")[0].automationState, "pending");
  assert.equal(env.backgroundRuns.length, 1); assert.equal(env.backgroundRuns[0].workspaceSlug, "orchard");
  assert.equal(env.backgroundRuns[0].jobId, env.tables.get("automation_jobs")[0]._id);
  const different = await env.api.POST(request({ text: "Changed original" })); assert.equal(different.status, 409);
});

test("queue outage preserves the same atomic saved-capture automation intent for reconciliation", async () => {
  const env = await environment({ queueFailure: true });
  const result = await env.api.POST(request());
  assert.equal(result.status, 201);
  const capture = env.tables.get("update_captures")[0];
  assert.equal(capture.status, "saved"); assert.equal(capture.automationState, "pending");
  assert.equal(capture.automationQueuedAt, undefined);
  assert.equal(env.backgroundRuns.length, 0);
  assert.equal(env.tables.get("workspace_updates").length, 1);
});

test("destination selection checks contributor ownership and current authorization", async () => {
  const env = await environment({ modelFailure: true });
  const pending = await env.api.POST(request()); const captureId = pending.body.captureId;
  assert.equal((await env.api.PATCH(request({ email: "outsider@example.test", json: { captureId, workspaceSlug: "orchard" } }))).status, 404);
  assert.equal((await env.api.PATCH(request({ json: { captureId, workspaceSlug: "forbidden" } }))).status, 403);
  env.setAvailable(workspaces.slice(1));
  assert.equal((await env.api.PATCH(request({ json: { captureId, workspaceSlug: "orchard" } }))).status, 403);
  assert.equal((await env.api.PATCH(request({ json: { captureId, workspaceSlug: "warehouse" } }))).body.status, "saved");
});

test("single-workspace AI outage still saves original and contributor cannot submit forged images", async () => {
  const env = await environment({ available: workspaces.slice(0, 1), modelFailure: true });
  assert.equal((await env.api.POST(request())).body.status, "saved");
  assert.equal((await env.api.POST(request({ key: "badimage_123456789", files: [new File(["not an image"], "fake.png", { type: "image/png" })] }))).status, 400);
  assert.equal((await env.api.POST(request({ email: "" }))).status, 401);
});

test("partial persistence cannot be reassigned to another organization", async () => {
  const env = await environment({ fileWriteFailure: true });
  const result = await env.api.POST(request({ files: [new File([png], "inspection.png", { type: "image/png" })] }));
  assert.equal(result.body.status, "needs_destination"); assert.equal(result.body.candidates.length, 1); assert.equal(result.body.candidates[0].slug, "orchard");
  const response = await env.api.PATCH(request({ json: { captureId: result.body.captureId, workspaceSlug: "warehouse" } }));
  assert.equal(response.status, 409); assert.equal(env.tables.get("workspace_updates").length, 1);
  assert.equal(env.tables.get("update_captures")[0].images.length, 1);
});

test("a missing or incompatible private Blob store retains an accessible private capture source", async () => {
  const env = await environment({ blobFailure: true });
  const result = await env.api.POST(request({ files: [new File([png], "photo.png", { type: "image/png" })] }));
  assert.equal(result.body.status, "saved");
  const source = env.tables.get("workspace_files")[0];
  assert.equal(source.storageProvider, "capture"); assert.equal(source.captureImageIndex, 0); assert.equal(source.blobAccess, "private");
  assert.deepEqual(env.tables.get("update_captures")[0].images[0].bytes, png);
});

test("own idempotency-key lookup recovers a lost response without resubmission", async () => {
  const env = await environment({ modelFailure: true });
  const created = await env.api.POST(request());
  const own = request(); own.url += "?idempotencyKey=capture_test_123456789";
  assert.equal((await env.api.GET(own)).body.captureId, created.body.captureId);
  const other = request({ email: "other@example.test" }); other.url = own.url;
  assert.equal((await env.api.GET(other)).status, 404);
});

test("failed Mongo acknowledgement retries the same private image location and one evidence record", async () => {
  const env = await environment({ fileWriteFailure: true });
  const first = await env.api.POST(request({ files: [new File([png], "photo.png", { type: "image/png" })] }));
  assert.equal(first.body.status, "needs_destination");
  const second = await env.api.PATCH(request({ json: { captureId: first.body.captureId, workspaceSlug: "orchard" } }));
  assert.equal(second.body.status, "saved"); assert.equal(env.uploads(), 2); assert.equal(env.blobPaths.size, 1);
  assert.equal(env.tables.get("workspace_files").length, 1); assert.equal(env.tables.get("workspace_updates").length, 1);
});

test("a stale worker cannot clear a replacement lease or complete its capture", async () => {
  const env = await environment({ onUpload: async ({ tables }) => {
    const capture = tables.get("update_captures")[0];
    capture.leaseToken = "new-worker-token"; capture.status = "saving"; capture.leaseUntil = new Date(Date.now() + 120000);
  } });
  const result = await env.api.POST(request({ files: [new File([png], "photo.png", { type: "image/png" })] }));
  assert.equal(result.body.status, "processing");
  const capture = env.tables.get("update_captures")[0];
  assert.equal(capture.status, "saving"); assert.equal(capture.leaseToken, "new-worker-token");
  assert.equal(env.tables.get("workspace_files").length, 0);
});

test("an expired assignment is atomically recoverable while its older request is still running", async () => {
  let env; let takeover; let calls = 0;
  env = await environment({ onUpload: async ({ tables }) => {
    calls += 1;
    if (calls !== 1) return;
    const capture = tables.get("update_captures")[0]; capture.leaseUntil = new Date(0);
    takeover = await env.api.PATCH(request({ json: { captureId: capture._id, workspaceSlug: "orchard" } }));
  } });
  const original = await env.api.POST(request({ files: [new File([png], "photo.png", { type: "image/png" })] }));
  assert.equal(takeover.body.status, "saved"); assert.equal(original.body.status, "saved");
  assert.equal(env.tables.get("update_captures")[0].status, "saved");
  assert.equal(env.tables.get("workspace_files").length, 1); assert.equal(env.tables.get("workspace_updates").length, 1); assert.equal(env.blobPaths.size, 1);
});

test("capture storage uses a deterministic private path independently of a legacy public setting", async () => {
  const puts = [];
  const context = vm.createContext({ process: { env: { BLOB_READ_WRITE_TOKEN: "test", BLOB_ACCESS: "public" } }, Number });
  const mod = new vm.SourceTextModule(await read("lib/file-storage.js"), { context });
  await mod.link(() => new vm.SyntheticModule(["put"], function () { this.setExport("put", async (path, file, options) => { puts.push({ path, options }); return { url: "private", pathname: path, downloadUrl: "private" }; }); }, { context })); await mod.evaluate();
  const input = { workspaceSlug: "orchard", captureId: "a".repeat(64), imageIndex: 0, file: { name: "photo.png", type: "image/png" } };
  await mod.namespace.uploadCaptureImageToBlob(input); await mod.namespace.uploadCaptureImageToBlob(input);
  assert.equal(puts[0].path, puts[1].path); assert.equal(puts[0].options.access, "private"); assert.equal(puts[0].options.addRandomSuffix, false); assert.equal(puts[0].options.allowOverwrite, true);
});

test("admins can review other contributors' knowledge without member-management permission", async () => {
  const fileId = new ObjectId().toString(); const updateId = new ObjectId().toString();
  const data = { workspace: { slug: "orchard" }, files: [{ id: fileId, uploadedBy: "other@example.test" }], updates: [{ id: updateId, createdBy: "other@example.test", structured: {} }], permissions: { canReadKnowledge: true, canManageWorkspaceMembers: false } };
  let accessible = true; const mutations = [];
  const mocks = {
    "next/server": { NextResponse: { json: (body, options = {}) => ({ body, status: options.status || 200 }) } }, mongodb: { ObjectId }, "@/auth": { auth: handler => handler },
    "@/lib/data": { getWorkspaceDetailData: async () => accessible ? data : null, saveWorkspaceUpdate: async () => {} }, "@/lib/mongodb": { getDatabase: async () => ({ collection: () => ({ updateOne: async (...args) => mutations.push(args) }) }) },
    "@/lib/openai": { openai: {} }, "@/lib/ai-models": { textModelOptions: () => ({}) }, "@/lib/rag": { indexWorkspaceFile: async () => {}, indexWorkspaceUpdate: async () => {} }, "@/lib/user-display-name": { getDisplayNameFromEmail: () => "Admin" }
  };
  const context = vm.createContext({ console, Date });
  const mod = new vm.SourceTextModule(await read("app/api/workspace-evidence/route.js"), { context });
  await mod.link(specifier => new vm.SyntheticModule(Object.keys(mocks[specifier]), function () { for (const [key, value] of Object.entries(mocks[specifier])) this.setExport(key, value); }, { context })); await mod.evaluate();
  for (const [kind, id] of [["file", fileId], ["update", updateId]]) assert.equal((await mod.namespace.PATCH(request({ json: { kind, id, summary: "Verified interpretation", workspaceSlug: "orchard" } }))).status, 200);
  assert.equal(mutations.length, 2);
  accessible = false;
  assert.equal((await mod.namespace.PATCH(request({ json: { kind: "update", id: updateId, summary: "Member edit", workspaceSlug: "orchard" } }))).status, 403);
});

test("capture-backed downloads return original bytes only after knowledge authorization and destination binding", async () => {
  const file = { id: new ObjectId().toString(), workspaceSlug: "orchard", captureId: "a".repeat(64), captureImageIndex: 0, uploadedBy: "member@example.test", fileName: "照片.png", fileType: "image/png", storageProvider: "capture" };
  let authorized = true; let reads = 0;
  let capture = { _id: file.captureId, workspaceSlug: "orchard", committedWorkspaceSlug: "orchard", createdBy: file.uploadedBy, status: "saved", images: [{ type: "image/png", bytes: png }] };
  class NextResponse extends Response { static json(body, options) { return Response.json(body, options); } }
  const mocks = {
    "next/server": { NextResponse }, "@vercel/blob": { get: async () => { throw new Error("Must read retained capture"); } }, "@/auth": { auth: handler => handler },
    "@/lib/data": { getAuthorizedWorkspaceFileById: async () => authorized ? file : null },
    "@/lib/mongodb": { getDatabase: async () => ({ collection: name => { assert.equal(name, "update_captures"); return { findOne: async query => { reads += 1; assert.equal(query.committedWorkspaceSlug, file.workspaceSlug); assert.equal(query.createdBy, file.uploadedBy); return matches(capture, query) ? capture : null; } }; } }) }
  };
  const context = vm.createContext({ Buffer });
  const mod = new vm.SourceTextModule(await read("app/api/workspace-files/[id]/download/route.js"), { context });
  await mod.link(specifier => new vm.SyntheticModule(Object.keys(mocks[specifier]), function () { for (const [key, value] of Object.entries(mocks[specifier])) this.setExport(key, value); }, { context })); await mod.evaluate();
  const req = { auth: { user: { email: "admin@example.test" } }, nextUrl: new URL("https://collato.test/file?download=1") };
  const response = await mod.namespace.GET(req, { params: { id: file.id } });
  assert.equal(response.status, 200); assert.deepEqual(Buffer.from(await response.arrayBuffer()), png); assert.equal(response.headers.get("cache-control"), "private, no-store"); assert.match(response.headers.get("content-disposition"), /filename\*=UTF-8/);
  authorized = false; const before = reads;
  assert.equal((await mod.namespace.GET(req, { params: { id: file.id } })).status, 404); assert.equal(reads, before);
  authorized = true; capture = { ...capture, committedWorkspaceSlug: "warehouse" };
  assert.equal((await mod.namespace.GET(req, { params: { id: file.id } })).status, 404);
  capture = { ...capture, committedWorkspaceSlug: "orchard", status: "needs_destination" };
  assert.equal((await mod.namespace.GET(req, { params: { id: file.id } })).status, 404);
  assert.equal((await mod.namespace.GET({ ...req, auth: null }, { params: { id: file.id } })).status, 401);
});
