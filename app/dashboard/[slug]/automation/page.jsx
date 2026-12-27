import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { AutomationWorkbench } from "@/components/automation-workbench";
import { WorkspaceSubnav } from "@/components/workspace-subnav";
import { ReportCadence } from "@/components/report-cadence";
import { resolveWorkspaceRouteForUser } from "@/lib/data";

export default async function WorkspaceAutomationPage({ params }) {
  const session = await auth();
  if (!session?.user?.email) redirect("/dashboard");
  const resolution = await resolveWorkspaceRouteForUser(params.slug, session.user.email, session.user.name, { includePersonal: true });
  if (resolution.type !== "workspace") redirect("/dashboard");
  const { workspace, organization, permissions } = resolution.data;
  if (permissions.organizationRole !== "owner") redirect(`/dashboard/${encodeURIComponent(workspace.slug)}/knowledge`);
  if (resolution.canonicalSlug !== params.slug) redirect(`/dashboard/${encodeURIComponent(resolution.canonicalSlug)}/automation`);
  return <main className="mx-auto max-w-5xl px-5 py-8 sm:px-8 sm:py-12">
    <header><p className="text-sm text-base-content/55">{organization.name} / AI workbench</p><h1 className="mt-3 text-3xl font-semibold sm:text-4xl">{workspace.name}</h1><p className="mt-3 max-w-2xl text-sm leading-7 text-base-content/65">{workspace.isPersonal ? "Review proposed changes to your personal board and check which updates have finished processing." : "Your team brings back updates. Review the work Collato does with them, ask for something else, and resolve the details that need your judgment."}</p><WorkspaceSubnav workspaceSlug={workspace.slug} isPersonal={workspace.isPersonal} canManage active="automation" /></header>
    <AutomationWorkbench key={workspace.slug} workspace={workspace} />
    {!workspace.isPersonal && <section className="simple-panel mt-6 p-5 sm:p-6"><h2 className="text-lg font-semibold">Scheduled report drafts</h2><p className="mt-2 text-sm leading-6 text-base-content/65">Generate a draft on a regular schedule. Reports stay inside the workspace until you review or export them.</p><ReportCadence key={workspace.slug} workspaceSlug={workspace.slug} /></section>}
  </main>;
}
