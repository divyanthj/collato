import Link from "next/link";
import { auth, signOut } from "@/auth";

export async function SiteNav() {
  const session = await auth();
  return <header className="site-header border-b border-base-300 px-5 sm:px-8">
    <nav className="mx-auto flex h-[76px] max-w-6xl items-center justify-between gap-4" aria-label="Primary navigation">
      <Link href={session?.user ? "/dashboard" : "/"} className="flex items-center gap-2.5" aria-label="Collato home"><span className="brand-mark" aria-hidden="true"><span /><span /><span /></span><span className="font-display text-2xl font-semibold tracking-tight text-neutral">collato<span className="text-primary">.</span></span></Link>
      {session?.user ? <details className="account-menu relative"><summary className="flex cursor-pointer list-none items-center gap-2 rounded-full px-3 py-2 text-sm text-base-content/70"><span className="account-avatar">{(session.user.name || session.user.email || "C").slice(0, 1).toUpperCase()}</span><span className="hidden sm:inline">{(session.user.name || "Account").split(" ")[0]}</span><span aria-hidden="true">⌄</span></summary><div className="simple-panel absolute right-0 top-full z-50 mt-2 w-44 p-2"><Link href="/help" className="block rounded-xl px-3 py-2 text-sm hover:bg-base-200">Help</Link><form action={async () => { "use server"; await signOut({ redirectTo: "/" }); }}><button className="w-full rounded-xl px-3 py-2 text-left text-sm hover:bg-base-200">Sign out</button></form></div></details> : <div className="flex items-center gap-5 text-sm"><Link className="hidden text-base-content/65 sm:inline" href="/#how-it-works">How it works</Link><Link className="text-base-content/65" href="/#pricing">Pricing</Link><Link href="/sign-in?callbackUrl=%2Fdashboard" className="btn btn-primary btn-sm">Sign in <span aria-hidden="true">↗</span></Link></div>}
    </nav>
  </header>;
}
