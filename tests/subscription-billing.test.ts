import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import { POST as liveWebhook } from "../app/api/billing/webhook/live/route";
import { POST as testWebhook } from "../app/api/billing/webhook/route";
import { readBoundedBytes } from "../lib/requestBody";
import {
  billingConfiguration,
  billingStatus,
  matchesSubscriptionPlan,
  paidSubscriptionPeriod,
  prepareSubscriptionCheckout,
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
const testConfig = {
  SKILLSTITCH_SUBSCRIPTIONS_ENABLED: "true",
  RAZORPAY_SUBSCRIPTIONS_MODE: "test",
  RAZORPAY_KEY_ID: "rzp_test_fixture",
  RAZORPAY_KEY_SECRET: secret,
  RAZORPAY_PRO_MONTHLY_PLAN_ID: "plan_month",
  RAZORPAY_PRO_YEARLY_PLAN_ID: "plan_year",
  RAZORPAY_SUBSCRIPTIONS_WEBHOOK_SECRET: "fixture-webhook",
};
const liveConfig = {
  RAZORPAY_SUBSCRIPTIONS_MODE: "live",
  RAZORPAY_LIVE_KEY_ID: "rzp_live_fixture",
  RAZORPAY_LIVE_KEY_SECRET: "live-fixture-secret",
  RAZORPAY_LIVE_PRO_MONTHLY_PLAN_ID: "plan_livemonth",
  RAZORPAY_LIVE_PRO_YEARLY_PLAN_ID: "plan_liveyear",
  RAZORPAY_LIVE_SUBSCRIPTIONS_WEBHOOK_SECRET: "live-fixture-webhook",
};

function providerSnapshot(overrides: Record<string, unknown> = {}) {
  return verifiedSubscription({ ...subscription, ...overrides }, "sub_current", "plan_month");
}

test("new checkout requires opt-in, matching Razorpay mode, both plans, and a webhook secret", () => {
  assert.equal(billingConfiguration({}).checkoutEnabled, false);
  assert.equal(billingConfiguration(testConfig).checkoutEnabled, true);
  assert.equal(billingConfiguration({ ...testConfig, SKILLSTITCH_SUBSCRIPTIONS_ENABLED: "false" }).checkoutEnabled, false);
  assert.equal(billingConfiguration({ ...testConfig, RAZORPAY_SUBSCRIPTIONS_MODE: "live" }).credentials, null);
  assert.equal(billingConfiguration({ ...testConfig, RAZORPAY_SUBSCRIPTIONS_WEBHOOK_SECRET: "" }).checkoutEnabled, false);
  assert.equal(billingConfiguration({ ...testConfig, RAZORPAY_PRO_YEARLY_PLAN_ID: "plan_month" }).checkoutEnabled, false);
});

test("live checkout requires its own plans and signing secret and selects an entire API pair", () => {
  const env = { ...testConfig, ...liveConfig };
  const configuration = billingConfiguration(env);
  assert.equal(configuration.checkoutEnabled, true);
  assert.deepEqual(configuration.credentials, { keyId: "rzp_live_fixture", keySecret: "live-fixture-secret" });
  assert.deepEqual(configuration.plans, { monthly: "plan_livemonth", yearly: "plan_liveyear" });
  assert.equal(configuration.webhookSecret, liveConfig.RAZORPAY_LIVE_SUBSCRIPTIONS_WEBHOOK_SECRET);

  const legacy = {
    ...env, RAZORPAY_KEY_ID: "rzp_live_legacy", RAZORPAY_KEY_SECRET: "legacy-fixture-secret",
    RAZORPAY_LIVE_KEY_ID: undefined, RAZORPAY_LIVE_KEY_SECRET: undefined,
  };
  assert.deepEqual(billingConfiguration(legacy).credentials, {
    keyId: "rzp_live_legacy", keySecret: "legacy-fixture-secret",
  });
  assert.equal(billingConfiguration({ ...legacy, RAZORPAY_LIVE_KEY_ID: "rzp_live_fixture" }).credentials, null);
  assert.equal(billingConfiguration({ ...legacy, RAZORPAY_LIVE_KEY_SECRET: "partial-secret" }).credentials, null);
  assert.equal(billingConfiguration({ ...env, RAZORPAY_LIVE_KEY_ID: "rzp_test_wrong" }).checkoutEnabled, false);
  assert.equal(billingConfiguration({ ...env, RAZORPAY_LIVE_PRO_MONTHLY_PLAN_ID: undefined }).checkoutEnabled, false);
  assert.equal(billingConfiguration({ ...env, RAZORPAY_LIVE_PRO_YEARLY_PLAN_ID: undefined }).checkoutEnabled, false);
  assert.equal(billingConfiguration({ ...env, RAZORPAY_LIVE_SUBSCRIPTIONS_WEBHOOK_SECRET: undefined }).checkoutEnabled, false);
  assert.equal(billingConfiguration({ ...env, SKILLSTITCH_SUBSCRIPTIONS_ENABLED: "false" }).checkoutEnabled, false);
  assert.deepEqual(billingConfiguration({ ...liveConfig, ...testConfig }), billingConfiguration(testConfig));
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

test("an unpaid checkout can resume or switch from either interval after Razorpay closes it", async () => {
  for (const [initial, next] of [["monthly", "yearly"], ["yearly", "monthly"]] as const) {
    const planId = initial === "monthly" ? "plan_month" : "plan_year";
    const requestedPlan = next === "monthly" ? "plan_month" : "plan_year";
    const existingRow = { ...row, billing_interval: initial, provider_plan_id: planId };
    const pending = verifiedSubscription({ ...subscription, plan_id: planId, status: "created", paid_count: 0,
      expire_by: now / 1000 + 60 }, subscription.id, planId);
    const calls: unknown[] = [];
    const operations = {
      verifyPlan: async () => { calls.push("verify new plan"); },
      cancel: async (id: string, atPeriodEnd: false) => { calls.push([id, atPeriodEnd]); },
      refresh: async (previous: BillingSubscriptionRow) => {
        calls.push("verify old checkout is closed");
        assert.equal(previous, existingRow);
        return { row: { ...existingRow, status: "cancelled" as const }, subscription: { ...pending, status: "cancelled" as const } };
      },
    };

    assert.equal(await prepareSubscriptionCheckout({ row: existingRow, subscription: pending },
      { interval: initial, planId }, operations, now), pending.id);
    assert.deepEqual(calls, []);
    assert.equal(await prepareSubscriptionCheckout({ row: existingRow, subscription: pending },
      { interval: next, planId: requestedPlan }, operations, now), null);
    assert.deepEqual(calls, ["verify new plan", [pending.id, false], "verify old checkout is closed"]);
  }
});

test("switching blocks an open authorization or a payment that settles while checkout closes", async () => {
  const selection = { interval: "yearly", planId: "plan_year" } as const;
  const pending = providerSnapshot({ status: "created", paid_count: 0, expire_by: now / 1000 + 60 });
  const authorized = providerSnapshot({ status: "authenticated", paid_count: 0 });
  const cancelledWithPayment = providerSnapshot({ status: "cancelled", paid_count: 1 });
  const blockedStates = [
    { ...row, status: "authenticated" as const },
    { ...row, ...reconcileSubscription(row, cancelledWithPayment, null) },
  ];
  const operations = {
    verifyPlan: async () => {},
    cancel: async () => { throw new Error("Cancellation unconfirmed"); },
    refresh: async () => ({ row: blockedStates[0], subscription: authorized }),
  };
  await assert.rejects(prepareSubscriptionCheckout({ row, subscription: pending }, selection, operations, now),
    /Could not close the previous unpaid checkout/);
  await assert.rejects(prepareSubscriptionCheckout({ row, subscription: pending }, selection, {
    ...operations,
    refresh: async () => ({ row: blockedStates[1], subscription: cancelledWithPayment }),
  }, now), /Could not close the previous unpaid checkout/);
  await assert.rejects(prepareSubscriptionCheckout({ row: blockedStates[0], subscription: authorized }, selection, operations, now),
    /existing subscription is still open/);
  await assert.rejects(prepareSubscriptionCheckout({ row: blockedStates[1], subscription: cancelledWithPayment }, selection, operations, now),
    /previous payment is still being verified/);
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

test("live and legacy webhooks verify their own raw signatures before looking up only their mode", async (t) => {
  const env = {
    ...testConfig, ...liveConfig,
    SKILLSTITCH_SUBSCRIPTIONS_ENABLED: "false",
    RAZORPAY_SUBSCRIPTIONS_WEBHOOK_MODE: "test",
    NEXT_PUBLIC_SUPABASE_URL: "https://billing-fixture.example.test",
    SUPABASE_SERVICE_ROLE_KEY: "fixture-service-role",
  };
  const prior = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
  Object.assign(process.env, env);
  t.after(() => {
    for (const [key, value] of Object.entries(prior)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  const queries: string[] = [];
  t.mock.method(globalThis, "fetch", async (resource: string) => {
    const url = new URL(resource);
    assert.equal(url.origin, env.NEXT_PUBLIC_SUPABASE_URL);
    assert.equal(url.pathname, "/rest/v1/billing_subscriptions");
    assert.equal(url.searchParams.get("provider_subscription_id"), "eq.sub_current");
    queries.push(url.searchParams.get("mode") ?? "");
    return Response.json([]);
  });
  const raw = Buffer.from('{"event": "subscription.charged", "payload":{"subscription":{"entity":{"id":"sub_current"}}}}');
  const request = (secret: string) => new Request("https://billing.example.test", {
    method: "POST",
    headers: { "x-razorpay-signature": createHmac("sha256", secret).update(raw).digest("hex") },
    body: raw,
  });
  const testSecret = env.RAZORPAY_SUBSCRIPTIONS_WEBHOOK_SECRET;
  const liveSecret = env.RAZORPAY_LIVE_SUBSCRIPTIONS_WEBHOOK_SECRET;
  assert.equal((await liveWebhook(request(testSecret))).status, 401);
  assert.equal((await testWebhook(request(liveSecret))).status, 401);
  assert.deepEqual(queries, []);
  assert.equal((await liveWebhook(request(liveSecret))).status, 200);
  assert.equal((await testWebhook(request(testSecret))).status, 200);
  assert.deepEqual(queries, ["eq.live", "eq.test"]);

  delete process.env.RAZORPAY_LIVE_SUBSCRIPTIONS_WEBHOOK_SECRET;
  assert.equal((await liveWebhook(request(testSecret))).status, 503);
  process.env.RAZORPAY_LIVE_SUBSCRIPTIONS_WEBHOOK_SECRET = testSecret;
  assert.equal((await liveWebhook(request(testSecret))).status, 503);
  assert.equal((await testWebhook(request(testSecret))).status, 503);
  process.env.RAZORPAY_LIVE_SUBSCRIPTIONS_WEBHOOK_SECRET = liveSecret;
  delete process.env.RAZORPAY_SUBSCRIPTIONS_WEBHOOK_MODE;
  assert.equal((await testWebhook(request(testSecret))).status, 503);
  delete process.env.RAZORPAY_SUBSCRIPTIONS_MODE;
  assert.equal((await liveWebhook(request(liveSecret))).status, 200);
  assert.deepEqual(queries, ["eq.live", "eq.test", "eq.live"]);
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
