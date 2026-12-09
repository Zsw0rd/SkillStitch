import { expect, test } from "@playwright/test";

const policies = [
  { path: "/privacy", label: "Privacy", heading: "Privacy Policy" },
  { path: "/terms", label: "Terms", heading: "Terms and Conditions" },
  { path: "/refunds", label: "Refunds", heading: "Cancellation and Refund Policy" },
  { path: "/contact", label: "Contact", heading: "Contact and Grievance Redressal" },
];

for (const [width, height] of [[1440, 1000], [355, 820]]) {
  test(`public policies and legal navigation work at ${width}px`, async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width, height });

    for (const path of ["/", "/pricing"]) {
      const response = await page.goto(path, { waitUntil: "domcontentloaded" });
      expect(response?.status(), path).toBe(200);
      const navigation = page.getByRole("navigation", { name: "Legal", exact: true });
      for (const policy of policies) {
        await expect(navigation.getByRole("link", { name: policy.label })).toHaveAttribute("href", policy.path);
      }
    }

    await page.getByRole("navigation", { name: "Legal", exact: true }).getByRole("link", { name: "Privacy" }).press("Enter");
    await expect(page).toHaveURL(/\/privacy$/);

    for (const policy of policies) {
      const response = await page.goto(policy.path, { waitUntil: "domcontentloaded" });
      expect(response?.status(), policy.path).toBe(200);
      expect(response?.headers()["x-robots-tag"] || "").not.toContain("noindex");
      await expect(page.getByRole("heading", { level: 1, name: policy.heading })).toBeVisible();
      await expect(page).toHaveTitle(`${policy.heading} · SkillStitch`);
      await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", `https://skillstitch.in${policy.path}`);
      await expect(page.locator("main time")).toHaveAttribute("datetime", /^\d{4}-\d{2}-\d{2}$/);
      await expect(page.locator("main time").locator("..")).toContainText(/Version \S+/);
      const navigation = page.getByRole("navigation", { name: "Legal pages" });
      await expect(navigation.getByRole("link", { name: policy.label })).toHaveAttribute("aria-current", "page");
      await expect(navigation.getByRole("link")).toHaveCount(policies.length);
      const widthFits = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
      expect(widthFits, policy.path).toBe(true);
    }

    await expect(page.getByRole("link", { name: "hq@skillstitch.in", exact: true }).first()).toHaveAttribute("href", "mailto:hq@skillstitch.in");
  });
}

test("mobile signup discloses privacy and requires separate age and terms confirmations", async ({ page }) => {
  await page.setViewportSize({ width: 355, height: 820 });
  const response = await page.goto("/auth/signup");
  expect(response?.status()).toBe(200);
  await expect(page.getByRole("link", { name: "Privacy Policy" }).first()).toHaveAttribute("href", "/privacy");
  await expect(page.getByRole("link", { name: "Terms and Conditions" }).first()).toHaveAttribute("href", "/terms");

  const age = page.getByRole("checkbox", { name: /I confirm that I am 18/ });
  const terms = page.getByRole("checkbox", { name: /I accept the Terms/ });
  for (const choice of [age, terms]) {
    await expect(choice).not.toBeChecked();
    await expect(choice).toHaveAttribute("required", "");
  }
  await age.check();
  expect(await terms.evaluate(input => input.validity.valueMissing)).toBe(true);
  await terms.check();
  expect(await terms.evaluate(input => input.validity.valueMissing)).toBe(false);
  await expect(page.getByRole("button", { name: "Continue with Google" })).toBeVisible();
});
