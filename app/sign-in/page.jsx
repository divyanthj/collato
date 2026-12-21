import Link from "next/link";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { AuthEntryPanel } from "@/components/auth-entry-panel";
import { GoogleSignInButton } from "@/components/google-sign-in-button";

function safeCallback(value) {
  const callback = Array.isArray(value) ? value[0] : value;
  if (typeof callback !== "string" || !callback) return "/dashboard?authSuccess=1";
  if (callback.startsWith("/") && !callback.startsWith("//")) return callback;
  try { const url = new URL(callback); return `${url.pathname}${url.search}${url.hash}` || "/dashboard?authSuccess=1"; }
  catch { return "/dashboard?authSuccess=1"; }
}

export default async function SignInPage({ searchParams }) {
  const session = await auth();
  const callbackUrl = safeCallback(searchParams?.callbackUrl);
  if (session?.user) redirect(callbackUrl);
  return <main className="mx-auto max-w-md px-5 py-12 sm:py-16"><div className="mb-7"><p className="section-kicker">Welcome to Collato</p><h1 className="mt-4 text-3xl font-semibold tracking-tight">A little update<br />goes a long way.</h1><p className="mt-4 text-sm leading-7 text-base-content/60">Sign in to share what’s happening. If your team invited you, use the email that received the invitation.</p></div><section className="simple-panel p-6 sm:p-7" aria-label="Sign in"><AuthEntryPanel mode="compact" redirectTo={callbackUrl} /><div className="my-5 flex items-center gap-3 text-xs text-base-content/40"><span className="h-px flex-1 bg-base-300" />or<span className="h-px flex-1 bg-base-300" /></div><GoogleSignInButton className="btn btn-outline w-full" label="Continue with Google" callbackUrl={callbackUrl} analyticsSource="custom_sign_in" /></section><div className="mt-6 flex justify-between text-xs text-base-content/55"><Link href="/" className="hover:text-primary">Back to home</Link><Link href="/help" className="hover:text-primary">Need help?</Link></div></main>;
}
