import { createHmac, timingSafeEqual } from "node:crypto";
import Razorpay from "razorpay";
import { z } from "zod";
import { createAuthServerClient } from "@/lib/supabase/server";
import { readBoundedText } from "@/lib/requestBody";

export const ORDER_OWNER_NOTE = "skillstitch_checkout_owner_v1";
const MAX_CHECKOUT_BODY_BYTES = 4096;
const HEX_DIGEST = /^[0-9a-f]{64}$/i;

export const createOrderInput = z.strictObject({
  amount: z.int().min(100),
  currency: z.literal("INR"),
  receipt: z.string().trim().min(1).max(40),
});

export const checkoutOrderId = z.string().regex(/^order_[a-zA-Z0-9]{1,120}$/);

export const verifyPaymentInput = z.strictObject({
  razorpay_order_id: checkoutOrderId,
  razorpay_payment_id: z.string().regex(/^pay_[a-zA-Z0-9]{1,120}$/),
  razorpay_signature: z.string().refine(isCheckoutDigest),
});

export function checkoutJson(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function readCheckoutJson(request: Request): Promise<unknown> {
  const contentType = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (contentType !== "application/json") return null;
  try {
    return JSON.parse(await readBoundedText(request, MAX_CHECKOUT_BODY_BYTES));
  } catch {
    return null;
  }
}

export async function checkoutUserId(client?: Awaited<ReturnType<typeof createAuthServerClient>>) {
  const authClient = client ?? await createAuthServerClient();
  const { data: { user }, error } = await authClient.auth.getUser();
  return !error && user && !user.is_anonymous ? user.id : null;
}

export function getRazorpayServer() {
  const keyId = process.env.RAZORPAY_KEY_ID?.trim();
  const keySecret = process.env.RAZORPAY_KEY_SECRET?.trim();
  if (!keyId?.startsWith("rzp_test_") || !keySecret) return null;

  return { client: new Razorpay({ key_id: keyId, key_secret: keySecret }), keySecret };
}

export function checkoutOwnerToken(userId: string, secret: string) {
  return createHmac("sha256", secret).update(`skillstitch/razorpay/order-owner/v1\0${userId}`).digest("hex");
}

function isCheckoutDigest(value: unknown): value is string {
  return typeof value === "string" && value.length === 64 && HEX_DIGEST.test(value);
}

function checkoutDigestsMatch(actual: unknown, expected: string) {
  return isCheckoutDigest(actual) && timingSafeEqual(Buffer.from(actual, "hex"), Buffer.from(expected, "hex"));
}

export async function verifyCheckoutOrder(
  fetchOrder: (orderId: string) => Promise<{ id: string; notes?: Record<string, unknown> }>,
  payment: z.infer<typeof verifyPaymentInput>,
  userId: string,
  secret: string,
) {
  const signatureMatches = (orderId: string) => checkoutDigestsMatch(
    payment.razorpay_signature,
    createHmac("sha256", secret).update(`${orderId}|${payment.razorpay_payment_id}`).digest("hex"),
  );

  // The submitted ID is only used to reject invalid signatures before contacting Razorpay.
  if (!signatureMatches(payment.razorpay_order_id)) return false;

  const order = await fetchOrder(payment.razorpay_order_id);
  if (order.id !== payment.razorpay_order_id
    || !checkoutDigestsMatch(order.notes?.[ORDER_OWNER_NOTE], checkoutOwnerToken(userId, secret))) {
    return false;
  }
  return signatureMatches(order.id);
}

export function checkoutFailure(error: unknown) {
  // The SDK normalizes upstream HTTP errors into { statusCode, error }.
  const upstream = error as { statusCode?: number | string; error?: { description?: unknown } } | null;
  const description = upstream?.error?.description;
  if (String(upstream?.statusCode) === "401"
    || (String(upstream?.statusCode) === "400" && typeof description === "string" && /authentication failed/i.test(description))) {
    return checkoutJson({ error: "Razorpay authentication failed." }, 401);
  }
  return checkoutJson({ error: "Razorpay checkout is temporarily unavailable." }, 500);
}
