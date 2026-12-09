import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import Razorpay from "razorpay";
import { z } from "zod";
import { learnerTermsAccepted } from "@/lib/legalAccount";
import { checkoutJson } from "@/lib/razorpayServer";
import { readBoundedBytes, RequestBodyError } from "@/lib/requestBody";
import { createAdminClient } from "@/lib/supabase/admin";
import { createAuthServerClient } from "@/lib/supabase/server";
import { subscriptionScope } from "@/lib/subscriptionScope";

const authorizationWindowSeconds = 30 * 60;
const subscriptionId = z.string().regex(/^sub_[a-zA-Z0-9]{1,120}$/);
const planId = z.string().regex(/^plan_[a-zA-Z0-9]{1,120}$/);
const paymentId = z.string().regex(/^pay_[a-zA-Z0-9]{1,120}$/);
const signature = z.string().length(64).regex(/^[0-9a-f]+$/i);
const modeInput = z.enum(["test", "live"]);
const intervalInput = z.enum(["monthly", "yearly"]);
const providerStatus = z.enum([
  "created", "authenticated", "active", "pending", "halted", "paused", "cancelled", "completed", "expired",
]);
const unixTime = z.int().min(1).max(253402300799);
const subscriptionInput = z.strictObject({ interval: intervalInput });
const confirmationInput = z.strictObject({
  razorpay_subscription_id: subscriptionId,
  razorpay_payment_id: paymentId,
  razorpay_signature: signature,
});
const providerSubscriptionInput = z.object({
  id: subscriptionId,
  entity: z.literal("subscription"),
  plan_id: planId,
  status: providerStatus,
  quantity: z.literal(1),
  paid_count: z.int().nonnegative(),
  current_start: unixTime.nullish(),
  current_end: unixTime.nullish(),
  expire_by: unixTime.nullish(),
  cancel_at_cycle_end: z.union([z.boolean(), z.literal(0), z.literal(1)]).optional(),
});
const paidInvoiceInput = z.object({
  entity: z.literal("invoice"),
  subscription_id: subscriptionId,
  status: z.literal("paid"),
  payment_id: paymentId,
  amount: z.int().positive(),
  amount_paid: z.int().positive(),
  amount_due: z.literal(0).nullish(),
  currency: z.literal("INR"),
  billing_start: unixTime,
  billing_end: unixTime,
});
const webhookInput = z.object({ event: z.string(), payload: z.unknown() });
const webhookSubscriptionInput = z.object({
  subscription: z.object({ entity: z.object({ id: subscriptionId }) }),
});
const subscriptionPlans = {
  monthly: { amount: 19_900, totalCount: 120 },
  yearly: { amount: 149_900, totalCount: 10 },
} as const;
const checkoutClaimNote = "skillstitch_billing_claim_v1";
const terminalStatuses = new Set(["cancelled", "completed", "expired"]);

type BillingMode = z.infer<typeof modeInput>;
type BillingInterval = z.infer<typeof intervalInput>;
type BillingEnvironment = Readonly<Record<string, string | undefined>>;
type ProviderSubscription = z.infer<typeof providerSubscriptionInput>;
type Confirmation = z.infer<typeof confirmationInput>;
type AdminClient = ReturnType<typeof createAdminClient>;
type BillingProvider = NonNullable<ReturnType<typeof createBillingProvider>>;

export type BillingSubscriptionRow = {
  user_id: string;
  provider_subscription_id: string | null;
  provider_plan_id: string | null;
  mode: BillingMode;
  billing_interval: BillingInterval;
  status: z.infer<typeof providerStatus> | "creating";
  claim_id: string | null;
  paid_through: string | null;
  current_period_end: string | null;
  paid_count: number;
  cancel_at_period_end: boolean;
  revision: number;
};

export type SubscriptionBillingStatus = {
  tier: "free" | "pro";
  status: BillingSubscriptionRow["status"] | null;
  interval: BillingInterval | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  checkoutEnabled: boolean;
  mode: BillingMode | null;
};

type BillingState = Pick<BillingSubscriptionRow, "status" | "paid_through" | "current_period_end" | "paid_count" | "cancel_at_period_end">;

class BillingError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

