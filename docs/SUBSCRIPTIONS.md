# SkillStitch subscriptions

SkillStitch accounts start on Free. StitchUp costs ₹199 per month or ₹1,499 per year. Each interval renews through Razorpay until the learner cancels or the authorization reaches its supported term. Learners manage billing under **Plans & billing** or at `/pricing`.

## Configure an environment

1. Apply the usual release migrations, including `20261205130000_subscriptions.sql`, using the database release workflow in the README. Keep the feature flag off until the migration has been applied.
2. In Razorpay Test Mode, create an INR monthly plan with interval `1` and amount `19900` paise, and a yearly plan with interval `1` and amount `149900` paise. Record their `plan_…` IDs. The app checks the provider plan against its advertised price and interval before starting checkout.
3. Set `RAZORPAY_SUBSCRIPTIONS_MODE=test`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_PRO_MONTHLY_PLAN_ID`, and `RAZORPAY_PRO_YEARLY_PLAN_ID`. Use matching Test Mode credentials and plans. The existing `SUPABASE_SERVICE_ROLE_KEY` must be available on the server. Keep all credentials and plan configuration on the server. Checkout receives the publishable key ID at runtime.
4. Configure a Razorpay Test Mode webhook at `https://<test-host>/api/billing/webhook`. Set the same webhook signing secret in `RAZORPAY_SUBSCRIPTIONS_WEBHOOK_SECRET`. Subscribe to `subscription.authenticated`, `subscription.activated`, `subscription.charged`, `subscription.updated`, `subscription.pending`, `subscription.halted`, `subscription.paused`, `subscription.resumed`, `subscription.cancelled`, `subscription.completed` and `subscription.expired` where offered by Razorpay. Use an HTTPS test host for event delivery.
5. Set `SKILLSTITCH_SUBSCRIPTIONS_ENABLED=true` and restart or redeploy that environment. Confirm the pricing page displays **Test Mode**. An environment with the flag off keeps the existing learning access during migration and closes new sales. Keep the configured mode and keys for webhook synchronization and cancellation of existing provider subscriptions.

If checkout runs behind preview protection, point Razorpay at a public installation of the signed webhook route. On that webhook-only host, leave `RAZORPAY_SUBSCRIPTIONS_MODE` unset, set `RAZORPAY_SUBSCRIPTIONS_WEBHOOK_MODE=test`, and supply only the matching server-side Razorpay credentials and webhook signing secret. The webhook fallback does not publish or enable Test Mode checkout on that host.

## Test checkout and access

- With a dedicated account, open `/pricing`, choose monthly, and complete authorization in Razorpay’s test checkout. Refresh billing status if payment confirmation is pending. StitchUp unlocks after Razorpay reports paid coverage for the active billing period. Repeat for yearly with a separate test account.
- Confirm that Free can take ordinary assessments, maintain a single active roadmap and view evidence. Verify that a paid learner can save and switch roadmaps, use advanced practical checks, download a Skill Passport, use job-gap analysis, and open interview preparation and performance analytics.
- Use the Razorpay test dashboard to simulate a renewal, then confirm the paid-through date advances. Schedule cancellation from the site and confirm access continues through the paid period. Test successful and failed checkout and duplicate webhook delivery. After dismissing unpaid checkout, verify that both a same-interval retry and a switch to the other interval work.
- Sage limits are 10 messages per UTC day on Free and 100 on StitchUp. The existing short-term usage protection still applies.

## Enable Live Mode checkout

1. Confirm Razorpay has approved the production checkout domain. Create Live Mode plans for ₹199 monthly and ₹1,499 yearly, both with interval `1` and currency `INR`. Verify the plan details in Live Mode before enabling sales. Set their IDs in `RAZORPAY_LIVE_PRO_MONTHLY_PLAN_ID` and `RAZORPAY_LIVE_PRO_YEARLY_PLAN_ID`.
2. Set the server-only `RAZORPAY_LIVE_KEY_ID` and `RAZORPAY_LIVE_KEY_SECRET` to a matching Live Mode pair. If both are unset, a matching Live Mode pair in `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET` is also accepted. Keep the existing Test Mode pair in those legacy variables on a shared host.
3. Configure a Razorpay Live Mode webhook at `https://<production-host>/api/billing/webhook/live` with the subscription events listed above. Set its unique signing secret in `RAZORPAY_LIVE_SUBSCRIPTIONS_WEBHOOK_SECRET`. Leave the Test Mode webhook at `/api/billing/webhook`. On a host with both webhooks, set `RAZORPAY_SUBSCRIPTIONS_WEBHOOK_MODE=test` so Test Mode delivery continues after changing the checkout mode.
4. Deploy the webhook configuration with sales off and confirm the Live Mode endpoint accepts correctly signed requests and rejects invalid signatures. Once the plans, production database migrations and webhook are verified, set `RAZORPAY_SUBSCRIPTIONS_MODE=live` and `SKILLSTITCH_SUBSCRIPTIONS_ENABLED=true` in Production and redeploy. The checkout API verifies the selected provider plan before creating a mandate. Only Live Mode payments grant live access.

Before deleting a live subscriber’s account, ensure the mandate is terminal in Razorpay and the local billing row has been synchronized. The database protects against deleting an account while its live mandate is ongoing.

[Razorpay Subscriptions integration](https://razorpay.com/docs/payments/subscriptions/integration-guide/) · [Subscription webhook events](https://razorpay.com/docs/webhooks/subscriptions/)
