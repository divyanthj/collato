import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { WorkspaceProgressReportView } from "@/components/workspace-progress-report";
import { ReportCadence } from "@/components/report-cadence";
import { WorkspaceSubnav } from "@/components/workspace-subnav";
import { resolveWorkspaceRouteForUser } from "@/lib/data";
import { reportTemplateDefinitions } from "@/lib/report-templates";

export default async function WorkspaceReportsPage({ params }) {
  const session = await auth();
  if (!session?.user?.email) redirect("/dashboard");
  const resolution = await resolveWorkspaceRouteForUser(params.slug, session.user.email, session.user.name);
  if (resolution.type !== "workspace") redirect("/dashboard");
  const { workspace, organization, files, updates, tasks, permissions } = resolution.data;
  if (permissions.organizationRole !== "owner") redirect(`/dashboard/${encodeURIComponent(workspace.slug)}/knowledge`);
  if (resolution.canonicalSlug !== params.slug) redirect(`/dashboard/${encodeURIComponent(resolution.canonicalSlug)}/report`);
  const templates = reportTemplateDefinitions.map(({ id, name, description }) => ({ id, name, description }));
  return <main className="mx-auto max-w-6xl px-5 py-8 sm:px-8 sm:py-12"><header><p className="text-sm text-base-content/55">{organization.name} / Reports</p><h1 className="mt-3 text-3xl font-semibold sm:text-4xl">{workspace.name}</h1><p className="mt-3 text-sm leading-7 text-base-content/65">Review scheduled drafts or generate a report for any period. Approval applies to a saved version; exporting remains your choice.</p><WorkspaceSubnav workspaceSlug={workspace.slug} canManage active="report" /></header><section className="simple-panel my-6 p-5"><h2 className="text-lg font-semibold">Automatic drafts</h2><ReportCadence key={workspace.slug} workspaceSlug={workspace.slug} /></section><WorkspaceProgressReportView key={workspace.slug} workspace={{ ...workspace, fileCount: files.length, updateCount: updates.length, taskCount: tasks.length }} templates={templates} isAuthenticated /></main>;
}
