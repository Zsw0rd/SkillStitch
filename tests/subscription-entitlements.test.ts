import { strict as assert } from "node:assert";
import { test, type TestContext } from "node:test";
import { createClient } from "@supabase/supabase-js";
import {
  consumeSageBudget, getProFeatureAccess, getSubscriptionAccess, isProAssessment, requireProAccess,
} from "../lib/subscriptionEntitlements";

const user = { id: "00000000-0000-4000-8000-000000000011" };

function configure(test: TestContext, enabled: string, mode: string) {
  for (const [key, value] of Object.entries({
    SKILLSTITCH_SUBSCRIPTIONS_ENABLED: enabled,
    RAZORPAY_SUBSCRIPTIONS_MODE: mode,
    NEXT_PUBLIC_SUPABASE_URL: "https://example.test",
    SUPABASE_SERVICE_ROLE_KEY: "test-service-key",
  })) {
    const previous = process.env[key];
    test.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
    process.env[key] = value;
  }
}

function entitlementsClient(paidThrough: string | null, mode = "test", status = 200) {
  return createClient("https://example.test", "test-public-key", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async input => {
      const url = new URL(String(input));
      assert.equal(url.pathname, "/rest/v1/billing_subscriptions");
      assert.equal(url.searchParams.get("select"), "paid_through");
      assert.equal(url.searchParams.get("user_id"), `eq.${user.id}`);
      assert.equal(url.searchParams.get("mode"), `eq.${mode}`);
      return status === 200
        ? Response.json(paidThrough === null ? [] : [{ paid_through: paidThrough }])
        : Response.json({ message: "Storage unavailable" }, { status });
    } },
  });
}

test("entitlements use the authenticated owner and configured billing mode", async t => {
  configure(t, "true", "live");
  const valid = entitlementsClient("9999-01-01T00:00:00Z", "live");
  assert.deepEqual(await getSubscriptionAccess(valid, user), { enabled: true, tier: "pro" });
  assert.equal(await requireProAccess(valid, user), null);

  for (const paidThrough of [null, "2000-01-01T00:00:00Z"]) {
    const client = entitlementsClient(paidThrough, "live");
    assert.deepEqual(await getSubscriptionAccess(client, user), { enabled: true, tier: "free" });
    const blocked = await requireProAccess(client, user);
    assert.equal(blocked?.status, 403);
    assert.equal(blocked?.headers.get("Cache-Control"), "private, no-store");
    assert.equal((await blocked?.json()).code, "pro_required");
  }
});

test("rollout, demo previews, and billing outages have distinct behavior", async t => {
  configure(t, "false", "test");
  const noBackend = { from() { assert.fail("Unexpected entitlement query"); } } as unknown as ReturnType<typeof createClient>;
  assert.deepEqual(await getSubscriptionAccess(noBackend, user), { enabled: false, tier: "free" });
  assert.equal(await requireProAccess(noBackend, user), null);
  assert.equal(await consumeSageBudget(noBackend, user), null);

  process.env.SKILLSTITCH_SUBSCRIPTIONS_ENABLED = "true";
  const demo = Object.assign({}, noBackend, { __demoToken: "verified-synthetic-session" });
  assert.deepEqual(await getSubscriptionAccess(demo, user), { enabled: true, tier: "free" });
  assert.equal(await requireProAccess(demo, user), null);
  assert.equal(await consumeSageBudget(demo, user), null);

  const unavailable = entitlementsClient(null, "test", 500);
  assert.equal(await getProFeatureAccess(unavailable, user), "unavailable");
  const blocked = await requireProAccess(unavailable, user);
  assert.equal(blocked?.status, 503);
  assert.equal((await blocked?.json()).code, "subscription_unavailable");

  delete process.env.RAZORPAY_SUBSCRIPTIONS_MODE;
  assert.deepEqual(await getSubscriptionAccess(noBackend, user), { enabled: true, tier: "free" });
  assert.equal((await requireProAccess(noBackend, user))?.status, 403);
});

test("Sage enforces the tier limit through the service RPC and fails closed", async t => {
  configure(t, "true", "test");
  let expected = 10;
  let allowance: boolean | null = true;
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    assert.equal(new URL(String(input)).pathname, "/rest/v1/rpc/vf_consume_sage_budget");
    assert.equal(new Headers(init?.headers).get("apikey"), "test-service-key");
    assert.deepEqual(JSON.parse(String(init?.body)), { p_user_id: user.id, p_limit: expected });
    return Response.json(allowance);
  });
  const free = entitlementsClient(null);
  const pro = entitlementsClient("9999-01-01T00:00:00Z");
  assert.equal(await consumeSageBudget(free, user), null);
  allowance = false;
  const limited = await consumeSageBudget(free, user);
  assert.equal(limited?.status, 429);
  const details = await limited?.json();
  assert.equal(details.code, "sage_daily_limit");
  assert.equal(details.upgrade_url, "/pricing");
  assert.equal(limited?.headers.get("Retry-After"), String(details.retry_after));
  assert.ok(details.retry_after > 0 && details.retry_after <= 86400);

  expected = 100;
  const limitedPro = await consumeSageBudget(pro, user);
  assert.equal(limitedPro?.status, 429);
  assert.equal((await limitedPro?.json()).upgrade_url, undefined);
  allowance = null;
  assert.equal((await consumeSageBudget(pro, user))?.status, 503);
});

test("only focused practice and intermediate or harder targeted assessments need Pro", () => {
  assert.equal(isProAssessment("daily", 5), false);
  assert.equal(isProAssessment("practice", 3), false);
  assert.equal(isProAssessment("practice", 1, "focused-skill"), true);
  assert.equal(isProAssessment("skill", 2), false);
  assert.equal(isProAssessment("course", 2), false);
  assert.equal(isProAssessment("skill", 3), true);
  assert.equal(isProAssessment("course", 5), true);
});
