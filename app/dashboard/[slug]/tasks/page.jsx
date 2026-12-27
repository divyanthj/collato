import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { WorkspaceTaskBoard } from "@/components/workspace-task-board";
import { WorkspaceSubnav } from "@/components/workspace-subnav";
import { resolveWorkspaceRouteForUser } from "@/lib/data";
import { getDisplayNameFromEmail } from "@/lib/user-display-name";

export default async function WorkspaceTasksPage({ params }) {
  const session = await auth();
  if (!session?.user?.email) redirect("/dashboard");
  const resolution = await resolveWorkspaceRouteForUser(params.slug, session.user.email, session.user.name, { includePersonal: true });
  if (resolution.type !== "workspace") redirect("/dashboard");
  const { workspace, organization, tasks, permissions } = resolution.data;
  if (permissions.organizationRole !== "owner") redirect(`/dashboard/${encodeURIComponent(workspace.slug)}/knowledge`);
  if (resolution.canonicalSlug !== params.slug) redirect(`/dashboard/${encodeURIComponent(resolution.canonicalSlug)}/tasks`);
  return (
    <main className="mx-auto max-w-6xl px-5 py-8 sm:px-8 sm:py-12">
      <header>
        <p className="text-sm text-base-content/55">{organization.name} / Progress</p>
        <h1 className="mt-3 text-3xl font-semibold sm:text-4xl">{workspace.name}</h1>
        <p className="mt-3 text-sm leading-7 text-base-content/65">
          {workspace.isPersonal
            ? "Your connected assistants and messages can create tasks here. Check Reviews for changes that need your input."
            : "Track tasks created from field updates and make any corrections. Uncertain AI changes wait in the workbench for review."}
        </p>
        <WorkspaceSubnav workspaceSlug={workspace.slug} isPersonal={workspace.isPersonal} canManage active="tasks" />
      </header>
      <div className="mt-7">
        <WorkspaceTaskBoard key={workspace.slug} workspace={workspace} initialTasks={tasks} suggestedTasks={[]}
          currentUserName={getDisplayNameFromEmail(session.user.email, "Owner", session.user.name)} currentUserEmail={session.user.email} />
      </div>
      <p className="mt-4 text-xs text-base-content/60">
        {workspace.isPersonal
          ? "Showing up to 50 recently updated tasks. This board refreshes every 30 seconds while you’re here."
          : `Showing the latest ${tasks.length} tasks available in this view. Reload to pick up new automation results.`}
      </p>
    </main>
  );
}
