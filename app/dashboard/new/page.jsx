import Link from "next/link";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { CreateWorkspaceForm } from "@/components/create-workspace-form";
import { getWorkspaceDashboardData } from "@/lib/data";

export default async function NewWorkspacePage({ searchParams }) {
  const session = await auth();
  if (!session?.user?.email) redirect("/dashboard");
  const org = typeof searchParams?.org === "string" ? searchParams.org : "";
  const { organization, permissions } = await getWorkspaceDashboardData(session.user.email, session.user.name, org);
  if (!organization || !permissions.canCreateWorkspaces) redirect("/dashboard");
  return <main className="mx-auto max-w-2xl px-5 py-8 sm:px-8 sm:py-12"><Link href={`/dashboard/organization?org=${encodeURIComponent(organization.slug)}`} className="text-sm text-base-content/55 hover:text-primary">← {organization.name}</Link><h1 className="mt-7 text-3xl font-semibold tracking-tight">Create a workspace</h1><p className="mt-3 text-sm leading-7 text-base-content/60">A place for one project or team’s updates.</p><div className="glass-panel mt-7 rounded-2xl p-5 sm:p-7"><CreateWorkspaceForm isAuthenticated canCreateWorkspaces organizationName={organization.name} organizationSlug={organization.slug} /></div></main>;
}
