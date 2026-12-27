import Link from "next/link";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { HistoryImport } from "@/components/history-import";

export const dynamic = "force-dynamic";
export const metadata = { title: "Import history · Collato" };

export default async function ImportPage() {
  const { user } = await auth() || {};
  if (!user?.id || !user.email) redirect("/sign-in?callbackUrl=%2Fdashboard%2Fimport");

  return (
    <main className="mx-auto max-w-3xl px-5 pb-20 pt-7 sm:px-8 sm:pt-10">
      <Link href="/dashboard" className="text-sm font-medium text-primary">← Dashboard</Link>
      <h1 className="mt-6 text-3xl font-semibold sm:text-4xl">Import history</h1>
      <p className="mt-3 max-w-xl text-base leading-6 text-base-content/75">
        Bring past updates into your personal timeline and charts. Your current tasks and team spaces stay unchanged.
      </p>
      <HistoryImport account={user.id} />
    </main>
  );
}
