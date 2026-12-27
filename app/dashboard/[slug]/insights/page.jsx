import { notFound, redirect } from "next/navigation";
import { auth } from "@/auth";
import { findPersonalWorkspace } from "@/lib/mcp/personal";
import { getDatabase } from "@/lib/mongodb";
import { getDashboard } from "@/lib/mcp/dashboard";
import { dashboardDocument } from "@/lib/mcp/dashboard-widget";
import { WorkspaceSubnav } from "@/components/workspace-subnav";
import { PersonalInsights } from "@/components/personal-insights";

export const dynamic = "force-dynamic";

export default async function InsightsPage({ params, searchParams }) {
  const email = (await auth())?.user?.email?.trim().toLowerCase();
  if (!email) redirect("/sign-in?callbackUrl=" + encodeURIComponent(`/dashboard/${params.slug}/insights`));
  const workspace = await findPersonalWorkspace(email);
  if (!workspace || workspace.slug !== params.slug) notFound();
  const view = ["calendar", "trends"].includes(searchParams?.view) ? searchParams.view : "timeline";
  const data = await getDashboard(await getDatabase(), workspace.slug, email, { view });
  const html = dashboardDocument().replace("<head>", `<head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">`);
  return (
    <main className="mx-auto max-w-4xl px-4 py-7 sm:px-8 sm:py-10">
      <header>
        <p className="text-sm text-base-content/60">Only you / Insights</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">{workspace.name}</h1>
        <WorkspaceSubnav workspaceSlug={workspace.slug} isPersonal active="insights" />
      </header>
      <PersonalInsights documentHtml={html} data={data} />
    </main>
  );
}
