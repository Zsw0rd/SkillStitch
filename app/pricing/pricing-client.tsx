"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Check, Sparkles } from "lucide-react";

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

const SCRIPT = "https://checkout.razorpay.com/v1/checkout.js";
const freeFeatures = [
  ["resume-analysis", "Résumé analysis"], ["basic-skill-gap", "Basic skill gap analysis"],
  ["one-roadmap", "One active roadmap"], ["daily-assessments", "Daily assessments"],
  ["basic-tracking", "Basic progress tracking"], ["limited-sage", "Limited Sage access"],
  ["selected-projects", "Selected practical projects"],
];
const proFeatures = [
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
function addCheckoutScript() {
  if (window.Razorpay) return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    let script = document.querySelector<HTMLScriptElement>(`script[src="${SCRIPT}"]`);
    const created = !script;
    if (!script) { script = document.createElement("script"); script.src = SCRIPT; script.async = true; }
    const fail = () => {
      script.remove();
      reject(new Error("Razorpay Checkout could not load. Check your connection and try again."));
    };
    const done = () => window.Razorpay ? resolve() : fail();
    script.addEventListener("load", done, { once: true });
    script.addEventListener("error", fail, { once: true });
    if (created) document.head.appendChild(script);
    if (window.Razorpay) done();
  });
}

