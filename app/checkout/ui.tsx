"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";

const AMOUNT = 100;
const CURRENCY = "INR";
const CHECKOUT_SCRIPT = "https://checkout.razorpay.com/v1/checkout.js";

type PaymentResult = {
  razorpay_payment_id: string;
  razorpay_order_id: string;
  razorpay_signature: string;
};

type CheckoutOptions = {
  key: string;
  amount: number;
  currency: string;
  name: string;
  description: string;
  order_id: string;
  handler: (result: PaymentResult) => void;
  modal: { ondismiss: () => void };
  theme: { color: string };
};

type RazorpayInstance = {
  open: () => void;
  on: (event: "payment.failed", callback: (failure: { error?: { description?: string; reason?: string } }) => void) => void;
};

declare global {
  interface Window {
    Razorpay?: new (options: CheckoutOptions) => RazorpayInstance;
  }
}

type VerifyPayload = PaymentResult;
type RetryPayment = { payload: VerifyPayload; attemptId: number };

async function readResponse(response: Response) {
  return response.json().catch(() => ({})) as Promise<{ error?: string; order_id?: string; amount?: number; currency?: string; success?: boolean }>;
}

function makeReceipt() {
  return `st_${crypto.randomUUID().replaceAll("-", "").slice(0, 30)}`;
}

