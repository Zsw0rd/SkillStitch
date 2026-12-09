"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, Minus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { BillingPolicyLinks } from "@/components/BillingPolicyLinks";
import { loadRazorpayCheckout } from "@/lib/razorpayCheckout";
import { formatPlanPrice, subscriptionPlans } from "@/lib/subscriptionPlans";
import { LEGAL } from "@/lib/legal";
import { useWorkspaceLink } from "@/components/useWorkspaceLink";

type BillingStatus = {
  tier: "free" | "pro";
  status: string | null;
  interval: "monthly" | "yearly" | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  checkoutEnabled: boolean;
  mode: "test" | "live" | null;
};
type SubscriptionPayment = { razorpay_payment_id: string; razorpay_subscription_id: string; razorpay_signature: string };
type PricingCheckoutOptions = {
  key: string; subscription_id: string; name: string; description: string;
  handler: (result: SubscriptionPayment) => void;
  modal: { ondismiss: () => void }; theme: { color: string };
};

const freeFeatures = [
  ["resume-analysis", "Résumé analysis"], ["basic-skill-gap", "Basic skill gap analysis"],
  ["one-roadmap", "One active roadmap"], ["daily-assessments", "Daily assessments"],
  ["basic-tracking", "Basic progress tracking"], ["limited-sage", "Limited Sage access"],
  ["selected-projects", "Selected practical projects"],
];
const stitchUpFeatures = [
  ["saved-roadmaps", "Multiple saved roadmaps"], ["advanced-assessments", "Advanced assessments"],
  ["job-matching", "Actual job description matching"], ["sage-limits", "Higher Sage limits"],
  ["advanced-practical", "Advanced practical projects"], ["passport-download", "Downloadable Skill Passport"],
  ["interview-prep", "Interview preparation"], ["analytics", "Detailed learning analytics"],
];

async function responseBody(response: Response) {
  return response.json().catch(() => ({})) as Promise<Record<string, any>>;
}
function formatDate(value: string | null) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? "" : new Intl.DateTimeFormat("en-IN", { dateStyle: "long" }).format(date);
}
const yearlySaving = subscriptionPlans.monthly.amount * 12 - subscriptionPlans.yearly.amount;
const savingLabel = yearlySaving > 0
  ? new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(yearlySaving / 100)
  : "";
