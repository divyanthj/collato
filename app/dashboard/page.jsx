import Link from "next/link";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { AccessGateway } from "@/components/access-gateway";
import { ClientEventTracker } from "@/components/client-event-tracker";
import { CaptureHome } from "@/components/capture-home";
import { InviteInbox } from "@/components/invite-inbox";
import { AlertBanner } from "@/components/alert-banner";
import { assertUserCanCreateOrganization } from "@/lib/billing";
import { createOrganization, getCaptureContext, getWorkspaceDashboardData } from "@/lib/data";
import { findPersonalWorkspace } from "@/lib/mcp/personal";
import { getDisplayNameFromEmail } from "@/lib/user-display-name";

const param = value => typeof value === "string" ? value : "";

export default async function DashboardPage({ searchParams }) {
  const session = await auth();
  if (!session?.user?.email) redirect("/sign-in?callbackUrl=%2Fdashboard");
  let checkoutError = "";
  let createdSlug = "";
  if (param(searchParams?.postCheckoutCreateOrg) === "1") {
    try {
      await assertUserCanCreateOrganization(session.user.email);
      const created = await createOrganization({ name: param(searchParams?.postCheckoutOrgName) || "My organization", ownerName: session.user.name || "Owner", ownerEmail: session.user.email });
      createdSlug = created.slug;
    } catch (error) {
      if (error.message !== "You already own an organization") checkoutError = "We couldn’t finish creating your organization. Please try again.";
    }
    if (createdSlug) redirect(`/dashboard/organization?org=${encodeURIComponent(createdSlug)}`);
  }
  const [context, personal, dashboard] = await Promise.all([
    getCaptureContext(session.user.email),
    findPersonalWorkspace(session.user.email),
    getWorkspaceDashboardData(session.user.email, session.user.name, param(searchParams?.org))
  ]);
  const { accessGate, pendingOrganizationInvites = [], pendingWorkspaceInvites = [] } = dashboard;
  const ownerOrganizations = context.organizations.filter(org => org.role === "owner");
  const knowledgeWorkspaces = context.workspaces.filter(workspace => workspace.canReadKnowledge);
  const displayName = getDisplayNameFromEmail(session.user.email, "there", session.user.name);
  const knowledgeView = param(searchParams?.view) === "knowledge" && (Boolean(personal) || knowledgeWorkspaces.length > 0);
  const teamSetup = accessGate && <AccessGateway displayName={displayName} suggestedOrganizationName={accessGate.suggestedOrganizationName} hasOwnedOrganization={accessGate.hasOwnedOrganization} accessibleOrganizations={accessGate.accessibleOrganizations || []} pendingOrganizationInvites={[]} pendingWorkspaceInvites={[]} requiresCheckout={Boolean(accessGate.requiresCheckout)} billingStatus={accessGate.billingStatus || null} />;

  return <main className="simple-home mx-auto max-w-5xl px-5 pb-16 pt-8 sm:px-8">
    <ClientEventTracker goalName="auth_success" metadata={{ source: "dashboard_session" }} oncePerSessionKey={`auth_success:${session.user.email}`} />
    {checkoutError && <AlertBanner tone="error">{checkoutError}</AlertBanner>}
    {param(searchParams?.inviteAccepted) === "1" && <p className="notice-success mb-4">You’re in. You can start giving updates.</p>}
    {(pendingOrganizationInvites.length > 0 || pendingWorkspaceInvites.length > 0) && <details className="simple-panel mb-6 p-5" open={!context.workspaces.length}>
      <summary className="cursor-pointer font-semibold">You have an invitation <span className="ml-2 text-sm font-normal text-base-content/60">{pendingOrganizationInvites.length + pendingWorkspaceInvites.length} pending</span></summary>
      <div className="mt-4"><InviteInbox organizationInvites={pendingOrganizationInvites} workspaceInvites={pendingWorkspaceInvites} title="Join your team" description="Accept your invitation to start giving updates." /></div>
    </details>}
    <nav aria-label="Personal data" className="mb-5 flex flex-wrap items-center justify-end gap-x-5 gap-y-2 text-sm font-medium text-primary">
      <Link href="/dashboard/import" className="hover:underline">Import history</Link>
      <Link href="/dashboard/connections" className="hover:underline">Connections</Link>
    </nav>
    {personal && <section className="simple-panel mb-6 flex flex-wrap items-center justify-between gap-4 p-5 sm:p-6">
      <div>
        <p className="section-kicker">Only you</p>
        <h2 className="mt-2 text-xl font-semibold">{personal.name}</h2>
        <p className="mt-1 text-sm text-base-content/65">Updates saved to this board stay separate from your team.</p>
      </div>
      <div className="flex flex-wrap items-center gap-4">
        <Link href={`/dashboard/${personal.slug}/knowledge`} className="text-sm font-medium text-primary">Updates</Link>
        <Link href={`/dashboard/${personal.slug}/insights`} className="text-sm font-medium text-primary">Insights</Link>
        <Link href={`/dashboard/${personal.slug}/tasks`} className="btn btn-primary btn-sm">Open board</Link>
      </div>
    </section>}
    {knowledgeView ? knowledgeWorkspaces.length > 0 && <div className="mb-8 flex items-center justify-between gap-4"><h1 className="text-3xl font-semibold">Your knowledge bases</h1><Link href="/dashboard" className="btn btn-primary btn-sm">Give an update</Link></div> : context.workspaces.length > 0 ? <CaptureHome displayName={displayName} workspaces={context.workspaces} /> : context.organizations.length > 0 ? <section className="simple-panel mx-auto max-w-xl px-6 py-16 text-center">
      <div className="section-kicker">Almost ready</div><h1 className="mt-3 text-3xl font-semibold">A place for your team’s updates.</h1>
      <p className="mt-4 text-base-content/65">{ownerOrganizations.length ? "Create your first workspace, then invite your team to start sharing." : "Your owner needs to add you to a workspace before you can give updates."}</p>
      {ownerOrganizations.length > 0 && <Link className="btn btn-primary mt-6" href={`/dashboard/new?org=${encodeURIComponent(ownerOrganizations[0].slug)}`}>Create a workspace</Link>}
    </section> : personal ? <details className="mt-8 border-t border-base-300 pt-6">
      <summary className="cursor-pointer text-sm font-medium">Set up a team</summary>{teamSetup}
    </details> : teamSetup}

    {(ownerOrganizations.length > 0 || knowledgeWorkspaces.length > 0) && <section className={`management-shelf ${knowledgeView ? "" : "mt-12 border-t border-base-300 pt-7"}`}>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3"><h2 className="text-sm font-semibold">Your team spaces</h2>{ownerOrganizations.length > 0 && <Link href={`/dashboard/organization?org=${encodeURIComponent(ownerOrganizations[0].slug)}`} className="text-sm font-medium text-primary">Manage organization <span aria-hidden="true">↗</span></Link>}</div>
      <div className="grid gap-3 sm:grid-cols-2">{knowledgeWorkspaces.map(workspace => <Link className="workspace-tile simple-panel flex items-center justify-between gap-4 p-5" key={workspace.slug} href={`/dashboard/${workspace.slug}/knowledge`}>
        <div className="min-w-0"><p className="truncate text-xs text-base-content/55">{workspace.organizationName}</p><h3 className="mt-1 truncate font-semibold">{workspace.name}</h3><p className="mt-2 text-xs text-primary">Open knowledge base</p></div><span className="text-xl text-primary" aria-hidden="true">↗</span>
      </Link>)}</div>
      {ownerOrganizations.length > 1 && <div className="mt-4 flex flex-wrap gap-4">{ownerOrganizations.slice(1).map(org => <Link key={org.slug} href={`/dashboard/organization?org=${encodeURIComponent(org.slug)}`} className="text-sm text-primary">Manage {org.name} ↗</Link>)}</div>}
    </section>}
  </main>;
}
