import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { getAuthorizedOwnerWorkspace } from "@/lib/data";
import { generateWorkspaceReport } from "@/lib/report-generation";

export const runtime = "nodejs";
export const maxDuration = 120;
export const POST = auth(async request => {
  const email = request.auth?.user?.email;
  if (!email) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  let input;
  try { input = await request.json(); } catch { return NextResponse.json({ error: "Invalid report request" }, { status: 400 }); }
  const workspaceSlug = String(input.workspaceSlug || "");
  if (!workspaceSlug) return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
  if (!await getAuthorizedOwnerWorkspace(workspaceSlug, email)) return NextResponse.json({ error: "You do not have access to this workspace" }, { status: 403 });
  try {
    const report = await generateWorkspaceReport({ workspaceSlug, userEmail: email, templateId: String(input.templateId || "default-progress"), periodStart: input.periodStart, periodEnd: input.periodEnd, reportDate: input.reportDate, clarificationAnswers: input.clarificationAnswers });
    return NextResponse.json(report);
  } catch (error) {
    console.error("Workspace report generation failed", error.status || "unavailable");
    const status = [400, 403, 404, 502].includes(error.status) ? error.status : 503;
    return NextResponse.json({ error: status === 503 ? "Could not generate the report. Please try again." : error.message }, { status });
  }
});
