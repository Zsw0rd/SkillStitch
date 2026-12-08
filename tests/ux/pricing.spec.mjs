import { expect, test } from "@playwright/test";

test.describe("expired Razorpay mandate", () => {
  test.use({ timezoneId: "Asia/Kolkata" });

  for (const { tier, currentPeriodEnd, plan, expected, unexpected } of [
    {
      tier: "pro", currentPeriodEnd: "2027-12-07T12:00:00Z", plan: "StitchUp",
      expected: "StitchUp access ends: 7 December 2027", unexpected: "expired",
    },
    {
      tier: "free", currentPeriodEnd: "2026-12-07T12:00:00Z", plan: "SkillStitch Free",
      expected: "StitchUp access expired.", unexpected: "StitchUp access ends",
    },
  ]) {
    test(`pricing shows the correct access status for ${plan}`, async ({ page }) => {
      await page.clock.setFixedTime(new Date("2026-12-08T12:00:00Z"));
      await page.route("**/api/billing/status", route => route.fulfill({ json: {
        tier, status: "expired", interval: "yearly", currentPeriodEnd,
        cancelAtPeriodEnd: false, checkoutEnabled: true, mode: "live",
      } }));

      await page.goto("/pricing");
      const summary = page.getByRole("status").filter({ hasText: plan });
      await expect(summary.getByText(plan, { exact: true })).toBeVisible();
      await expect(summary).toContainText(expected);
      await expect(summary).not.toContainText(unexpected);
    });
  }
});

test("StitchUp checkout can switch both ways after dismissal", async ({ page }) => {
  const attempted = [];
  let pending = null;
  await page.route("**/api/billing/status", route => route.fulfill({ json: {
    tier: "free", status: pending ? "created" : null, interval: pending, currentPeriodEnd: null,
    cancelAtPeriodEnd: false, checkoutEnabled: true, mode: "test",
  } }));
  await page.route("**/api/billing/subscribe", route => {
    pending = route.request().postDataJSON().interval;
    attempted.push(pending);
    return route.fulfill({ json: { subscriptionId: `sub_${pending}`, keyId: "rzp_test_fixture" } });
  });
  await page.addInitScript(() => {
    window.Razorpay = class {
      constructor(options) { this.options = options; }
      on() {}
      open() {
        const checkout = document.createElement("button");
        checkout.textContent = `Dismiss ${this.options.description}`;
        checkout.addEventListener("click", () => {
          checkout.remove();
          this.options.modal.ondismiss();
        });
        document.body.prepend(checkout);
      }
    };
  });

  await page.goto("/pricing");
  await expect(page.getByRole("heading", { name: "StitchUp", exact: true })).toBeVisible();
  const monthly = page.getByRole("button", { name: "Monthly", exact: true });
  const yearly = page.getByRole("button", { name: "Yearly", exact: true });
  const continueToCheckout = page.getByRole("button", { name: "Continue to Razorpay" });

  await monthly.click();
  await continueToCheckout.click();
  await page.getByRole("button", { name: "Dismiss StitchUp · monthly" }).click();
  await expect(page.getByRole("button", { name: "Resume checkout" })).toBeEnabled();

  await page.reload();
  await expect(monthly).toHaveAttribute("aria-pressed", "true");
  await yearly.click();
  await continueToCheckout.click();
  await page.getByRole("button", { name: "Dismiss StitchUp · yearly" }).click();

  await monthly.click();
  await continueToCheckout.click();
  await page.getByRole("button", { name: "Dismiss StitchUp · monthly" }).click();
  expect(attempted).toEqual(["monthly", "yearly", "monthly"]);
});
