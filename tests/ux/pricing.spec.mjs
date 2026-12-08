import { expect, test } from "@playwright/test";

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