function billingCredentials(env: BillingEnvironment, mode: BillingMode | null) {
  const liveKeyId = env.RAZORPAY_LIVE_KEY_ID?.trim();
  const liveKeySecret = env.RAZORPAY_LIVE_KEY_SECRET?.trim();
  // Select a credential pair as a unit so partial live configuration fails closed.
  const useLivePair = mode === "live" && (!!liveKeyId || !!liveKeySecret);
  const keyId = useLivePair ? liveKeyId : env.RAZORPAY_KEY_ID?.trim();
  const keySecret = useLivePair ? liveKeySecret : env.RAZORPAY_KEY_SECRET?.trim();
  return mode && keyId?.startsWith(`rzp_${mode}_`) && keySecret ? { keyId, keySecret } : null;
}

function billingWebhookSecret(env: BillingEnvironment, mode: BillingMode | null) {
  const liveSecret = env.RAZORPAY_LIVE_SUBSCRIPTIONS_WEBHOOK_SECRET?.trim();
  const testSecret = env.RAZORPAY_SUBSCRIPTIONS_WEBHOOK_SECRET?.trim();
  // If both endpoints share a signing key, the request signature cannot distinguish them.
  if (liveSecret && liveSecret === testSecret) return undefined;
  if (mode === "live") return liveSecret;
  if (mode === "test") return testSecret;
  return undefined;
}

export function billingConfiguration(env: BillingEnvironment = process.env) {
  const mode = modeInput.safeParse(env.RAZORPAY_SUBSCRIPTIONS_MODE?.trim()).data ?? null;
  const credentials = billingCredentials(env, mode);
  const webhookSecret = billingWebhookSecret(env, mode);
  const monthlyId = mode === "live" ? env.RAZORPAY_LIVE_PRO_MONTHLY_PLAN_ID : env.RAZORPAY_PRO_MONTHLY_PLAN_ID;
  const yearlyId = mode === "live" ? env.RAZORPAY_LIVE_PRO_YEARLY_PLAN_ID : env.RAZORPAY_PRO_YEARLY_PLAN_ID;
  const monthly = planId.safeParse(monthlyId?.trim()).data;
  const yearly = planId.safeParse(yearlyId?.trim()).data;
  const plans = monthly && yearly && monthly !== yearly ? { monthly, yearly } : null;
  const checkoutEnabled = env.SKILLSTITCH_SUBSCRIPTIONS_ENABLED === "true" && !!(credentials && plans && webhookSecret);
  return { mode, credentials, plans, webhookSecret, checkoutEnabled };
}

function createBillingProvider(configuration: ReturnType<typeof billingConfiguration>) {
  const { mode, credentials } = configuration;
  if (!mode || !credentials) return null;
  return {
    mode,
    ...credentials,
    client: new Razorpay({ key_id: credentials.keyId, key_secret: credentials.keySecret }),
  };
}

function webhookBillingConfiguration(endpoint: BillingMode) {
  const legacyMode = process.env.RAZORPAY_SUBSCRIPTIONS_WEBHOOK_MODE?.trim()
    || process.env.RAZORPAY_SUBSCRIPTIONS_MODE?.trim();
  const mode = endpoint === "live" || legacyMode === "test" ? endpoint : undefined;
  return billingConfiguration({ ...process.env, RAZORPAY_SUBSCRIPTIONS_MODE: mode });
}

function validHmac(secret: string, data: string | Uint8Array, provided: unknown) {
  const digest = signature.safeParse(provided);
  return digest.success && timingSafeEqual(
    Buffer.from(digest.data, "hex"),
    createHmac("sha256", secret).update(data).digest(),
  );
}

export function verifySubscriptionConfirmation(confirmation: Confirmation, storedId: string | null, secret: string) {
  return !!storedId && confirmation.razorpay_subscription_id === storedId && validHmac(
    secret,
    `${confirmation.razorpay_payment_id}|${storedId}`,
    confirmation.razorpay_signature,
  );
}

export function verifiedWebhookSubscription(body: Uint8Array, providedSignature: unknown, secret: string) {
  if (!validHmac(secret, body, providedSignature)) {
    throw new BillingError("Invalid Razorpay webhook signature.", 401);
  }
  const event = webhookInput.parse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body)));
  return event.event.startsWith("subscription.")
    ? webhookSubscriptionInput.parse(event.payload).subscription.entity.id
    : null;
}