export function PricingClient({ publicCheckoutMode }: { publicCheckoutMode: BillingStatus["mode"] }) {
  const router = useRouter();
  const [interval, setInterval] = useState<"monthly" | "yearly">("yearly");
  const [status, setStatus] = useState<BillingStatus | null>(null);
  const [signedIn, setSignedIn] = useState(false);
  const workspace = useWorkspaceLink();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [cancelConfirm, setCancelConfirm] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [retryPayment, setRetryPayment] = useState<SubscriptionPayment | null>(null);
  const inFlight = useRef(false);
  const confirming = useRef(false);
  const refreshStatus = useCallback(async (restorePendingInterval = false) => {
    setLoading(true); setError("");
    try {
      const response = await fetch("/api/billing/status", { cache: "no-store", credentials: "same-origin" });
      if (response.status === 401) { setSignedIn(false); setStatus(null); return; }
      const body = await responseBody(response);
      if (!response.ok) throw new Error(body.error || "Subscription status could not be loaded.");
      const billing = body as BillingStatus;
      setSignedIn(true); setStatus(billing);
      if (restorePendingInterval && billing.status === "created" && billing.interval) setInterval(billing.interval);
      if (billing.tier === "pro") setRetryPayment(null);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Subscription status could not be loaded.");
    } finally { setLoading(false); }
  }, []);
  useEffect(() => { void refreshStatus(true); }, [refreshStatus]);

  async function confirmPayment(payment: SubscriptionPayment) {
    if (confirming.current) return;
    confirming.current = true;
    setBusy(true); setError(""); setMessage("Confirming your subscription…");
    try {
      const confirm = await fetch("/api/billing/confirm", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payment) });
      const result = await responseBody(confirm);
      if (!confirm.ok) throw new Error(result.error || "Subscription confirmation could not be completed. Retry this payment confirmation.");
      const billing = result as BillingStatus;
      setStatus(billing); setSignedIn(true);
      if (billing.tier === "pro") {
        setRetryPayment(null);
        setMessage("Your StitchUp subscription is active.");
      } else {
        // Keep the exact Checkout result so a delayed provider update can be retried
        // without opening another mandate or losing its confirmation signature.
        setRetryPayment(payment);
        setMessage("Your payment authorization was received. StitchUp access is still being confirmed. Refresh status or retry confirmation shortly.");
      }
    } catch (failure) {
      setRetryPayment(payment);
      setMessage("");
      setError(failure instanceof Error ? failure.message : "Subscription confirmation could not be completed. Retry this same payment.");
    } finally { setBusy(false); inFlight.current = false; confirming.current = false; }
  }

  async function refreshBillingStatus() {
    setMessage("");
    await refreshStatus();
  }

  async function subscribe() {
    if (!signedIn) { window.location.assign("/auth/login?next=%2Fpricing"); return; }
    if (!status?.checkoutEnabled || inFlight.current) return;
    inFlight.current = true; setBusy(true); setError(""); setMessage("");
    try {
      const response = await fetch("/api/billing/subscribe", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ interval }) });
      const body = await responseBody(response);
      if (response.status === 403 && body.code === "terms_required") {
        router.push("/auth/accept-terms?next=%2Fpricing");
        return;
      }
      if (response.status === 409) await refreshStatus();
      if (!response.ok || !body.subscriptionId || !body.keyId) throw new Error(body.error || "Subscription checkout could not be started.");
      setStatus(previous => previous && { ...previous, status: "created", interval });
      await loadRazorpayCheckout();
      const Razorpay = window.Razorpay;
      if (!Razorpay) throw new Error("Razorpay Checkout is unavailable. Refresh and try again.");
      const SubscriptionCheckout = Razorpay as unknown as new (options: PricingCheckoutOptions) => { open: () => void; on: (event: "payment.failed", cb: (failure: { error?: { description?: string } }) => void) => void };
      let completed = false;
      let dismissed = false;
      const checkout = new SubscriptionCheckout({
        key: body.keyId, subscription_id: body.subscriptionId, name: "SkillStitch",
        description: `StitchUp · ${interval}`,
        theme: { color: "#32634b" },
        handler: (payment) => {
          if (completed || dismissed) return;
          completed = true;
          const { razorpay_payment_id, razorpay_subscription_id, razorpay_signature } = payment;
          void confirmPayment({ razorpay_payment_id, razorpay_subscription_id, razorpay_signature });
        },
        modal: { ondismiss: () => {
          if (completed || dismissed) return;
          dismissed = true;
          inFlight.current = false;
          setBusy(false);
          setMessage("Checkout closed. Resume it or choose a different billing interval.");
        } },
      });
      checkout.on("payment.failed", (failure) => {
        if (!completed && !dismissed) setError(failure.error?.description || "Payment could not be completed. You can try again.");
      });
      checkout.open();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Checkout could not be started.");
      inFlight.current = false; setBusy(false);
    }
  }

  async function cancelAtEnd() {
    setBusy(true); setError(""); setMessage("");
    try {
      const response = await fetch("/api/billing/cancel", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      const body = await responseBody(response);
      if (!response.ok) throw new Error(body.error || "Cancellation could not be scheduled. Please try again.");
      const billing = body as BillingStatus;
      setStatus(billing); setCancelConfirm(false);
      setMessage(billing.cancelAtPeriodEnd
        ? billing.tier === "pro"
          ? "Cancellation scheduled. StitchUp stays available through the end of your current billing period."
          : "Cancellation scheduled. No further renewal is planned."
        : billing.tier === "pro"
          ? `Subscription cancelled. Your StitchUp access remains${formatDate(billing.currentPeriodEnd) ? ` through ${formatDate(billing.currentPeriodEnd)}` : " for the current paid period"}. No further renewal is planned.`
        : "The open subscription has been cancelled. No future paid period will start.");
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Cancellation could not be scheduled."); }
    finally { setBusy(false); }
  }

  const hasStitchUp = status?.tier === "pro";
  const terminalStatuses = ["cancelled", "completed", "expired"];
  const hasOpenMandate = !!status?.status && !terminalStatuses.includes(status.status);
  const periodLabel = status?.cancelAtPeriodEnd || !hasOpenMandate ? "StitchUp access ends" : "Current paid period ends";
  const periodDate = formatDate(status?.currentPeriodEnd || null);
  const canCancelMandate = hasOpenMandate && status?.status !== "created" && status?.status !== "creating" && !status?.cancelAtPeriodEnd;
  const canStartCheckout = !hasStitchUp && (!hasOpenMandate || status?.status === "created");
  const pendingInterval = status?.status === "created" ? status.interval : null;
  const checkoutMode = status ? (status.checkoutEnabled ? status.mode : null) : publicCheckoutMode;

  return <section className="pricing-wrap">
    <header className="pricing-heading">
      <p className="eyebrow">Plans and pricing</p>
      <h1>Grow at your pace.</h1>
      <p>Start with the essentials, then unlock more ways to build practical skills and show your progress.</p>
    </header>

    {loading && <p className="subscription-status" role="status">Checking your plan…</p>}
    {!loading && signedIn && status && <div className="subscription-status" role="status">
      <strong>{hasStitchUp ? "StitchUp" : "SkillStitch Free"}</strong>
      {hasOpenMandate && status.status && <> · {status.status === "created" ? "Checkout open" : status.status.replaceAll("_", " ")}</>}
      {status.mode === "test" && <> · test mode</>}
      {hasStitchUp && periodDate && <><br />{periodLabel}: <strong>{periodDate}</strong></>}
      {!hasStitchUp && status.status === "expired" && periodDate && <><br />StitchUp access expired.</>}
      {canCancelMandate && <button type="button" className="status-action" data-tone="danger" onClick={() => setCancelConfirm((value) => !value)}>Cancel subscription</button>}
      {hasOpenMandate && !hasStitchUp && !retryPayment && <button type="button" className="status-action" disabled={busy} onClick={() => void refreshBillingStatus()}>Refresh status</button>}
      {status.cancelAtPeriodEnd && <><br />Cancellation is scheduled; no further renewal is planned.</>}
      {cancelConfirm && <div className="cancel-panel">
        <p>Cancel this subscription?</p>
        <p>{hasStitchUp ? `Your StitchUp features stay available${periodDate ? ` through ${periodDate}` : " until your current paid period ends"}. Cancellation stops future renewals once confirmed.` : "Cancellation stops the open subscription from renewing or starting future paid periods once confirmed."} Any payment already in progress may still settle.</p>
        <div className="mt-4 flex flex-wrap gap-3"><Button variant="danger" size="sm" className="!min-h-11" disabled={busy} onClick={() => void cancelAtEnd()}>{busy ? "Scheduling…" : "Confirm cancellation"}</Button><Button variant="secondary" size="sm" className="!min-h-11" onClick={() => setCancelConfirm(false)}>Keep StitchUp</Button></div>
      </div>}
    </div>}

    <div className="billing-switch-wrap">
      <div className="billing-switch" role="group" aria-label="Billing interval">
        <button type="button" aria-pressed={interval === "monthly"} disabled={busy || loading} onClick={() => setInterval("monthly")}>Monthly</button>
        <button type="button" aria-pressed={interval === "yearly"} disabled={busy || loading} onClick={() => setInterval("yearly")}>Yearly</button>
      </div>
      <p className="billing-saving">{interval === "yearly" && savingLabel ? `Paying yearly costs ${savingLabel} less than twelve monthly payments.` : "\u00a0"}</p>
    </div>

    <div className="pricing-cards">
      <article className="plan-card" aria-labelledby="free-plan">
        <h2 className="plan-name" id="free-plan">Free</h2>
        <p className="plan-note">A thoughtful foundation for your next move.</p>
        <div className="plan-price"><strong>₹0</strong></div>
        <p className="plan-billing-note">No card required</p>
        <Link className="plan-action flex items-center justify-center" href={signedIn ? (workspace.state === "in" ? workspace.href : "/dashboard") : "/auth/signup"}>{hasStitchUp ? "Included with StitchUp" : signedIn ? "Your current plan" : "Get started free"}</Link>
        <h3>Everything you need to begin</h3>
        <ul className="plan-list">{freeFeatures.map(([id, text]) => <li id={id} key={id}><Check size={16} aria-hidden="true" />{text}</li>)}</ul>
      </article>
      <article className="plan-card pro" aria-labelledby="pro-plan">
        <h2 className="plan-name" id="pro-plan">StitchUp</h2>
        <p className="plan-note">More depth, practice, and proof of your progress.</p>
        <div className="plan-price"><strong>{formatPlanPrice(interval)}</strong><span>/{interval === "monthly" ? "month" : "year"}</span></div>
        <p id="pro-billing-note" className="plan-billing-note">
          {checkoutMode === "test" && <><strong>Razorpay Test Mode.</strong> No real money is charged. </>}
          {checkoutMode === "live" && <>Renews {interval === "yearly" ? "yearly" : "monthly"} after you authorize recurring payments in Razorpay. </>}
          {!checkoutMode && "New subscriptions are currently unavailable. "}
          StitchUp access starts after payment verification.
          {pendingInterval && pendingInterval !== interval && " Continuing will close your earlier unpaid checkout."}
        </p>
        <BillingPolicyLinks />
        <button aria-describedby="pro-billing-note" className="plan-action" type="button" onClick={() => void subscribe()} disabled={busy || loading || !!retryPayment || !checkoutMode || !canStartCheckout}>
          {busy ? "One moment…" : hasStitchUp ? "You’re on StitchUp" : hasOpenMandate && status?.status !== "created" ? "Subscription in progress" : !checkoutMode ? "Checkout unavailable" : pendingInterval === interval ? "Resume checkout" : signedIn ? "Continue to Razorpay" : "Sign in to choose StitchUp"}
        </button>
        <h3>Everything in Free, plus</h3>
        <ul className="plan-list">{stitchUpFeatures.map(([id, text]) => <li id={id} key={id}><Check size={16} aria-hidden="true" />{text}</li>)}</ul>
        <div className="pro-details" id="pro-tools"><h3>StitchUp tools</h3><ul className="plan-list"><li><Check size={16} aria-hidden="true" /><Link href="/roadmap/saved">Saved roadmaps</Link></li><li><Check size={16} aria-hidden="true" /><Link href="/careers/job-gap?section=interview#interview">Job preparation</Link></li><li><Check size={16} aria-hidden="true" /><Link href="/progress#assessment-comparison">30-day accuracy comparison</Link></li></ul></div>
      </article>
    </div>
    {error && <p className="pricing-feedback error" role="alert">{error}</p>}
    {message && <p className="pricing-feedback success" role="status">{message}</p>}
    {retryPayment && <div className="pricing-feedback success flex flex-wrap items-center justify-between gap-3"><span>Retry confirmation with the same payment details.</span><div className="flex gap-2"><Button variant="secondary" size="sm" className="!min-h-11" disabled={busy} onClick={() => void refreshBillingStatus()}>Refresh status</Button><Button size="sm" className="!min-h-11" disabled={busy} onClick={() => void confirmPayment(retryPayment)}>{busy ? "Confirming…" : "Retry confirmation"}</Button></div></div>}
    <p className="pricing-note">Manage cancellation here. When you cancel an active paid subscription, access continues until the verified paid period ends.</p>

    <section className="pricing-section" aria-labelledby="compare-title">
      <h2 id="compare-title">Compare the plans</h2>
      <p>StitchUp includes everything in Free, plus the features below.</p>
      <table className="compare-table">
        <caption className="sr-only">Features included in Free and StitchUp</caption>
        <thead><tr><th scope="col">Feature</th><th scope="col" className="col-plan">Free</th><th scope="col" className="col-plan col-pro">StitchUp</th></tr></thead>
        <tbody>
          <tr className="compare-group"><th scope="colgroup" colSpan={3}>In Free</th></tr>
          {freeFeatures.map(([id, text]) => <tr key={id}><th scope="row">{text}</th><td><Check size={18} aria-hidden="true" /><span className="sr-only">Included</span></td><td className="col-pro"><Check size={18} aria-hidden="true" /><span className="sr-only">Included</span></td></tr>)}
          <tr className="compare-group"><th scope="colgroup" colSpan={3}>Added with StitchUp</th></tr>
          {stitchUpFeatures.map(([id, text]) => <tr key={id}><th scope="row">{text}</th><td><Minus size={18} aria-hidden="true" /><span className="sr-only">Not included</span></td><td className="col-pro"><Check size={18} aria-hidden="true" /><span className="sr-only">Included</span></td></tr>)}
        </tbody>
      </table>
    </section>

    <section className="pricing-section" aria-labelledby="faq-title">
      <h2 id="faq-title">Good to know</h2>
      <div className="faq">
        <div><h3>What happens if I cancel?</h3><p>Cancellation stops future renewals. Your StitchUp features stay available through the end of the paid period you have already covered, then your account returns to Free.</p></div>
        <div><h3>How many Sage messages do I get?</h3><p>Sage allows 10 messages per day on Free and 100 per day on StitchUp. The daily count resets at midnight UTC.</p></div>
        <div><h3>How do refunds work?</h3><p>Ordinary cancellation does not automatically refund a paid period. For a duplicate payment, a wrong amount or a charge you did not authorize, see the <Link href={LEGAL.refunds.href}>Cancellation and Refund Policy</Link>.</p></div>
      </div>
    </section>
  </section>;
}
