import Link from "next/link";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { Connections } from "@/components/connections";
import { getDatabase } from "@/lib/mongodb";
import { connectionStatus } from "@/lib/channels/links";
import { listAssistants } from "@/lib/mcp/connections";
import { mcpOrigin } from "@/lib/mcp/oauth";

export const dynamic = "force-dynamic";
export const metadata = { title: "Connections · Collato" };

export default async function ConnectionsPage() {
  const user = (await auth())?.user;
  if (!user?.id || !user.email) redirect("/sign-in?callbackUrl=%2Fdashboard%2Fconnections");
  const db = await getDatabase();
  const [channels, assistants] = await Promise.all([connectionStatus(db, user), listAssistants(db, user)]);
  let endpoint = "";
  try { endpoint = mcpOrigin({ url: process.env.AUTH_URL }) + "/api/mcp"; } catch { /* No public endpoint configured. */ }
  return (
    <main className="mx-auto max-w-3xl px-5 pb-20 pt-7 sm:px-8 sm:pt-10">
      <Link href="/dashboard" className="text-sm font-medium text-primary">← Dashboard</Link>
      <h1 className="mt-6 text-3xl font-semibold tracking-tight sm:text-4xl">Connections</h1>
      <p className="mt-3 max-w-xl text-base leading-6 text-base-content/75">
        Keep one personal board across chats. Assistants with personal read access can see updates from your other connections and imports.
      </p>
      <Connections channels={channels} assistants={assistants} endpoint={endpoint} account={user.id} />
      <section className="mt-8 border-t border-base-300 pt-6">
        <h2 className="text-lg font-semibold">Past conversations</h2>
        <p className="mt-2 text-sm text-base-content/70">Choose which messages to add to your timeline. Your current tasks stay as they are.</p>
        <Link href="/dashboard/import" className="mt-3 inline-block text-sm font-semibold text-primary hover:underline">Import history →</Link>
      </section>
    </main>
  );
}
