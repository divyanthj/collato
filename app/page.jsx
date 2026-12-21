import Link from "next/link";
import { auth } from "@/auth";
import appConfig from "@/config/app";
import { PricingSection } from "@/components/pricing-section";

const capabilities = [
  { id: "reports", title: "Reports", icon: "report", description: "Turn field updates into clear summaries of what happened, what changed, and what needs attention.", status: "Scheduled drafts", kind: "available", today: "Choose a weekly or monthly cadence. Collato generates source-linked drafts for owner review, with approval and PDF / Word export." },
  { id: "knowledge", title: "Knowledge base", icon: "knowledge", description: "Let everyday updates build your team’s memory. Keep the original words and photos behind every interpretation.", status: "Available today", kind: "available", today: "Voice and photo updates are saved, organized by workspace, and searchable by owners and admins. Uncertain destinations need one quick confirmation." },
  { id: "questions", title: "Questions", icon: "question", description: "Ask what is happening, what is blocked, or what changed. Get answers grounded in the information your team brought back.", status: "Evidence Q&A", kind: "available", today: "Owners can ask grounded questions in the workbench. Missing task details become concise review questions instead of guessed changes." },
  { id: "progress", title: "Progress", icon: "progress", description: "Jira-like tickets that emerge from field updates and stay current as the work moves forward.", status: "Automatic ticket updates", kind: "available", today: "Clear field updates create or update workspace tickets. Uncertain changes wait for owner review; the Progress view shows statuses, assignees, and due dates." },
  { id: "anything", title: "Anything else? Ask the AI.", icon: "spark", description: "Tell Collato what you need from your field data: a checklist, a briefing, an action plan, or a structured output.", status: "Workspace actions", kind: "available", today: "Owners can create saved outputs, knowledge notes, report drafts, schedules, and ticket changes. Actions stay inside the chosen workspace." }
];

function CapabilityIcon({ name }) {
  const paths = {
    report: <><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" /><path d="M14 3v6h6M8 13h8M8 17h5" /></>,
    knowledge: <><path d="M12 5c-3-2-6-2-9-1v15c3-1 6-1 9 1 3-2 6-2 9-1V4c-3-1-6-1-9 1zM12 5v15" /></>,
    question: <><path d="M21 11a8 8 0 0 1-8 8H7l-4 3V11a9 9 0 0 1 18 0Z" /><path d="M9.5 8a2.5 2.5 0 0 1 5 0c0 2-2.5 2-2.5 4M12 15h.01" /></>,
    progress: <><rect x="3" y="4" width="18" height="17" rx="3" /><path d="m7 9 1.5 1.5L11 8M14 9h3M7 15h3M14 15h3" /></>,
    spark: <><path d="m12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5zM20 3v4M18 5h4" /></>
  };
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">{paths[name]}</svg>;
}

function FieldUpdateIllustration() {
  return <div className="field-illustration" aria-label="Illustration of the product vision, not a live product result">
    <div className="field-example-top"><span className="field-live-dot" /> FROM THE FIELD <span className="ml-auto font-normal tracking-normal">A sample update</span></div>
    <div className="field-recording-card">
      <div className="flex items-center gap-3"><span className="field-mic" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><rect x="9" y="3" width="6" height="12" rx="3" /><path d="M6 11v1a6 6 0 0 0 12 0v-1M12 18v3M9 21h6" /></svg></span><div><span className="block text-sm font-semibold">Just a normal update.</span><span className="text-xs text-base-content/55">On site. In their own words.</span></div></div>
      <p className="mt-6 text-[1.25rem] leading-relaxed tracking-tight text-neutral">“East wing inspection’s done. The second floor is waiting on a pump delivery. I’ve added the photos.”</p>
      <div className="field-wave" aria-hidden="true">{[10,18,26,14,34,22,38,17,29,14,25,36,19,28,15,23,12,20,10].map((height,index) => <span key={index} style={{height}} />)}</div>
      <p className="text-xs text-base-content/50">One voice update. A couple of photos.</p>
    </div>
    <div className="field-connection" aria-hidden="true"><span />↓<span /></div>
    <div className="field-output-card"><div className="mb-4 flex items-center justify-between gap-3"><span className="text-xs font-semibold uppercase tracking-widest text-primary">One update. Useful everywhere.</span><span className="field-vision-label">The vision</span></div><div className="grid grid-cols-2 gap-2">{capabilities.slice(0,4).map(item => <div key={item.id} className="field-output-item"><CapabilityIcon name={item.icon} /><span>{item.title}</span></div>)}</div></div>
    <p className="mt-4 text-center text-xs leading-5 text-base-content/55">Illustrative workflow. See current availability below.</p>
  </div>;
}

