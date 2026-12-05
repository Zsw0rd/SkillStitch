import { subscriptionWebhookResponse } from "@/lib/subscriptionBillingServer";

export const runtime = "nodejs";

export function POST(request: Request) {
  return subscriptionWebhookResponse(request, "live");
}
