import Link from "next/link";

export function WorkspaceSubnav({ workspaceSlug, canManage = false, isPersonal = false, active = "knowledge" }) {
  if (!workspaceSlug) return null;
  const base = `/dashboard/${encodeURIComponent(workspaceSlug)}`;
  const links = [{ label: "Knowledge", section: "knowledge", href: `${base}/knowledge` }];
  if (isPersonal) {
    links[0].label = "Updates";
    links.push(
      { label: "Insights", section: "insights", href: `${base}/insights` },
      { label: "Board", section: "tasks", href: `${base}/tasks` },
      { label: "Reviews", section: "automation", href: `${base}/automation` }
    );
  } else if (canManage) links.push(
    { label: "AI workbench", section: "automation", href: `${base}/automation` },
    { label: "Progress", section: "tasks", href: `${base}/tasks` },
    { label: "Reports", section: "report", href: `${base}/report` }
  );
  return <nav aria-label="Workspace" className="mt-6 flex flex-wrap items-center gap-x-1 gap-y-2 border-b border-base-300 pb-4">
    {links.map(link => <Link key={link.section} href={link.href} aria-current={active === link.section ? "page" : undefined} className={`rounded-xl px-3 py-2 text-sm font-medium ${active === link.section ? "bg-base-200 text-primary" : "text-base-content/65 hover:bg-base-200"}`}>{link.label}</Link>)}
    {!isPersonal && <Link href="/dashboard" className="btn btn-primary btn-sm ml-auto">Give an update</Link>}
    <Link href="/dashboard?view=knowledge" className="w-full pt-1 text-xs text-base-content/50 sm:ml-3 sm:w-auto sm:pt-0">All workspaces</Link>
  </nav>;
}
