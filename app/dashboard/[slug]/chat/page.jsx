import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { WorkspaceChat } from "@/components/workspace-chat";
import { WorkspaceSubnav } from "@/components/workspace-subnav";
import { getWorkspaceChatHistory, resolveWorkspaceRouteForUser } from "@/lib/data";

export default async function WorkspaceChatPage({ params }) {
  const session = await auth();
  if (!session?.user?.email) redirect("/dashboard");
  const resolution = await resolveWorkspaceRouteForUser(params.slug, session.user.email, session.user.name);
  if (resolution.type !== "workspace") redirect("/dashboard");
  const { workspace, organization, permissions } = resolution.data;
  if (permissions.organizationRole !== "owner") redirect(`/dashboard/${encodeURIComponent(workspace.slug)}/knowledge`);
  if (resolution.canonicalSlug !== params.slug) redirect(`/dashboard/${encodeURIComponent(resolution.canonicalSlug)}/chat`);
  const messages = await getWorkspaceChatHistory(workspace.slug, session.user.email);
  return <main className="mx-auto max-w-5xl px-5 py-8 sm:px-8 sm:py-12"><header><p className="text-sm text-base-content/55">{organization.name} / Questions</p><h1 className="mt-3 text-3xl font-semibold">Ask about {workspace.name}</h1><p className="mt-3 text-sm leading-7 text-base-content/65">Answers grounded in this workspace’s evidence. For actions, use the AI workbench.</p><WorkspaceSubnav workspaceSlug={workspace.slug} canManage active="automation" /></header><div className="mt-7"><WorkspaceChat key={workspace.slug} workspaces={[workspace]} initialMessages={messages} isAuthenticated /></div></main>;
}