export function CheckoutClient({ keyId }: { keyId: string }) {
  const [scriptReady, setScriptReady] = useState(false);
  const [scriptError, setScriptError] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [retryPayment, setRetryPayment] = useState<RetryPayment | null>(null);
  const inFlight = useRef(false);
  const verificationInFlight = useRef(false);
  const activeAttempt = useRef(0);
  const paymentReturned = useRef<number | null>(null);
  const handledSuccess = useRef<number | null>(null);

  useEffect(() => {
    if (!keyId) return;
    if (window.Razorpay) {
      setScriptReady(true);
      return;
    }

    let script = document.querySelector<HTMLScriptElement>(`script[src="${CHECKOUT_SCRIPT}"]`);
    const created = !script;
    if (!script) {
      script = document.createElement("script");
      script.src = CHECKOUT_SCRIPT;
      script.async = true;
    }

    const onLoad = () => {
      if (window.Razorpay) setScriptReady(true);
      else {
        script?.remove();
        setScriptError("Razorpay Checkout loaded without becoming available. Check your connection and retry by refreshing this page.");
      }
    };
    const onError = () => {
      script?.remove();
      setScriptError("Razorpay Checkout could not be loaded. Check your connection and refresh this page to retry.");
    };
    script.addEventListener("load", onLoad);
    script.addEventListener("error", onError);
    if (created) document.head.appendChild(script);
    else if (window.Razorpay) onLoad();

    return () => {
      script?.removeEventListener("load", onLoad);
      script?.removeEventListener("error", onError);
      if (!window.Razorpay) script?.remove();
    };
  }, [keyId]);

  async function verifyPayment(payment: VerifyPayload, attemptId: number) {
    if (attemptId !== activeAttempt.current || verificationInFlight.current) return;
    verificationInFlight.current = true;
    paymentReturned.current = attemptId;
    setBusy(true);
    setError("");
    setMessage("Confirming the test payment with SkillStitch…");
    try {
      const response = await fetch("/api/verify-payment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payment),
      });
      const body = await readResponse(response);
      if (!response.ok || body.success !== true) {
        setRetryPayment({ payload: payment, attemptId });
        throw new Error(body.error || "SkillStitch could not confirm this payment yet. Retry verification for this same payment.");
      }
      setRetryPayment(null);
      inFlight.current = false;
      activeAttempt.current += 1;
      handledSuccess.current = null;
      setMessage("Test payment verified successfully. No real money was charged.");
    } catch (failure) {
      setMessage("");
      setError(failure instanceof Error ? failure.message : "We could not confirm the payment yet. Retry verification for this same payment.");
      setRetryPayment({ payload: payment, attemptId });
    } finally {
      verificationInFlight.current = false;
      setBusy(false);
    }
  }

  async function startCheckout() {
    if (inFlight.current || !keyId || !window.Razorpay || !scriptReady) return;
    inFlight.current = true;
    const attemptId = ++activeAttempt.current;
    paymentReturned.current = null;
    handledSuccess.current = null;
    setBusy(true);
    setError("");
    setMessage("");
    setRetryPayment(null);
    try {
      const response = await fetch("/api/create-order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ amount: AMOUNT, currency: CURRENCY, receipt: makeReceipt() }),
      });
      const body = await readResponse(response);
      if (!response.ok || !body.order_id || body.amount !== AMOUNT || body.currency !== CURRENCY) {
        throw new Error(body.error || "A test order could not be created. Please try again.");
      }

      const Razorpay = window.Razorpay;
      if (!Razorpay) throw new Error("Razorpay Checkout is unavailable. Refresh the page and try again.");
      let failureMessage = "";
      const checkout = new Razorpay({
        key: keyId,
        amount: body.amount,
        currency: body.currency,
        name: "SkillStitch",
        description: "INR 1.00 test checkout",
        order_id: body.order_id,
        handler: (result) => {
          if (attemptId !== activeAttempt.current || handledSuccess.current === attemptId) return;
          handledSuccess.current = attemptId;
          void verifyPayment(result, attemptId);
        },
        modal: {
          ondismiss: () => {
            if (attemptId !== activeAttempt.current || paymentReturned.current === attemptId || verificationInFlight.current) return;
            inFlight.current = false;
            activeAttempt.current += 1;
            setBusy(false);
            if (!failureMessage) setMessage("Checkout was closed. No payment was confirmed.");
          },
        },
        theme: { color: "#174d3a" },
      });
      checkout.on("payment.failed", (failure) => {
        if (attemptId !== activeAttempt.current || paymentReturned.current === attemptId || verificationInFlight.current) return;
        failureMessage = failure.error?.description || failure.error?.reason || "The test payment failed. You can close checkout to start a new test attempt.";
        setError(failureMessage);
      });
      checkout.open();
    } catch (failure) {
      activeAttempt.current += 1;
      inFlight.current = false;
      setBusy(false);
      setError(failure instanceof Error ? failure.message : "Checkout could not be started. Check your connection and try again.");
    }
  }

  const canStart = !!keyId && scriptReady && !busy && !inFlight.current && !retryPayment;

  return (
    <div className="mx-auto max-w-3xl">
      <section className="panel p-6 sm:p-9" aria-labelledby="checkout-title">
        <p className="eyebrow mb-3">Razorpay test mode</p>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 id="checkout-title" className="page-title">Test checkout.</h1>
            <p className="mt-4 max-w-xl text-sm leading-7 text-muted">
              This standalone checkout creates a ₹1.00 test order so the payment flow can be exercised. It uses a Razorpay test key and does not charge real money.
            </p>
          </div>
        </div>

        {!keyId && <p role="status" className="mt-6 rounded-xl border border-line bg-paper-soft p-4 text-sm leading-6 text-muted">Checkout is disabled because a Razorpay test key is not configured. Set NEXT_PUBLIC_RAZORPAY_KEY_ID to a test key to enable it.</p>}
        {!!keyId && !scriptReady && !scriptError && <p role="status" className="mt-6 text-sm text-muted">Loading Razorpay test checkout…</p>}
        {scriptError && <p role="alert" className="mt-6 rounded-xl border border-rust/30 bg-peach p-4 text-sm leading-6 text-rust">{scriptError}</p>}

        <div className="mt-7 flex flex-wrap items-center gap-4">
          {!retryPayment ? <Button onClick={startCheckout} loading={busy} disabled={!canStart}>
            {scriptReady ? "Start ₹1.00 test checkout" : "Checkout unavailable"}
          </Button> : <Button onClick={() => void verifyPayment(retryPayment.payload, retryPayment.attemptId)} loading={busy} disabled={busy}>
            Retry verification
          </Button>}
        </div>
        {message && <p role="status" className="mt-5 rounded-xl border border-forest/20 bg-forest/5 p-4 text-sm leading-6 text-forest">{message}</p>}
        {error && <p role="alert" className="mt-5 rounded-xl border border-rust/30 bg-peach p-4 text-sm leading-6 text-rust">{error}</p>}
      </section>
    </div>
  );
}
