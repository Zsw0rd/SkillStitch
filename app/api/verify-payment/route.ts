import {
  checkoutFailure,
  checkoutJson,
  checkoutUserId,
  getRazorpayServer,
  readCheckoutJson,
  verifyCheckoutOrder,
  verifyPaymentInput,
} from "@/lib/razorpayServer";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const userId = await checkoutUserId();
    if (!userId) return checkoutJson({ error: "Sign in to verify your Razorpay payment." }, 401);

    const input = verifyPaymentInput.safeParse(await readCheckoutJson(request));
    if (!input.success) return checkoutJson({ error: "Provide valid Razorpay payment details." }, 400);

    const razorpay = getRazorpayServer();
    if (!razorpay) return checkoutFailure(null);

    if (!await verifyCheckoutOrder(orderId => razorpay.client.orders.fetch(orderId), input.data, userId, razorpay.keySecret)) {
      return checkoutJson({ error: "Razorpay payment verification failed." }, 400);
    }

    return checkoutJson({ success: true });
  } catch (error) {
    return checkoutFailure(error);
  }
}
