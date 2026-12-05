import {
  checkoutFailure,
  checkoutJson,
  checkoutOrderId,
  checkoutOwnerToken,
  checkoutUserId,
  createOrderInput,
  getRazorpayServer,
  ORDER_OWNER_NOTE,
  readCheckoutJson,
} from "@/lib/razorpayServer";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const userId = await checkoutUserId();
    if (!userId) return checkoutJson({ error: "Sign in to use Razorpay checkout." }, 401);

    const input = createOrderInput.safeParse(await readCheckoutJson(request));
    if (!input.success) {
      return checkoutJson({ error: "Provide an INR amount of at least 100 paise and a receipt of 1–40 characters." }, 400);
    }

    const razorpay = getRazorpayServer();
    if (!razorpay) return checkoutFailure(null);

    const order = await razorpay.client.orders.create({
      ...input.data,
      notes: { [ORDER_OWNER_NOTE]: checkoutOwnerToken(userId, razorpay.keySecret) },
    });
    if (!checkoutOrderId.safeParse(order.id).success || order.amount !== input.data.amount || order.currency !== input.data.currency) {
      return checkoutFailure(null);
    }

    return checkoutJson({ order_id: order.id, amount: order.amount, currency: order.currency });
  } catch (error) {
    return checkoutFailure(error);
  }
}