export function billingStatus(
  row: BillingSubscriptionRow | null,
  configuration: Pick<ReturnType<typeof billingConfiguration>, "checkoutEnabled" | "mode">,
  now = Date.now(),
): SubscriptionBillingStatus {
  const subscription = row?.mode === configuration.mode ? row : null;
  const paidThrough = subscription?.paid_through ?? null;
  return {
    tier: paidThrough && Date.parse(paidThrough) > now ? "pro" : "free",
    status: subscription?.status ?? null,
    interval: subscription?.billing_interval ?? null,
    currentPeriodEnd: paidThrough,
    cancelAtPeriodEnd: subscription?.cancel_at_period_end ?? false,
    checkoutEnabled: configuration.checkoutEnabled,
    mode: configuration.mode,
  };
}

export function matchesSubscriptionPlan(plan: unknown, expectedId: string, interval: BillingInterval) {
  return z.object({
    id: z.literal(expectedId),
    entity: z.literal("plan"),
    period: z.literal(interval),
    interval: z.literal(1),
    item: z.object({ amount: z.literal(subscriptionPlans[interval].amount), currency: z.literal("INR") }),
  }).safeParse(plan).success;
}

export function verifiedSubscription(snapshot: unknown, expectedId: string, expectedPlanId: string): ProviderSubscription {
  const subscription = providerSubscriptionInput.parse(snapshot);
  if (subscription.id !== expectedId || subscription.plan_id !== expectedPlanId) {
    throw new Error("Razorpay returned a different subscription or plan.");
  }
  return subscription;
}

export function paidSubscriptionPeriod(
  subscription: ProviderSubscription,
  interval: BillingInterval,
  invoices: unknown[],
  now = Date.now(),
) {
  const start = subscription.current_start;
  const end = subscription.current_end;
  if (["created", "authenticated", "expired"].includes(subscription.status)) return null;
  if (!subscription.paid_count || !start || !end || start * 1000 > now || end * 1000 <= now || end <= start) return null;
  const matchingInvoice = invoices.some(invoice => {
    const { data } = paidInvoiceInput.safeParse(invoice);
    return data?.subscription_id === subscription.id
      && data.billing_end === end
      && data.billing_start <= now / 1000
      && data.billing_start < end
      && data.amount === subscriptionPlans[interval].amount
      && data.amount_paid === data.amount;
  });
  return matchingInvoice ? new Date(end * 1000).toISOString() : null;
}

export function reconcileSubscription(
  row: BillingSubscriptionRow,
  subscription: ProviderSubscription,
  verifiedPaidThrough: string | null,
  cancellationScheduled = false,
): BillingState {
  // Terminal subscriptions cannot reactivate, and paid invoices never become unpaid on a later snapshot.
  const stale = subscription.paid_count < row.paid_count;
  const status = terminalStatuses.has(row.status) || stale ? row.status : subscription.status;
  const currentPeriodEnd = subscription.current_end && subscription.current_end * 1000;
  return {
    status,
    current_period_end: !stale && currentPeriodEnd && currentPeriodEnd !== Date.parse(row.current_period_end ?? "")
      ? new Date(currentPeriodEnd).toISOString()
      : row.current_period_end,
    paid_count: Math.max(row.paid_count, subscription.paid_count),
    paid_through: verifiedPaidThrough && (!row.paid_through || Date.parse(verifiedPaidThrough) > Date.parse(row.paid_through))
      ? verifiedPaidThrough : row.paid_through,
    cancel_at_period_end: !terminalStatuses.has(status)
      && (row.cancel_at_period_end || cancellationScheduled || !!subscription.cancel_at_cycle_end),
  };
}

async function findSubscription(db: AdminClient, mode: BillingMode, column: "user_id" | "provider_subscription_id", id: string) {
  const { data, error } = await db.from("billing_subscriptions").select("*").eq("mode", mode).eq(column, id)
    .maybeSingle<BillingSubscriptionRow>();
  if (error) throw error;
  return data;
}

async function updateSubscription(db: AdminClient, row: BillingSubscriptionRow, changes: BillingState) {
  const { data, error } = await db.from("billing_subscriptions").update(changes)
    .eq("user_id", row.user_id).eq("mode", row.mode).eq("revision", row.revision)
    .select("*").maybeSingle<BillingSubscriptionRow>();
  if (error) throw error;
  return data;
}

async function paidThroughForSnapshot(provider: BillingProvider, row: BillingSubscriptionRow, subscription: ProviderSubscription) {
  const now = Date.now();
  const start = (subscription.current_start ?? 0) * 1000;
  const end = (subscription.current_end ?? 0) * 1000;
  if (!subscription.paid_count || !start || start > now || end <= now
    || (row.paid_through && end <= Date.parse(row.paid_through))) return null;

  const invoices = await provider.client.invoices.all({ subscription_id: subscription.id, count: 10 });
  // Invoice dates identify the paid cycle even when a late payment reactivates a mandate.
  return paidSubscriptionPeriod(subscription, row.billing_interval, invoices.items, now);
}

