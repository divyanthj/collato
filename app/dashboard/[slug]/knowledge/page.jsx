import Link from "next/link";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { EvidenceFeed } from "@/components/evidence-feed";
import { WorkspaceMemberManager } from "@/components/workspace-member-manager";
import { WorkspaceDangerZone } from "@/components/workspace-danger-zone";
import { WorkspaceSubnav } from "@/components/workspace-subnav";
import { SharePointImport } from "@/components/sharepoint-import";
import { resolveWorkspaceRouteForUser } from "@/lib/data";

export default async function WorkspaceKnowledgePage({ params }) {
  const session = await auth();
  if (!session?.user?.email) redirect("/dashboard");
  const resolution = await resolveWorkspaceRouteForUser(params.slug, session.user.email, session.user.name, { includePersonal: true });
  if (resolution.type === "organization") redirect(`/dashboard?org=${encodeURIComponent(resolution.organizationSlug)}`);
  if (resolution.type !== "workspace") redirect("/dashboard");
  if (resolution.canonicalSlug !== params.slug) redirect(`/dashboard/${encodeURIComponent(resolution.canonicalSlug)}/knowledge`);
  const { organization, workspace, files, updates, permissions } = resolution.data;
  if (!permissions.canReadKnowledge) redirect("/dashboard");
  return <main className="mx-auto max-w-4xl px-5 py-8 sm:px-8 sm:py-12">
    <header>
      <p className="text-sm text-base-content/55">{organization.name} / Knowledge</p>
      <h1 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">{workspace.name}</h1>
      {workspace.description && <p className="mt-3 max-w-2xl text-sm leading-7 text-base-content/65">{workspace.description}</p>}
      <WorkspaceSubnav workspaceSlug={workspace.slug} isPersonal={workspace.isPersonal} canManage={permissions.organizationRole === "owner"} />
    </header>
    <EvidenceFeed workspace={workspace} files={files} updates={updates} currentUserEmail={session.user.email} canReview={permissions.canReadKnowledge && !workspace.isPersonal} canManageAiPrivacy={permissions.organizationRole === "owner"} />
    {permissions.canManageWorkspaceMembers && <details className="glass-panel mt-6 rounded-2xl p-5">
      <summary className="cursor-pointer text-sm font-medium">Import from SharePoint</summary>
      <SharePointImport workspaceSlug={workspace.slug} />
    </details>}
    {permissions.canManageWorkspaceMembers && <details className="glass-panel mt-4 rounded-2xl p-5">
      <summary className="cursor-pointer text-sm font-medium">People and workspace settings</summary>
      <div className="mt-5"><WorkspaceMemberManager workspace={workspace} canManageMembers organizationMembers={organization.currentMembers ?? organization.members ?? []} /></div>
      <p className="mt-5 text-sm"><Link href={`/dashboard/organization?org=${encodeURIComponent(organization.slug)}`} className="link">Invite people to {organization.name}</Link></p>
      <details className="mt-5 border-t border-base-300 pt-4"><summary className="cursor-pointer text-sm text-error">Delete workspace</summary><WorkspaceDangerZone workspace={workspace} canDeleteWorkspace /></details>
    </details>}
  </main>;
}
