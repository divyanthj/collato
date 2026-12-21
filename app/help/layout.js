import Link from "next/link";

export const metadata = { title: "Help | Collato.io", description: "How to share voice updates and photos, manage your team, and use Collato’s knowledge base." };

export default function HelpLayout({ children }) {
  return <main className="mx-auto max-w-3xl px-5 py-10 sm:px-8 sm:py-14"><header><p className="section-kicker">A little help</p><h1 className="mt-4 text-3xl font-semibold tracking-tight sm:text-4xl">Share an update.<br />We’ll find its place.</h1><p className="mt-4 text-sm leading-7 text-base-content/60">Collato brings your team’s voice updates and photos into the right workspace.</p><div className="mt-5 flex gap-3"><Link href="/dashboard" className="btn btn-primary btn-sm">Open Collato</Link><Link href="/contact" className="btn btn-ghost btn-sm">Contact us</Link></div></header><div className="mt-9 space-y-5">{children}</div></main>;
}