async function refreshSubscription(
  db: AdminClient,
  provider: BillingProvider,
  initialRow: BillingSubscriptionRow,
  cancellationScheduled = false,
) {
  const id = initialRow.provider_subscription_id;
  const expectedPlan = initialRow.provider_plan_id;
  if (!id || !expectedPlan) return { row: initialRow, subscription: null };

  let row = initialRow;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const snapshot = await provider.client.subscriptions.fetch(id);
    const subscription = verifiedSubscription(snapshot, id, expectedPlan);
    const verifiedPaidThrough = await paidThroughForSnapshot(provider, row, subscription);
    const changes = reconcileSubscription(row, subscription, verifiedPaidThrough, cancellationScheduled);
    if (Object.entries(changes).every(([key, value]) => row[key as keyof BillingState] === value)) {
      return { row, subscription };
    }
    const updated = await updateSubscription(db, row, changes);
    if (updated) return { row: updated, subscription };

    const latest = await findSubscription(db, provider.mode, "provider_subscription_id", id);
    if (!latest) return { row: null, subscription: null };
    row = latest;
  }
  throw new BillingError("Billing is updating. Try again in a moment.", 409);
}

async function requireUser() {
  const client = await createAuthServerClient();
  const { data: { user }, error } = await client.auth.getUser();
  if (error || !user || user.is_anonymous) throw new BillingError("Sign in to manage your SkillStitch subscription.", 401);
  const { mode, enabled } = subscriptionScope(user);
  const configuration = billingConfiguration({
    ...process.env,
    RAZORPAY_SUBSCRIPTIONS_MODE: mode,
    SKILLSTITCH_SUBSCRIPTIONS_ENABLED: enabled ? "true" : "false",
  });
  return { client, userId: user.id, configuration };
}

function requireSameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) {
    throw new BillingError("Invalid billing request origin.", 403);
  }
}

function billingFailure(error: unknown) {
  if (error instanceof BillingError) return checkoutJson({ error: error.message }, error.status);
  return checkoutJson({ error: "Billing is temporarily unavailable. Try again in a moment." }, 503);
}

export async function billingStatusResponse() {
  try {
    const { userId, configuration } = await requireUser();
    if (!configuration.mode) return checkoutJson(billingStatus(null, configuration));
    const db = createAdminClient();
    const row = await findSubscription(db, configuration.mode, "user_id", userId);
    const provider = createBillingProvider(configuration);
    if (!row?.provider_subscription_id || !provider) return checkoutJson(billingStatus(row, configuration));
    try {
      const refreshed = await refreshSubscription(db, provider, row);
      return checkoutJson(billingStatus(refreshed.row, configuration));
    } catch {
      // An outage must not extend or shorten coverage already verified and stored locally.
      return checkoutJson(billingStatus(row, configuration));
    }
  } catch (error) {
    return billingFailure(error);
  }
}

function subscriptionConflict(message: string): never {
  throw new BillingError(message, 409);
}

type ExistingCheckout = Awaited<ReturnType<typeof refreshSubscription>>;

export async function prepareSubscriptionCheckout(
  { row, subscription }: ExistingCheckout,
  selection: { interval: BillingInterval; planId: string },
  operations: {
    verifyPlan: () => Promise<void>;
    cancel: (id: string, atPeriodEnd: false) => Promise<unknown>;
    refresh: (row: BillingSubscriptionRow) => Promise<ExistingCheckout>;
  },
  now = Date.now(),
) {
  if (row?.paid_through && Date.parse(row.paid_through) > now) {
    subscriptionConflict("Your existing StitchUp access is still active.");
  }
  if (row && row.paid_count > 0 && (!row.current_period_end || Date.parse(row.current_period_end) > now)) {
    subscriptionConflict("Your previous payment is still being verified. Refresh your billing status before opening another checkout.");
  }

  const unpaid = row?.status === "created" && row.paid_count === 0
    && subscription?.status === "created" && subscription.paid_count === 0;
  if (unpaid && row.billing_interval === selection.interval && subscription.plan_id === selection.planId
    && subscription.expire_by && subscription.expire_by * 1000 > now) {
    return subscription.id;
  }
  if (!unpaid && ((row && !terminalStatuses.has(row.status))
    || (subscription && !terminalStatuses.has(subscription.status)))) {
    subscriptionConflict("Your existing subscription is still open. Review its status before starting another.");
  }

  await operations.verifyPlan();
  if (unpaid) {
    try {
      await operations.cancel(subscription.id, false);
    } catch {
      // A concurrent switch may already have closed this attempt. Confirm with Razorpay before replacing it.
    }
    const latest = await operations.refresh(row);
    if (!latest.row || !latest.subscription
      || !terminalStatuses.has(latest.row.status) || !terminalStatuses.has(latest.subscription.status)
      || latest.row.paid_count !== 0 || latest.subscription.paid_count !== 0) {
      subscriptionConflict("Could not close the previous unpaid checkout. Refresh your billing status and try again.");
    }
  }
  return null;
}

