import { NextResponse } from "next/server";
import { get } from "@vercel/blob";
import { auth } from "@/auth";
import { getAuthorizedWorkspaceFileById } from "@/lib/data";
import { getDatabase } from "@/lib/mongodb";

function sanitizeFilename(value) {
  return String(value ?? "file")
    .replace(/[\\/:*?"<>|]+/g, "-")
    .split("").map(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127 ? "-" : character).join("")
    .trim() || "file";
}

export const GET = auth(async (request, context) => {
  if (!request.auth?.user?.email) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const file = await getAuthorizedWorkspaceFileById(context.params.id, request.auth.user.email);
  if (!file) {
    return NextResponse.json({ error: "File not found" }, { status: 404 });
  }

  const shouldDownload = request.nextUrl.searchParams.get("download") === "1";
  const filename = sanitizeFilename(file.fileName);
  const headers = {
    "Content-Disposition": `${shouldDownload ? "attachment" : "inline"}; filename="${filename.replace(/[^\x20-\x7e]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff"
  };
  if (file.storageProvider === "capture") {
    if (!/^[a-f0-9]{64}$/.test(file.captureId) || !Number.isInteger(file.captureImageIndex) || file.captureImageIndex < 0 || file.captureImageIndex > 5) return NextResponse.json({ error: "File not found" }, { status: 404 });
    const db = await getDatabase();
    // Knowledge access is checked above. This additional binding prevents a file
    // record from resolving an original belonging to a different workspace,
    // contributor, or unfinished capture.
    const capture = await db.collection("update_captures").findOne({ _id: file.captureId, committedWorkspaceSlug: file.workspaceSlug, workspaceSlug: file.workspaceSlug, createdBy: file.uploadedBy, status: "saved" });
    const image = capture?.images?.[file.captureImageIndex];
    if (!image || image.type !== file.fileType) return NextResponse.json({ error: "File not found" }, { status: 404 });
    const bytes = Buffer.isBuffer(image.bytes) ? image.bytes : Buffer.from(image.bytes?.buffer || image.bytes || []);
    return new NextResponse(bytes, { status: 200, headers: { ...headers, "Content-Type": image.type } });
  }

  const blobReference = file.blobPathname || file.blobUrl;
  if (!blobReference) {
    return NextResponse.json({ error: "Original blob is not available for this file" }, { status: 404 });
  }

  try {
    const blobResult = await get(blobReference, {
      access: file.blobAccess === "public" ? "public" : "private"
    });

    if (!blobResult || blobResult.statusCode !== 200 || !blobResult.stream) {
      return NextResponse.json({ error: "Could not fetch file content" }, { status: 404 });
    }

    return new NextResponse(blobResult.stream, {
      status: 200,
      headers: {
        "Content-Type": blobResult.blob.contentType || "application/octet-stream",
        ...headers
      }
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not fetch file content";
    return NextResponse.json({ error: message }, { status: 500 });
  }
});
