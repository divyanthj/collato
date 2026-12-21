import Link from "next/link";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { OrganizationBillingManager } from "@/components/organization-billing-manager";
import { OrganizationMemberManager } from "@/components/organization-member-manager";
import { OrganizationSwitcher } from "@/components/organization-switcher";
import { getBillingStatusForOrganization } from "@/lib/billing";
import { getOwnedOrganizationSettings, getWorkspaceDashboardData } from "@/lib/data";

export default async function OrganizationSettingsPage({ searchParams }) {
  const session = await auth();
  if (!session?.user?.email) redirect("/dashboard");
  const org = typeof searchParams?.org === "string" ? searchParams.org : "";
  const dashboard = await getWorkspaceDashboardData(session.user.email, session.user.name, org);
  let { organization, organizations, workspaces, permissions } = dashboard;
  let billingOnly = false;
  // Owners must still reach billing when a requested organization has expired,
  // even if the regular dashboard falls back to another active organization.
  if (org && organization?.slug !== org) {
    const requested = await getOwnedOrganizationSettings(org, session.user.email);
    if (requested) {
      organization = requested;
      workspaces = [];
      billingOnly = true;
      permissions = { organizationRole: "owner", canManageOrganizationMembers: true };
      organizations = organizations.some(item => item.slug === requested.slug) ? organizations : [...organizations, { slug: requested.slug, name: requested.name, role: "owner" }];
    }
  }
  if (!organization || permissions.organizationRole !== "owner") redirect("/dashboard?view=knowledge");
  const billingStatus = await getBillingStatusForOrganization(organization);
  const orgQuery = `?org=${encodeURIComponent(organization.slug)}`;
  return <main className="mx-auto max-w-4xl px-5 py-8 sm:px-8 sm:py-12">
    <header><Link href="/dashboard" className="text-sm text-base-content/55 hover:text-primary">← Back to updates</Link><div className="mt-6 flex flex-wrap items-start justify-between gap-4"><div><p className="text-sm text-base-content/55">Your organization</p><h1 className="mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">{organization.name}</h1></div>{organizations.filter(item => item.role === "owner").length > 1 && <OrganizationSwitcher organizations={organizations.filter(item => item.role === "owner")} selectedOrganizationSlug={organization.slug} />}</div></header>
    <section className="glass-panel mt-8 rounded-2xl p-5 sm:p-7"><div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-xl font-semibold">Workspaces</h2>{!billingOnly && <Link href={`/dashboard/new${orgQuery}`} className="btn btn-primary btn-sm">Create workspace</Link>}</div>
      <div className="mt-5 divide-y divide-base-300">{workspaces.map(workspace => <Link key={workspace.slug} className="group flex items-center justify-between gap-4 py-4" href={`/dashboard/${encodeURIComponent(workspace.slug)}/knowledge`}><div className="min-w-0"><h3 className="font-medium group-hover:text-primary">{workspace.name}</h3>{workspace.description && <p className="mt-1 text-sm leading-6 text-base-content/55">{workspace.description}</p>}<p className="mt-2 text-xs text-base-content/45">{workspace.memberCount ?? workspace.currentMembers?.length ?? workspace.members?.length ?? 0} people</p></div><span aria-hidden="true" className="text-base-content/45">→</span></Link>)}{!workspaces.length && <p className="py-6 text-sm leading-7 text-base-content/60">{billingOnly ? "Restore the organization’s plan below to access its workspaces again." : "Create a workspace for each project or team. Collato will place their updates automatically."}</p>}</div>
    </section>
    <div className="glass-panel mt-5 rounded-2xl p-5 sm:p-7"><OrganizationMemberManager organization={organization} canManageMembers={permissions.canManageOrganizationMembers} organizationRole={permissions.organizationRole} /></div>
    <details id="billing" open={billingOnly || undefined} className="glass-panel mt-5 rounded-2xl p-5 sm:p-7"><summary className="cursor-pointer text-sm font-medium">Plan and billing</summary><div className="mt-5"><OrganizationBillingManager organizationSlug={organization.slug} initialBillingStatus={billingStatus} /></div></details>
  </main>;
}