export async function subscribeResponse(request: Request) {
  try {
    requireSameOrigin(request);
    const { client, userId, configuration } = await requireUser();
    const parsed = subscriptionInput.safeParse(await readBillingJson(request));
    if (!parsed.success) throw new BillingError("Select monthly or yearly billing.", 400);
    if (!await learnerTermsAccepted(client, userId)) {
      return checkoutJson({ error: "Accept the current SkillStitch Terms to start checkout.", code: "terms_required" }, 403);
    }
    const { interval } = parsed.data;
    const provider = createBillingProvider(configuration);
    if (!configuration.checkoutEnabled || !provider || !configuration.plans) {
      throw new BillingError("Subscription checkout is unavailable.", 503);
    }
    const expectedPlan = configuration.plans[interval];
    const db = createAdminClient();
    const stored = await findSubscription(db, provider.mode, "user_id", userId);
    const existing = stored?.provider_subscription_id
      ? await refreshSubscription(db, provider, stored)
      : { row: null, subscription: null };
    const availableId = await prepareSubscriptionCheckout(existing, { interval, planId: expectedPlan }, {
      verifyPlan: async () => {
        const plan = await provider.client.plans.fetch(expectedPlan);
        if (!matchesSubscriptionPlan(plan, expectedPlan, interval)) throw new Error("Razorpay plan configuration is invalid.");
      },
      cancel: (id, atPeriodEnd) => provider.client.subscriptions.cancel(id, atPeriodEnd),
      refresh: row => refreshSubscription(db, provider, row),
    });
    if (availableId) return checkoutJson({ subscriptionId: availableId, keyId: provider.keyId });

    const claimId = randomUUID();
    const { data: reserved, error } = await db.rpc("vf_reserve_billing_checkout", {
      p_user_id: userId, p_mode: provider.mode, p_interval: interval, p_claim_id: claimId,
    });
    if (error) throw error;
    if (!reserved) subscriptionConflict("A checkout is already being prepared. Try again in a moment.");

    // Without a published ID and customer notifications, an interrupted creation cannot authorise a mandate.
    const raw = await provider.client.subscriptions.create({
      plan_id: expectedPlan,
      total_count: subscriptionPlans[interval].totalCount,
      quantity: 1,
      customer_notify: false,
      expire_by: Math.floor(Date.now() / 1000) + authorizationWindowSeconds,
      notes: { [checkoutClaimNote]: claimId },
    });
    const subscription = verifiedSubscription(raw, raw.id, expectedPlan);
    if (subscription.status !== "created" || subscription.paid_count !== 0 || !subscription.expire_by) {
      throw new Error("Razorpay returned an unexpected checkout state.");
    }
    const { data: saved, error: saveError } = await db.from("billing_subscriptions").update({
      provider_subscription_id: subscription.id, provider_plan_id: expectedPlan, status: "created", claim_id: null,
    }).eq("user_id", userId).eq("mode", provider.mode).eq("claim_id", claimId).eq("status", "creating")
      .select("provider_subscription_id").maybeSingle();
    if (saveError) throw saveError;
    if (!saved) subscriptionConflict("This checkout expired while it was opening. Try again.");
    return checkoutJson({ subscriptionId: subscription.id, keyId: provider.keyId });
  } catch (error) {
    return billingFailure(error);
  }
}

