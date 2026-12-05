import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import { readBoundedBytes } from "../lib/requestBody";
import {
  billingConfiguration,
  billingStatus,
  matchesSubscriptionPlan,
  paidSubscriptionPeriod,
  reconcileSubscription,
  verifiedSubscription,
  verifiedWebhookSubscription,
  verifySubscriptionConfirmation,
  type BillingSubscriptionRow,
} from "../lib/subscriptionBillingServer";

const now = Date.parse("2026-12-10T00:00:00Z");
const currentStart = Date.parse("2026-12-05T00:00:00Z") / 1000;
const currentEnd = Date.parse("2027-01-05T00:00:00Z") / 1000;
const subscription = {
  id: "sub_current", entity: "subscription", plan_id: "plan_month",
  quantity: 1, status: "active", paid_count: 1, current_start: currentStart, current_end: currentEnd,
};
const row: BillingSubscriptionRow = {
  user_id: "test-user", provider_subscription_id: "sub_current", provider_plan_id: "plan_month",
  billing_interval: "monthly", mode: "test", status: "created", claim_id: null, revision: 1,
  paid_through: null, current_period_end: null, paid_count: 0, cancel_at_period_end: false,
};
const invoice = {
  entity: "invoice", status: "paid", subscription_id: "sub_current", payment_id: "pay_first",
  amount: 19_900, amount_paid: 19_900, amount_due: 0, currency: "INR", billing_start: currentStart, billing_end: currentEnd,
};
const secret = "fixture-secret";
const sign = (value: string | Uint8Array) => createHmac("sha256", secret).update(value).digest("hex");

function providerSnapshot(overrides: Record<string, unknown> = {}) {
  return verifiedSubscription({ ...subscription, ...overrides }, "sub_current", "plan_month");
}

test("new checkout requires opt-in, matching Razorpay mode, both plans, and a webhook secret", () => {
  const configured = {
    SKILLSTITCH_SUBSCRIPTIONS_ENABLED: "true",
    RAZORPAY_SUBSCRIPTIONS_MODE: "test",
    RAZORPAY_KEY_ID: "rzp_test_fixture",
    RAZORPAY_KEY_SECRET: secret,
    RAZORPAY_PRO_MONTHLY_PLAN_ID: "plan_month",
    RAZORPAY_PRO_YEARLY_PLAN_ID: "plan_year",
    RAZORPAY_SUBSCRIPTIONS_WEBHOOK_SECRET: "fixture-webhook",
  };
  assert.equal(billingConfiguration({}).checkoutEnabled, false);
  assert.equal(billingConfiguration(configured).checkoutEnabled, true);
  assert.equal(billingConfiguration({ ...configured, SKILLSTITCH_SUBSCRIPTIONS_ENABLED: "false" }).checkoutEnabled, false);
  assert.equal(billingConfiguration({ ...configured, RAZORPAY_SUBSCRIPTIONS_MODE: "live" }).credentials, null);
  assert.equal(billingConfiguration({ ...configured, RAZORPAY_SUBSCRIPTIONS_WEBHOOK_SECRET: "" }).checkoutEnabled, false);
  assert.equal(billingConfiguration({ ...configured, RAZORPAY_PRO_YEARLY_PLAN_ID: "plan_month" }).checkoutEnabled, false);
});

test("Razorpay plans must match the advertised price, currency, cadence, and ID", () => {
  const monthly = { id: "plan_month", entity: "plan", period: "monthly", interval: 1, item: { amount: 19_900, currency: "INR" } };
  const yearly = { ...monthly, id: "plan_year", period: "yearly", item: { amount: 149_900, currency: "INR" } };
  assert.equal(matchesSubscriptionPlan(monthly, "plan_month", "monthly"), true);
  assert.equal(matchesSubscriptionPlan(yearly, "plan_year", "yearly"), true);
  assert.equal(matchesSubscriptionPlan(monthly, "plan_year", "monthly"), false);
  assert.equal(matchesSubscriptionPlan({ ...monthly, interval: 2 }, "plan_month", "monthly"), false);
  assert.equal(matchesSubscriptionPlan({ ...monthly, item: { amount: 199, currency: "INR" } }, "plan_month", "monthly"), false);
  assert.equal(matchesSubscriptionPlan({ ...monthly, item: { amount: 19_900, currency: "USD" } }, "plan_month", "monthly"), false);
});

test("confirmation requires the authenticated account's stored subscription and Razorpay's payment-first HMAC", () => {
  const confirmation = {
    razorpay_payment_id: "pay_first",
    razorpay_subscription_id: "sub_current",
    razorpay_signature: sign("pay_first|sub_current"),
  };
  assert.equal(verifySubscriptionConfirmation(confirmation, "sub_current", secret), true);
  assert.equal(verifySubscriptionConfirmation(confirmation, "sub_other", secret), false);
  assert.equal(verifySubscriptionConfirmation(confirmation, null, secret), false);
  assert.equal(verifySubscriptionConfirmation({ ...confirmation, razorpay_signature: sign("sub_current|pay_first") }, "sub_current", secret), false);
  assert.equal(verifySubscriptionConfirmation({ ...confirmation, razorpay_signature: "malformed" }, "sub_current", secret), false);
  assert.throws(() => providerSnapshot({ plan_id: "plan_other" }));
  assert.throws(() => providerSnapshot({ id: "sub_other" }));
  assert.throws(() => providerSnapshot({ quantity: 2 }));
});

