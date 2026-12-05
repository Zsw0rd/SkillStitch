import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import test from "node:test";
import { subscriptionScope } from "../lib/subscriptionScope";

test("hosted subscription pilot is isolated to one verified learner and Test Mode", () => {
  const learner = { email: "Pilot@example.test", email_confirmed_at: "2026-12-05T00:00:00Z" };
  const env = {
    RAZORPAY_SUBSCRIPTIONS_WEBHOOK_MODE: "test",
    RAZORPAY_SUBSCRIPTIONS_TEST_LEARNER_HASH: createHash("sha256").update("pilot@example.test").digest("hex"),
  };
  assert.deepEqual(subscriptionScope(learner, env), { enabled: true, mode: "test" });
  assert.deepEqual(subscriptionScope({ ...learner, email_confirmed_at: undefined }, env), { enabled: false, mode: undefined });
  assert.deepEqual(subscriptionScope({ ...learner, email: "other@example.test" }, env), { enabled: false, mode: undefined });
  assert.deepEqual(subscriptionScope(learner, { ...env, RAZORPAY_SUBSCRIPTIONS_MODE: "live" }), { enabled: false, mode: "live" });
});