export async function confirmSubscriptionResponse(request: Request) {
  try {
    requireSameOrigin(request);
    const { userId, configuration } = await requireUser();
    const input = confirmationInput.safeParse(await readBillingJson(request));
    if (!input.success) throw new BillingError("Provide valid Razorpay subscription details.", 400);
    const provider = createBillingProvider(configuration);
    if (!provider) throw new BillingError("Razorpay verification is unavailable.", 503);
    const db = createAdminClient();
    const row = await findSubscription(db, provider.mode, "user_id", userId);
    if (!row || !verifySubscriptionConfirmation(input.data, row.provider_subscription_id, provider.keySecret)) {
      throw new BillingError("Razorpay subscription verification failed.", 400);
    }
    const refreshed = await refreshSubscription(db, provider, row);
    return checkoutJson(billingStatus(refreshed.row, configuration));
  } catch (error) {
    return billingFailure(error);
  }
}

export async function cancelSubscriptionResponse(request: Request) {
  try {
    requireSameOrigin(request);
    const { userId, configuration } = await requireUser();
    if (!z.strictObject({}).safeParse(await readBillingJson(request)).success) {
      throw new BillingError("Invalid cancellation request.", 400);
    }
    const provider = createBillingProvider(configuration);
    if (!provider) throw new BillingError("Subscription management is unavailable.", 503);
    const db = createAdminClient();
    const stored = await findSubscription(db, provider.mode, "user_id", userId);
    if (!stored?.provider_subscription_id) throw new BillingError("No subscription was found.", 404);
    const { row, subscription } = await refreshSubscription(db, provider, stored);
    if (!row || !subscription) throw new BillingError("No subscription was found.", 404);
    if (row.cancel_at_period_end || terminalStatuses.has(row.status)) {
      return checkoutJson(billingStatus(row, configuration));
    }
    const atPeriodEnd = billingStatus(row, configuration).tier === "pro";
    let canceled: ProviderSubscription;
    try {
      // With no paid period left, stop the mandate immediately so future retries cannot renew it.
      // The installed Node SDK accepts a boolean, and sends cancel_at_cycle_end: 1.
      const result = await provider.client.subscriptions.cancel(subscription.id, atPeriodEnd);
      canceled = verifiedSubscription(result, subscription.id, subscription.plan_id);
    } catch (error) {
      const latest = await refreshSubscription(db, provider, row);
      if (latest.row && (latest.row.cancel_at_period_end || terminalStatuses.has(latest.row.status))) {
        return checkoutJson(billingStatus(latest.row, configuration));
      }
      throw error;
    }
    if (atPeriodEnd || terminalStatuses.has(canceled.status)) {
      const paidThrough = await paidThroughForSnapshot(provider, row, canceled).catch(() => null);
      const changes = reconcileSubscription(row, canceled, paidThrough, atPeriodEnd);
      const updated = await updateSubscription(db, row, changes);
      if (updated) return checkoutJson(billingStatus(updated, configuration));
    }
    const refreshed = await refreshSubscription(db, provider, row, atPeriodEnd);
    if (refreshed.row && (refreshed.row.cancel_at_period_end || terminalStatuses.has(refreshed.row.status))) {
      return checkoutJson(billingStatus(refreshed.row, configuration));
    }
    return subscriptionConflict("Razorpay is still processing your cancellation. Check your subscription status shortly.");
  } catch (error) {
    return billingFailure(error);
  }
}

export async function subscriptionWebhookResponse(request: Request, endpoint: BillingMode) {
  try {
    const configuration = webhookBillingConfiguration(endpoint);
    const provider = createBillingProvider(configuration);
    if (!provider || !configuration.webhookSecret) throw new BillingError("Subscription webhooks are unavailable.", 503);
    const raw = await readBoundedBytes(request, 64 * 1024);
    let id: string | null;
    try {
      id = verifiedWebhookSubscription(raw, request.headers.get("x-razorpay-signature"), configuration.webhookSecret);
    } catch (error) {
      if (error instanceof BillingError) throw error;
      throw new BillingError("Invalid Razorpay webhook payload.", 400);
    }
    if (id) {
      const db = createAdminClient();
      const row = await findSubscription(db, provider.mode, "provider_subscription_id", id);
      if (row) await refreshSubscription(db, provider, row);
    }
    return checkoutJson({ received: true });
  } catch (error) {
    if (error instanceof RequestBodyError) {
      return checkoutJson({ error: "Razorpay webhook payload is too large." }, error.status);
    }
    return billingFailure(error);
  }
}

async function readBillingJson(request: Request): Promise<unknown> {
  const contentType = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (contentType !== "application/json") throw new BillingError("Send a JSON billing request.", 415);
  try {
    const bytes = await readBoundedBytes(request, 4096);
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch (error) {
    throw new BillingError("Invalid billing request.", error instanceof RequestBodyError ? error.status : 400);
  }
}