export default async function HomePage() {
  const session = await auth();
  return <main className="field-landing">
    <section className="field-hero mx-auto grid max-w-6xl items-center gap-12 px-6 py-12 sm:py-20 lg:grid-cols-[1.15fr_.85fr] lg:gap-14 lg:px-8">
      <div>
        <p className="section-kicker">Our goal for field operations</p>
        <h1 className="field-headline mt-6 font-semibold text-neutral">Cut your operational expenses by <span className="text-primary">90%.</span></h1>
        <p className="mt-6 max-w-lg text-base leading-8 text-base-content/75">For teams constantly gathering data from the field. Your team speaks updates. The vision is to turn them into reports, answers, knowledge, and progress automatically.</p>
        <div className="mt-7 flex flex-wrap items-center gap-4"><Link href="/dashboard" className="btn btn-primary px-6">{session?.user ? "Give an update" : "Start with a voice update"} <span aria-hidden="true">↗</span></Link><a href="#how-it-works" className="text-sm font-semibold text-primary underline decoration-primary/30 underline-offset-4">How it works ↓</a></div>
        <p className="mt-5 max-w-lg text-xs leading-6 text-base-content/65">90% is our product goal for reporting and coordination overhead. Customer savings have not yet been measured.</p>
      </div>
      <FieldUpdateIllustration />
    </section>

    <section className="mx-auto max-w-6xl px-6 pb-14 lg:px-8" aria-label="Built for field teams"><div className="field-team-strip"><p className="text-sm font-medium text-neutral">Made for work that happens out there.</p><div className="flex flex-wrap gap-x-6 gap-y-2 text-xs text-base-content/65"><span>Site teams</span><span>Inspections</span><span>Field service</span><span>Multi-location operations</span></div></div></section>

    <section id="how-it-works" className="mx-auto max-w-6xl scroll-mt-8 px-6 pb-20 lg:px-8">
      <div className="grid gap-8 border-t border-base-300 pt-12 lg:grid-cols-[.8fr_1.2fr] lg:gap-14">
        <div><p className="section-kicker">How it works</p><h2 className="mt-4 text-4xl font-semibold leading-tight text-neutral sm:text-5xl">Speak.<br />Done.</h2><p className="mt-5 max-w-xs text-sm leading-7 text-base-content/65">No wikis, no writeups, no organizational homework.</p></div>
        <ol className="space-y-8"><li className="flex gap-5"><span className="field-step-number">01</span><div><span className="field-capability-status available">Available today</span><h3 className="mt-3 text-xl font-semibold leading-snug text-neutral sm:text-2xl">Your team member casually speaks updates on the app.</h3><p className="mt-3 text-sm leading-7 text-base-content/65">After a visit, between jobs, or at the end of a shift. Add photos when words aren’t enough. Collato saves the update in the right workspace, asking only when it’s unsure.</p></div></li><li className="flex gap-5"><span className="field-step-number">02</span><div><span className="field-capability-status vision">Connected automation</span><h3 className="mt-3 text-xl font-semibold leading-snug text-neutral sm:text-2xl">Everything else gets automatically done.</h3><p className="mt-3 text-sm leading-7 text-base-content/65">Updates build shared knowledge and can create or update tickets. Scheduled reports arrive as drafts. When a detail is uncertain, the owner gets a question.</p></div></li></ol>
      </div>
    </section>

    <section id="capabilities" className="field-capabilities scroll-mt-8 border-y border-base-300 py-14 sm:py-20">
      <div className="mx-auto max-w-6xl px-6 lg:px-8"><div className="max-w-2xl"><p className="section-kicker">Less admin. More useful work.</p><h2 className="mt-4 text-3xl font-semibold leading-tight text-neutral sm:text-4xl">What is “everything else”?</h2><p className="mt-4 text-sm leading-7 text-base-content/70">One stream of field updates. Five ways to put it to work. These capabilities come together in the owner’s workbench, while field members keep the simple capture screen.</p></div>
        <div className="mt-9 grid gap-4 md:grid-cols-2 lg:grid-cols-3">{capabilities.map(item => <article key={item.id} id={`capability-${item.id}`} className={`field-capability-card ${item.id === "anything" ? "lg:col-span-2" : ""}`}><div className="flex items-center justify-between gap-3"><span className="field-capability-icon"><CapabilityIcon name={item.icon} /></span><span className={`field-capability-status ${item.kind}`}>{item.status}</span></div><h3 className="mt-6 text-2xl font-semibold text-neutral">{item.title}</h3><p className="mt-3 text-sm leading-7 text-base-content/75">{item.description}</p><div className="mt-6 border-t border-base-300 pt-4"><p className="text-[11px] font-semibold uppercase tracking-widest text-primary/75">Where it stands</p><p className="mt-2 text-xs leading-6 text-base-content/65">{item.today}</p></div></article>)}</div>
      </div>
    </section>

    <section className="mx-auto max-w-6xl px-6 py-16 lg:px-8"><div className="grid items-center gap-8 lg:grid-cols-[1.15fr_.85fr]"><div><p className="section-kicker">Bring back the update. Leave the paperwork.</p><h2 className="mt-5 text-3xl font-semibold leading-tight text-neutral sm:text-4xl">No wikis.<br />No writeups.<br />No organizational homework.</h2><p className="mt-6 max-w-md text-sm leading-7 text-base-content/65">Start with the part that already works: everyday updates becoming shared knowledge. Build a habit your team can actually keep.</p></div><div className="field-closing-card"><p className="text-sm text-base-content/65">Your team has work to do.</p><p className="mt-4 text-5xl font-semibold tracking-tight text-primary">Speak. Done.</p><Link href="/dashboard" className="btn btn-primary mt-8">{session?.user ? "Give an update" : "Get your team started"} <span aria-hidden="true">↗</span></Link></div></div></section>
    <PricingSection pricing={appConfig.pricing} isAuthenticated={Boolean(session?.user)} />
    <footer className="mx-auto flex max-w-6xl flex-wrap justify-between gap-6 border-t border-base-300 px-6 py-8 text-xs text-base-content/60"><span>© {new Date().getFullYear()} Collato · Speak. Done.</span><div className="flex flex-wrap gap-5"><Link href="/help">Help</Link><Link href="/contact">Contact</Link><Link href="/tos">Terms</Link><Link href="/privacy-policy">Privacy</Link></div></footer>
  </main>;
}
