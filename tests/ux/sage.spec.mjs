import { expect, test } from "@playwright/test";

test("Sage keeps today's tasks, the inbox, and planning settings easy to reach", async ({ context, page }, info) => {
  const response = await context.request.post("/api/demo/start", { data: { key: process.env.DEMO_ENTRY_KEY, role: 0 } });
  expect(response.status()).toBe(200);
  expect((await context.request.post("/api/demo/lease", { data: { tab: "sage-ux-check" } })).status()).toBe(200);

  const today = "2026-12-08";
  const tomorrow = "2026-12-09";
  const now = `${today}T10:00:00Z`;
  const task = {
    id: "first-task", kind: "practice", skill_name: "SQL", title: "Practice SQL joins", scheduled_date: today,
    minutes: 20, reason: "Practice a weak skill from your roadmap.", status: "pending", reschedule_count: 0,
  };
  const approval = { id: "first-proposal", tool: "generate_plan", summary: "Update your study plan", status: "pending_approval", created_at: now };
  const state = {
    enabled: true, llmEnabled: false, today,
    profile: {
      status: "active", paused_until: null, autonomy: "suggest", timezone: "Asia/Kolkata", last_planned_on: today,
      minutes_by_weekday: [30, 30, 30, 30, 30, 0, 0], max_session_minutes: 30, horizon_days: 7,
      allow_auto_reschedule: true, allow_notifications: true, allow_llm_tools: false, allow_weekly_summary: true,
    },
    plan: { id: "active-plan", version: 2, start_date: today, horizon_days: 7, summary: { totalMinutes: 40, capacityMinutes: 150 } },
    tasks: [task, { ...task, id: "second-task", title: "Review SQL filters", scheduled_date: tomorrow }],
    goals: [], constraints: [], approvals: [approval], actions: [], history: [],
    notifications: [{ id: "reminder", title: "Your study reminder", body: "You have 20 minutes planned.", created_at: now, read_at: null }],
    usage: { calls: 0, tokens: 0, costMicros: 0, callLimit: 10, tokenLimit: 2000 },
  };

  await page.route("**/api/agent/state", route => route.fulfill({ json: state }));
  await page.route("**/api/agent/actions", route => {
    const body = route.request().postDataJSON();
    if (body.op === "approve") {
      expect(body.action_id).toBe(approval.id);
      state.approvals = [];
    } else {
      expect(body.tool).toBe("update_task_status");
      expect(body.args).toEqual({ task_id: task.id, status: "done" });
      task.status = "done";
    }
    return route.fulfill({ json: { message: "Saved." } });
  });

  try {
    await page.goto("/agent");
    const tabs = page.getByRole("tablist", { name: "Sage workspace" });
    const todayTab = tabs.getByRole("tab", { name: "Today" });
    const planTab = tabs.getByRole("tab", { name: "Plan" });
    const inboxTab = tabs.getByRole("tab", { name: "Inbox" });
    const settingsTab = tabs.getByRole("tab", { name: "Settings" });
    await expect(todayTab).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("heading", { name: "Today’s activities" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Study availability" })).toBeHidden();
    await expect(page.getByRole("link", { name: /Open practice for Practice SQL joins/ })).toHaveAttribute("href", "/practice-test");
    await expect(page.getByLabel("Move to another day")).toBeHidden();
    await page.getByText("Task options", { exact: false }).click();
    await expect(page.getByLabel("Move to another day")).toBeVisible();
    await page.screenshot({ path: info.outputPath("sage-today-desktop.png") });

    await todayTab.press("ArrowRight");
    await expect(planTab).toBeFocused();
    await expect(planTab).toHaveAttribute("aria-selected", "true");
    await page.getByRole("textbox", { name: "New goal" }).fill("Practice a second SQL problem");
    await planTab.press("End");
    await expect(settingsTab).toBeFocused();
    await expect(page.getByRole("heading", { name: "Study availability" })).toBeVisible();
    await page.evaluate(() => new Promise(resolve => {
      window.addEventListener("hashchange", () => requestAnimationFrame(resolve), { once: true });
      window.location.hash = "main-content";
    }));
    await expect(settingsTab).toHaveAttribute("aria-selected", "true");
    await settingsTab.press("Home");
    await page.getByRole("button", { name: "Review in inbox" }).click();
    await expect(inboxTab).toBeFocused();
    await expect(page).toHaveURL(/\/agent#inbox$/);
    await page.getByRole("button", { name: "Approve Update your study plan" }).click();
    await expect(page.getByRole("heading", { name: /Needs your approval/ })).toHaveCount(0);
    await expect(page.getByText("Unread: Your study reminder", { exact: true })).toBeVisible();
    await planTab.click();
    await expect(page.getByRole("textbox", { name: "New goal" })).toHaveValue("Practice a second SQL problem");
    await todayTab.click();
    await page.getByRole("button", { name: "Mark done Practice SQL joins" }).click();
    await expect(page.getByText("No activities left for today")).toBeVisible();

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/agent#inbox");
    await expect(inboxTab).toHaveAttribute("aria-selected", "true");
    await todayTab.click();
    await expect(page.getByRole("heading", { name: "Today’s activities" })).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    await page.screenshot({ path: info.outputPath("sage-today-mobile.png") });
  } finally {
    await context.request.post("/api/demo/end").catch(() => {});
  }
});