export function PricingClient() {
  const [interval, setInterval] = useState<"monthly" | "yearly">("yearly");
  const [status, setStatus] = useState<BillingStatus | null>(null);
  const [signedIn, setSignedIn] = useState(false);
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
        setMessage("Your payment authorization was received. StitchUp access is still being confirmed; refresh status or retry this confirmation shortly.");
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
      if (response.status === 409) await refreshStatus();
      if (!response.ok || !body.subscriptionId || !body.keyId) throw new Error(body.error || "Subscription checkout could not be started.");
      setStatus(previous => previous && { ...previous, status: "created", interval });
      await addCheckoutScript();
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
          ? `Subscription cancelled. Your StitchUp access remains${formatDate(billing.currentPeriodEnd) ? ` through ${formatDate(billing.currentPeriodEnd)}` : " for the current paid period"}; no further renewal is planned.`
        : "The open subscription has been cancelled. No future paid period will start.");
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Cancellation could not be scheduled."); }
    finally { setBusy(false); }
  }

  const currentPro = status?.tier === "pro";
  const terminalStatuses = ["cancelled", "completed", "expired"];
  const hasOpenMandate = !!status?.status && !terminalStatuses.includes(status.status);
  const periodLabel = status?.cancelAtPeriodEnd || !hasOpenMandate ? "StitchUp access ends" : "Current paid period ends";
  const periodDate = formatDate(status?.currentPeriodEnd || null);
  const canCancelMandate = hasOpenMandate && status?.status !== "created" && status?.status !== "creating" && !status?.cancelAtPeriodEnd;
  const canStartCheckout = !currentPro && (!hasOpenMandate || status?.status === "created");
  const pendingInterval = status?.status === "created" ? status.interval : null;

  return <section className="pricing-wrap">
    <header className="pricing-heading">
      <p className="eyebrow">A plan for every next step</p>
      <h1>Grow at your pace.</h1>
      <p>Start with the essentials, then unlock more ways to build practical skills and show your progress.</p>
    </header>

    {loading && <p className="subscription-status" role="status">Checking your plan…</p>}
    {!loading && signedIn && status && <div className="subscription-status" role="status">
      <strong>{currentPro ? "StitchUp" : "SkillStitch Free"}</strong>
      {hasOpenMandate && status.status && <> · {status.status.replaceAll("_", " ")}</>}
      {status.mode === "test" && <> · test mode</>}
      {currentPro && periodDate && <><br />{periodLabel}: <strong>{periodDate}</strong></>}
      {!currentPro && status.status === "expired" && periodDate && <><br />StitchUp access expired.</>}
      {canCancelMandate && <button type="button" onClick={() => setCancelConfirm((value) => !value)}>Cancel subscription</button>}
      {hasOpenMandate && !currentPro && !retryPayment && <button type="button" disabled={busy} onClick={() => void refreshBillingStatus()}>Refresh status</button>}
      {status.cancelAtPeriodEnd && <><br />Cancellation is scheduled; no further renewal is planned.</>}
      {cancelConfirm && <div className="mt-3 rounded-xl border border-rust/20 bg-white p-4 text-ink">
        <p className="font-semibold">Cancel this subscription?</p>
        <p className="mt-1 text-muted">{currentPro ? `Your StitchUp features stay available${periodDate ? ` through ${periodDate}` : " until your current period ends"}. You will not be charged for another period.` : "This stops the open subscription from renewing or starting future paid periods. Any payment currently being processed may still need to settle."}</p>
        <div className="mt-3 flex flex-wrap gap-3"><button type="button" className="rounded-lg bg-rust px-4 py-2 text-[11px] font-bold text-white disabled:opacity-50" disabled={busy} onClick={() => void cancelAtEnd()}>{busy ? "Scheduling…" : "Confirm cancellation"}</button><button type="button" className="rounded-lg border border-line px-4 py-2 text-[11px] font-bold" onClick={() => setCancelConfirm(false)}>Keep StitchUp</button></div>
      </div>}
    </div>}

    <div className="billing-switch" aria-label="Billing interval">
      <button type="button" aria-pressed={interval === "monthly"} disabled={busy || loading} onClick={() => setInterval("monthly")}>Monthly</button>
      <button type="button" aria-pressed={interval === "yearly"} disabled={busy || loading} onClick={() => setInterval("yearly")}>Yearly <small aria-hidden="true">Save 37%</small></button>
    </div>

    <div className="pricing-cards">
      <article className="plan-card" aria-labelledby="free-plan">
        <h2 className="plan-name" id="free-plan">Free</h2>
        <p className="plan-note">A thoughtful foundation for your next move.</p>
        <div className="plan-price"><strong>₹0</strong><span>/ forever</span></div>
        <p className="plan-billing-note">No card required</p>
        <Link className="plan-action flex items-center justify-center" href={signedIn ? "/dashboard" : "/auth/signup"}>{currentPro ? "Included with StitchUp" : signedIn ? "Your current plan" : "Get started free"}</Link>
        <h3>Everything you need to begin</h3>
        <ul className="plan-list">{freeFeatures.map(([id, text]) => <li id={id} key={id}><Check size={14} />{text}</li>)}</ul>
      </article>
      <article className="plan-card pro" aria-labelledby="pro-plan">
        <span className="plan-ribbon"><Sparkles size={11} className="inline mr-1" />More room to grow</span>
        <h2 className="plan-name" id="pro-plan">StitchUp</h2>
        <p className="plan-note">More depth, practice, and proof of your progress.</p>
        <div className="plan-price"><strong>{interval === "monthly" ? "₹199" : "₹1,499"}</strong><span>/{interval === "monthly" ? "month" : "year"}</span></div>
        <p id="stitchup-billing-note" className="plan-billing-note">
          {status?.mode === "test" ? "Razorpay Test Mode. No real money is charged." : interval === "yearly" ? "Billed annually · auto-renews" : "Billed monthly · auto-renews"}
          {pendingInterval && pendingInterval !== interval && " Continuing will close your earlier unpaid checkout."}
        </p>
        <button className="plan-action" aria-describedby="stitchup-billing-note" type="button" onClick={() => void subscribe()} disabled={busy || loading || !!retryPayment || (signedIn && (!status?.checkoutEnabled || !canStartCheckout))}>
          {busy ? "One moment…" : currentPro ? "You’re on StitchUp" : hasOpenMandate && status?.status !== "created" ? "Subscription in progress" : signedIn && !status?.checkoutEnabled ? "Checkout unavailable" : pendingInterval === interval ? "Resume checkout" : signedIn ? "Continue to Razorpay" : "Choose StitchUp"}
        </button>
        <h3>Everything in Free, plus</h3>
        <ul className="plan-list">{proFeatures.map(([id, text]) => <li id={id} key={id}><Check size={14} />{text}</li>)}</ul>
        <div className="pro-details" id="pro-tools"><h3>StitchUp tools</h3><ul className="plan-list"><li><Check size={14} /><Link href="/roadmap/saved" className="underline underline-offset-2">Saved roadmaps</Link></li><li><Check size={14} /><Link href="/careers/job-gap?section=interview#interview" className="underline underline-offset-2">Job preparation</Link></li><li><Check size={14} /><Link href="/progress#assessment-comparison" className="underline underline-offset-2">30-day accuracy comparison</Link></li></ul></div>
      </article>
    </div>
    {error && <p className="pricing-feedback error" role="alert">{error}</p>}
    {message && <p className="pricing-feedback success" role="status">{message}</p>}
    {retryPayment && <div className="pricing-feedback success flex flex-wrap items-center justify-between gap-3"><span>Retry confirmation with the same payment details.</span><div className="flex gap-2"><button className="rounded-lg border border-forest/20 px-3 py-2 font-semibold" type="button" disabled={busy} onClick={() => void refreshBillingStatus()}>Refresh status</button><button className="rounded-lg bg-forest px-3 py-2 font-semibold text-white" type="button" disabled={busy} onClick={() => void confirmPayment(retryPayment)}>{busy ? "Confirming…" : "Retry confirmation"}</button></div></div>}
    {signedIn && status && !status.checkoutEnabled && !currentPro && <p className="pricing-feedback error" role="status">StitchUp checkout is being set up. Your Free plan remains available.</p>}
    <p className="mx-auto mt-6 max-w-2xl text-center text-[10px] leading-6 text-muted">Secure subscription checkout is handled by Razorpay. You can cancel any time; cancellation takes effect at the end of the paid period.</p>
  </section>;
}
