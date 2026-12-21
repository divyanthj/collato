"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { signOut } from "next-auth/react";
import { InviteInbox } from "@/components/invite-inbox";
import { readResponsePayload } from "@/lib/client-api";
import { analyticsHttpFailure, trackDatafastGoal } from "@/lib/client-analytics";
import appConfig from "@/config/app";

export function AccessGateway({ displayName, suggestedOrganizationName = "My organization", hasOwnedOrganization, accessibleOrganizations = [], pendingOrganizationInvites = [], pendingWorkspaceInvites = [], requiresCheckout = false, billingStatus = null }) {
  const router = useRouter();
  const [organizationName, setOrganizationName] = useState(suggestedOrganizationName);
  const [interval, setInterval] = useState("month");
  const [quantity, setQuantity] = useState(1);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const count = pendingOrganizationInvites.length + pendingWorkspaceInvites.length;
  const normalizedQuantity = Number.isInteger(Number(quantity)) && Number(quantity) > 0 ? Number(quantity) : 1;
  const plan = appConfig.pricing.plans.find(plan => plan.interval === interval);
  useEffect(() => { trackDatafastGoal("access_gateway_viewed", { requires_checkout: requiresCheckout ? "yes" : "no", has_invites: count ? "yes" : "no" }); }, [count, requiresCheckout]);

  async function createOrganization(event) {
    event.preventDefault(); setError(""); setMessage(""); setBusy(true);
    trackDatafastGoal("organization_created_started", { source: "access_gateway" });
    try {
      const response = await fetch("/api/onboarding/create-organization", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: organizationName }) });
      const result = await readResponsePayload(response);
      if (!response.ok) throw new Error(result.error || "Could not create organization.");
      trackDatafastGoal("organization_created", { source: "access_gateway" });
      setMessage(`Your organization ${result.name} is ready.`);
      if (result.slug) router.push(`/dashboard/organization?org=${encodeURIComponent(result.slug)}&orgCreated=1`);
      router.refresh();
    } catch (error) {
      trackDatafastGoal("organization_create_failed", { source: "access_gateway", stage: "organization" }); setError(error.message);
    } finally { setBusy(false); }
  }
  async function startSubscription(event) {
    event.preventDefault(); setError(""); setMessage(""); setBusy(true);
    let failureCategory = "network_or_client";
    trackDatafastGoal("checkout_started", { source: "access_gateway", interval, quantity: normalizedQuantity });
    try {
      const response = await fetch("/api/billing/checkout", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ interval, quantity: normalizedQuantity, mode: "new_subscription" }) });
      failureCategory = analyticsHttpFailure(response.status);
      const result = await readResponsePayload(response);
      if (!response.ok || !result.url) throw new Error(result.error || "Could not start checkout.");
      trackDatafastGoal("checkout_redirected", { source: "access_gateway", interval, quantity: normalizedQuantity });
      window.location.href = result.url;
    } catch (error) {
      trackDatafastGoal("checkout_failed", { source: "access_gateway", stage: "checkout", interval, failure_category: failureCategory }); setError(error.message); setBusy(false);
    }
  }

  return <div className="mx-auto max-w-2xl py-5 sm:py-9">
    <header><p className="section-kicker">Welcome to Collato</p><h1 className="mt-4 text-3xl font-semibold tracking-tight">Hello{displayName ? `, ${displayName}` : ""}.</h1><p className="mt-4 text-sm leading-7 text-base-content/60">{count ? "Your team is waiting. Accept an invitation to start sharing updates." : "Joining a team? Ask its owner to invite this email and add you to a workspace. Once you’re in, all you need to do is record an update."}</p><button type="button" className="mt-3 text-xs text-base-content/50 underline underline-offset-4" onClick={() => signOut({ callbackUrl: "/sign-in" })} disabled={busy}>Use a different account</button></header>
    {count > 0 && <div className="mt-7"><InviteInbox organizationInvites={pendingOrganizationInvites} workspaceInvites={pendingWorkspaceInvites} title="Join your team" description="Use your invited account. You don’t need a separate subscription to join." className="border-base-300 bg-base-100" /></div>}
    {accessibleOrganizations.length > 0 && <section className="simple-panel mt-6 p-5"><h2 className="text-sm font-semibold">Your teams</h2><div className="mt-3 flex flex-wrap gap-2">{accessibleOrganizations.map(organization => <Link key={organization.slug} href={`/dashboard?org=${encodeURIComponent(organization.slug)}`} className="btn btn-outline btn-sm">{organization.name}</Link>)}</div></section>}
    <details className="simple-panel mt-7 p-5 sm:p-6" open={!count && !accessibleOrganizations.length || undefined}><summary className="cursor-pointer text-sm font-semibold">{hasOwnedOrganization ? "Your organization’s plan" : "Setting up your own team?"}</summary><div className="mt-5">
      <h2 className="text-xl font-semibold">{requiresCheckout ? "Choose your plan" : "Create your organization"}</h2><p className="mt-3 text-sm leading-7 text-base-content/60">{requiresCheckout ? "Owners manage the subscription for their organization. Choose a plan and seats, then continue to secure checkout." : "Give your organization a name. Then create a workspace and invite the people you work with."}</p>
      {requiresCheckout ? <form onSubmit={startSubscription} className="mt-5 space-y-4"><div className="grid gap-4 sm:grid-cols-2"><label className="block text-sm">Billing<select className="select select-bordered mt-2 w-full" value={interval} onChange={event => setInterval(event.target.value)} disabled={busy}>{appConfig.pricing.plans.map(plan => <option key={plan.key} value={plan.interval}>{plan.name} · {plan.priceLabel} per member</option>)}</select></label><label className="block text-sm">Seats<input className="input input-bordered mt-2 w-full" type="number" required min={1} step={1} value={quantity} onChange={event => setQuantity(event.target.value)} disabled={busy} /></label></div><p className="text-xs text-base-content/55">{plan?.priceLabel} {plan?.unitLabel}{billingStatus?.ownerOverrideApplied ? " · Owner access is enabled." : ""}</p><button className="btn btn-primary" disabled={busy || Number(quantity) < 1 || !Number.isInteger(Number(quantity))}>{busy ? "Opening checkout…" : "Continue to checkout"}</button></form> : <form className="mt-5 space-y-4" onSubmit={createOrganization}><label className="block text-sm">Organization name<input className="input input-bordered mt-2 w-full" value={organizationName} onChange={event => setOrganizationName(event.target.value)} placeholder="Your organization" maxLength={160} required disabled={busy || hasOwnedOrganization} /></label><button className="btn btn-primary" disabled={busy || hasOwnedOrganization || !organizationName.trim()}>{hasOwnedOrganization ? "Organization already created" : busy ? "Creating…" : "Create organization"}</button></form>}
      {message && <p role="status" className="notice-success mt-5">{message}</p>}{error && <p role="alert" className="mt-5 text-sm text-error">{error}</p>}
    </div></details>
    <p className="mt-6 text-xs text-base-content/50">Need a hand? <Link href="/help" className="underline underline-offset-4">Read the quick guide</Link> or <Link href="/contact" className="underline underline-offset-4">contact us</Link>.</p>
  </div>;
}
