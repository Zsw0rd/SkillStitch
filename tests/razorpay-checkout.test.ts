import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import {
  checkoutFailure,
  checkoutOrderId,
  checkoutOwnerToken,
  createOrderInput,
  ORDER_OWNER_NOTE,
  readCheckoutJson,
  verifyCheckoutOrder,
  verifyPaymentInput,
} from "../lib/razorpayServer";

test("Razorpay orders require whole, safe INR paise and a trimmed receipt", () => {
  const input = { amount: 100, currency: "INR", receipt: "  test receipt  " };
  assert.deepEqual(createOrderInput.parse(input), { ...input, receipt: "test receipt" });
  for (const amount of [99, -100, 100.5, "100", Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(createOrderInput.safeParse({ ...input, amount }).success, false);
  }
  assert.equal(createOrderInput.safeParse({ ...input, currency: "USD" }).success, false);
  assert.equal(createOrderInput.safeParse({ ...input, receipt: " " }).success, false);
  assert.equal(createOrderInput.safeParse({ ...input, receipt: "a".repeat(41) }).success, false);
});

test("Razorpay checkout only parses bounded JSON requests", async () => {
  function request(body: string, contentType = "application/json") {
    return new Request("https://skillstitch.test/api/create-order", {
      method: "POST",
      headers: { "Content-Type": contentType },
      body,
    });
  }
  assert.deepEqual(await readCheckoutJson(request('{"amount":100}')), { amount: 100 });
  assert.equal(await readCheckoutJson(request('{"amount":100}', "text/plain")), null);
  assert.equal(await readCheckoutJson(request('{"amount":')), null);
  assert.equal(await readCheckoutJson(request(JSON.stringify("x".repeat(4096)))), null);
});

test("Razorpay verification requires the fetched order, its authenticated owner, and an authentic signature", async () => {
  const secret = "unit-test-secret";
  const userId = "buyer-1";
  const order = { id: "order_Test1", notes: { [ORDER_OWNER_NOTE]: checkoutOwnerToken(userId, secret) } };
  const paymentId = "pay_Test1";
  const signature = createHmac("sha256", secret).update(`order_Test1|${paymentId}`).digest("hex");
  const payment = verifyPaymentInput.parse({
    razorpay_order_id: order.id,
    razorpay_payment_id: paymentId,
    razorpay_signature: signature,
  });

  const fetchOrder = async (id: string) => {
    assert.equal(id, order.id);
    return order;
  };
  const unavailableOrder = async () => assert.fail("Invalid signatures should skip the Razorpay lookup");
  assert.equal(await verifyCheckoutOrder(fetchOrder, payment, userId, secret), true);
  assert.equal(await verifyCheckoutOrder(fetchOrder, payment, "buyer-2", secret), false);
  assert.equal(await verifyCheckoutOrder(async () => ({ id: order.id }), payment, userId, secret), false);
  assert.equal(await verifyCheckoutOrder(async () => ({ ...order, id: "order_Test2" }), payment, userId, secret), false);
  assert.equal(await verifyCheckoutOrder(unavailableOrder, { ...payment, razorpay_payment_id: "pay_Test2" }, userId, secret), false);
  assert.equal(await verifyCheckoutOrder(unavailableOrder, { ...payment, razorpay_order_id: "order_Unknown", razorpay_signature: "0".repeat(64) }, userId, secret), false);
  assert.equal(checkoutOrderId.safeParse(order.id).success, true);
  assert.equal(checkoutOrderId.safeParse("pay_Test1").success, false);
  assert.equal(verifyPaymentInput.safeParse({ ...payment, razorpay_order_id: "pay_Test1" }).success, false);
  assert.equal(verifyPaymentInput.safeParse({ ...payment, razorpay_signature: "g".repeat(64) }).success, false);
  assert.equal(verifyPaymentInput.safeParse({ ...payment, razorpay_signature: signature + "\n" }).success, false);
});

test("Razorpay authentication errors map to 401 without exposing upstream details", async () => {
  const error = { statusCode: 400, error: { description: "Authentication failed: upstream detail" } };
  const response = checkoutFailure(error);
  assert.equal(response.status, 401);
  assert.equal(response.headers.get("Cache-Control"), "private, no-store");
  assert.deepEqual(await response.json(), { error: "Razorpay authentication failed." });
  assert.equal(checkoutFailure({ statusCode: 400, error: { description: "Other upstream error" } }).status, 500);
});
