import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { getWorkspaceDetailData } from "@/lib/data";
import { getDatabase } from "@/lib/mongodb";
import { normalizeDateOnly } from "@/lib/evidence-utils";
import { configureReportSchedule } from "@/lib/automation-reports";

const templates = new Set(["default-progress", "collato-monthly-report"]);
export const GET = auth(async request => {
  if (!request.auth?.user?.email) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const data = await getWorkspaceDetailData(new URL(request.url).searchParams.get("workspaceSlug") || "", request.auth.user.email);
  if (!data?.permissions.canManageWorkspaceMembers) return NextResponse.json({ error: "Workspace unavailable" }, { status: 403 });
  const db = await getDatabase();
  const stored = await db.collection("workspace_report_schedules").findOne({ _id: data.workspace.slug });
  return NextResponse.json({ schedule: { cadence: stored?.cadence || "none", nextReportDate: stored?.nextReportDate || "", templateId: stored?.templateId || "default-progress", periodMode: "previous_period", lastReportDate: stored?.lastReportDate || null, lastReportId: stored?.lastReportId || null }, canEdit: true });
});

export const POST = auth(async request => {
  if (!request.auth?.user?.email) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  let input;
  try { input = await request.json(); } catch { return NextResponse.json({ error: "Invalid reporting schedule" }, { status: 400 }); }
  const templateId = input.templateId || "default-progress";
  if (!["none", "weekly", "monthly"].includes(input.cadence) || (input.cadence !== "none" && !normalizeDateOnly(input.nextReportDate)) || !templates.has(templateId) || (input.periodMode && input.periodMode !== "previous_period")) return NextResponse.json({ error: "Choose a valid cadence, template and UTC reporting date." }, { status: 400 });
  const data = await getWorkspaceDetailData(String(input.workspaceSlug || ""), request.auth.user.email);
  if (!data?.permissions.canManageWorkspaceMembers) return NextResponse.json({ error: "Only organization owners can set the reporting schedule" }, { status: 403 });
  try {
    const schedule = await configureReportSchedule({ workspaceSlug: data.workspace.slug, ownerEmail: request.auth.user.email, cadence: input.cadence, nextReportDate: input.nextReportDate, templateId, periodMode: input.periodMode || "previous_period" });
    return NextResponse.json({ success: true, schedule });
  } catch (error) {
    return NextResponse.json({ error: error.status ? error.message : "Could not save the report schedule." }, { status: error.status || 503 });
  }
});
