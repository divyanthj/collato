import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { runAutomationWorker } from "@/lib/automation-worker";

export const runtime = "nodejs";
export const maxDuration = 300;
export async function GET(request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: "The automation worker requires CRON_SECRET." }, { status: 503 });
  const expected = Buffer.from(`Bearer ${secret}`), received = Buffer.from(request.headers.get("authorization") || "");
  if (received.length !== expected.length || !timingSafeEqual(received, expected)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try { return NextResponse.json(await runAutomationWorker(), { headers: { "Cache-Control": "private, no-store" } }); }
  catch { return NextResponse.json({ error: "Automation worker unavailable; queued work is retained." }, { status: 503 }); }
}
export const POST = GET;