test("webhook verification authenticates the exact bytes before reading the subscription ID", async () => {
  const text = '{"event": "subscription.charged", "payload":{"subscription":{"entity":{"id":"sub_current","note":"₹"}}}}';
  const raw = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(text)]);
  const bytes = await readBoundedBytes(new Request("https://example.test", { method: "POST", body: raw }), 4096);
  assert.deepEqual(Buffer.from(bytes), raw);
  assert.equal(verifiedWebhookSubscription(bytes, sign(raw), secret), "sub_current");
  assert.throws(() => verifiedWebhookSubscription(bytes, sign(text), secret), /Invalid Razorpay webhook signature/);
  assert.throws(() => verifiedWebhookSubscription(Buffer.from(text + " "), sign(text), secret), /Invalid Razorpay webhook signature/);
  const unrelated = Buffer.from('{"event":"payment.authorized","payload":{}}');
  assert.equal(verifiedWebhookSubscription(unrelated, sign(unrelated), secret), null);
});

test("only a fully paid invoice for the current Razorpay cycle extends verified access", () => {
  const end = new Date(currentEnd * 1000).toISOString();
  assert.equal(paidSubscriptionPeriod(providerSnapshot(), "monthly", [invoice], now), end);
  assert.equal(paidSubscriptionPeriod(providerSnapshot(), "monthly", [{ ...invoice, billing_end: currentStart }], now), null);
  assert.equal(paidSubscriptionPeriod(providerSnapshot(), "monthly", [{ ...invoice, subscription_id: "sub_other" }], now), null);
  assert.equal(paidSubscriptionPeriod(providerSnapshot(), "monthly", [{ ...invoice, amount_paid: 100 }], now), null);
  assert.equal(paidSubscriptionPeriod(providerSnapshot(), "monthly", [{ ...invoice, amount_due: null }], now), end);
  assert.equal(paidSubscriptionPeriod(providerSnapshot(), "monthly", [{ ...invoice, amount_due: undefined }], now), end);
  assert.equal(paidSubscriptionPeriod(providerSnapshot(), "monthly", [{ ...invoice, amount_due: 100 }], now), null);
  assert.equal(paidSubscriptionPeriod(providerSnapshot(), "monthly", [{ ...invoice, amount: 20_000, amount_due: null }], now), null);
  assert.equal(paidSubscriptionPeriod(providerSnapshot(), "monthly", [{ ...invoice, status: "issued", amount_due: 19_900 }], now), null);
  assert.equal(paidSubscriptionPeriod(providerSnapshot({ status: "authenticated", paid_count: 0 }), "monthly", [invoice], now), null);
  assert.equal(paidSubscriptionPeriod(providerSnapshot(), "monthly", [invoice], currentEnd * 1000), null);
});

test("dunning, cancellation, replay and mode changes preserve the paid window boundaries", () => {
  const configuration = { checkoutEnabled: true, mode: "test" } as const;
  const end = paidSubscriptionPeriod(providerSnapshot(), "monthly", [invoice], now);
  const active = { ...row, ...reconcileSubscription(row, providerSnapshot(), end) };
  assert.equal(billingStatus(active, configuration, now).tier, "pro");
  assert.equal(billingStatus(active, { ...configuration, mode: "live" }, now).tier, "free");
  assert.equal(billingStatus(active, configuration, currentEnd * 1000).tier, "free");
  const pending = { ...active, ...reconcileSubscription(active, providerSnapshot({ status: "pending", current_end: currentEnd + 50 }), null) };
  assert.equal(billingStatus(pending, configuration, now).currentPeriodEnd, end);
  const scheduled = { ...pending, ...reconcileSubscription(pending, providerSnapshot({ status: "pending" }), null, true) };
  assert.equal(billingStatus(scheduled, configuration, now).cancelAtPeriodEnd, true);
  const repeated = { ...scheduled, ...reconcileSubscription(scheduled, providerSnapshot({ status: "pending" }), null) };
  assert.equal(billingStatus(repeated, configuration, now).cancelAtPeriodEnd, true);
  const canceled = { ...repeated, ...reconcileSubscription(repeated, providerSnapshot({ status: "cancelled", current_end: null }), null) };
  assert.equal(billingStatus(canceled, configuration, now).tier, "pro");
  assert.equal(billingStatus(canceled, configuration, now).cancelAtPeriodEnd, false);
  assert.equal(reconcileSubscription(canceled, providerSnapshot(), null).status, "cancelled");
  assert.equal(reconcileSubscription(pending, providerSnapshot({ paid_count: 0, current_end: currentEnd - 100 }), null).status, "pending");
});
