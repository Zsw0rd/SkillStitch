"use client";

import { useRef, useState } from "react";
import { BillingPolicyLinks } from "@/components/BillingPolicyLinks";
import { Button } from "@/components/ui/button";
import { loadRazorpayCheckout } from "@/lib/razorpayCheckout";

const AMOUNT = 100;
const CURRENCY = "INR";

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
  return response.json().catch(() => ({})) as Promise<{ error?: string; code?: string; order_id?: string; amount?: number; currency?: string; success?: boolean }>;
}

function makeReceipt() {
  return `st_${crypto.randomUUID().replaceAll("-", "").slice(0, 30)}`;
}

export function CheckoutClient({ keyId }: { keyId: string }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [retryPayment, setRetryPayment] = useState<RetryPayment | null>(null);
  const inFlight = useRef(false);
  const verificationInFlight = useRef(false);
  const activeAttempt = useRef(0);
  const paymentReturned = useRef<number | null>(null);
  const handledSuccess = useRef<number | null>(null);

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
    if (inFlight.current || !keyId) return;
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
      if (response.status === 403 && body.code === "terms_required") {
        window.location.assign("/auth/accept-terms?next=%2Fcheckout");
        return;
      }
      if (!response.ok || !body.order_id || body.amount !== AMOUNT || body.currency !== CURRENCY) {
        throw new Error(body.error || "A test order could not be created. Please try again.");
      }

      await loadRazorpayCheckout();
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

  const canStart = !!keyId && !busy && !inFlight.current && !retryPayment;

  return (
    <div className="mx-auto max-w-2xl py-4">
      <section aria-labelledby="checkout-title">
        <p className="eyebrow mb-3">Razorpay test mode</p>
        <h1 id="checkout-title" className="page-title">Test checkout.</h1>
        <p className="page-description">
          This checkout simulates a ₹1.00 order. No real money is charged. Use Razorpay test payment details only.
        </p>

        <dl className="divided mt-8 rounded-2xl border border-line bg-surface px-6 text-[15px]">
          <div className="flex items-center justify-between gap-4 py-4"><dt className="text-muted">Amount</dt><dd className="font-semibold">₹1.00</dd></div>
          <div className="flex items-center justify-between gap-4 py-4"><dt className="text-muted">Mode</dt><dd className="font-semibold">Test, no real charge</dd></div>
          <div className="flex items-center justify-between gap-4 py-4"><dt className="text-muted">Payment provider</dt><dd className="font-semibold">Razorpay</dd></div>
        </dl>

        {!keyId && <p role="status" className="callout mt-6" data-tone="warning">Test checkout is currently unavailable.</p>}

        <div className="mt-7 flex flex-wrap items-center gap-4">
          {!retryPayment ? <Button size="lg" onClick={startCheckout} loading={busy} disabled={!canStart}>
            {keyId ? "Start ₹1.00 test checkout" : "Checkout unavailable"}
          </Button> : <Button size="lg" onClick={() => void verifyPayment(retryPayment.payload, retryPayment.attemptId)} loading={busy} disabled={busy}>
            Retry verification
          </Button>}
        </div>
        {message && <p role="status" className="callout mt-5" data-tone="success">{message}</p>}
        {error && <p role="alert" className="callout mt-5" data-tone="danger">{error}</p>}
        <div className="mt-8 border-t border-line pt-5"><BillingPolicyLinks /></div>
      </section>
    </div>
  );
}
