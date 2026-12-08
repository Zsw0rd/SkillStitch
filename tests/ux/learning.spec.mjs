import { test, expect } from "@playwright/test";
const pageErrors=new WeakMap();

test.beforeEach(async({context,page})=>{
  const errors=[]; pageErrors.set(page,errors); page.on("pageerror",error=>errors.push(error.message));
  const response=await context.request.post("/api/demo/start",{data:{key:process.env.DEMO_ENTRY_KEY,role:0}});
  expect(response.status()).toBe(200);
  expect((await context.request.post("/api/demo/lease",{data:{tab:"isolated-ux-check"}})).status()).toBe(200);
});
test.afterEach(async({context,page})=>{await context.request.post("/api/demo/end").catch(()=>{}); expect(pageErrors.get(page)||[]).toEqual([]);});

test("overview exposes a useful learning sequence and practical navigation",async({page},info)=>{
  await page.goto("/dashboard");
  await expect(page.getByRole("heading",{name:"This week’s route"})).toBeVisible();
  await expect(page.getByRole("link",{name:"Open practical studio",exact:true})).toBeVisible();
  const mainNavigation=page.getByRole("navigation",{name:"Main navigation"});
  const categories=[
    ["Career",["Career explorer","Resume studio","Job preparation"]],
    ["Roadmap",["Learning roadmap","Saved roadmaps"]],
    ["Practice",["Daily assessment","Practice lab","Practical studio"]],
    ["Progress",["Learning progress","Skill Passport"]],
    ["Guidance",["Mentor space","Sage agent"]],
  ];
  await expect(mainNavigation.getByRole("link")).toHaveText(["Overview"]);
  await expect(mainNavigation.getByRole("link",{name:"Overview"})).toHaveAttribute("aria-current","page");
  await expect(mainNavigation.getByRole("button")).toHaveText(categories.map(([name])=>name));
  for(const [name] of categories){
    await expect(mainNavigation.getByRole("button",{name,exact:true})).toHaveAttribute("aria-expanded","false");
  }
  await expect(page.getByText("XP tracks participation, not job readiness.")).toBeVisible();
  await page.screenshot({path:info.outputPath("overview-desktop.png"),fullPage:true});

  const career=mainNavigation.getByRole("button",{name:"Career",exact:true});
  await career.press("Enter");
  await expect(career).toHaveAttribute("aria-expanded","true");
  await expect(mainNavigation.getByRole("link",{name:"Job preparation"})).toBeVisible();
  await career.press("Space");
  await expect(career).toHaveAttribute("aria-expanded","false");
  await expect(mainNavigation.getByRole("link",{name:"Job preparation"})).toHaveCount(0);

  let previous;
  for(const [name, destinations] of categories){
    const category=mainNavigation.getByRole("button",{name,exact:true});
    await category.click();
    await expect(category).toHaveAttribute("aria-expanded","true");
    if(previous) await expect(previous).toHaveAttribute("aria-expanded","false");
    const panelId=await category.getAttribute("aria-controls");
    expect(panelId).toBeTruthy();
    const panel=mainNavigation.locator("[id="+JSON.stringify(panelId)+"]");
    await expect(panel.getByRole("link")).toHaveText(destinations);
    previous=category;
  }

  const practice=mainNavigation.getByRole("button",{name:"Practice",exact:true});
  await practice.click();
  await mainNavigation.getByRole("link",{name:"Daily assessment",exact:true}).click();
  const practiceTools=page.getByRole("navigation",{name:"Practice tools"});
  await expect(practice).toHaveAttribute("aria-expanded","true");
  await expect(mainNavigation.getByRole("link",{name:"Daily assessment",exact:true})).toHaveAttribute("aria-current","page");
  await expect(practiceTools.getByRole("link",{name:"Daily assessment"})).toHaveAttribute("aria-current","page");
  await practiceTools.getByRole("link",{name:"Practical studio"}).click();
  await expect(page).toHaveURL(/\/practical$/);
  await expect(practiceTools.getByRole("link",{name:"Practical studio"})).toHaveAttribute("aria-current","page");
  await expect(mainNavigation.getByRole("link",{name:"Practical studio",exact:true})).toHaveAttribute("aria-current","page");
});

test("workspace links preserve the document and navigation while switching features", async ({page}) => {
  await page.goto("/skill-passport");
  await expect(page.getByRole("heading", {name: "Skill Passport", exact: true})).toBeVisible();
  const sidebar = page.getByRole("navigation", {name: "Main navigation"});
  const main = page.getByRole("main");

  const documentRequests = [];
  page.on("request", request => {
    if (request.resourceType() === "document") documentRequests.push(request.url());
  });
  await sidebar.evaluate(navigation => {
    const mainContent = document.querySelector("main");
    const probe = {navigation, mainContent, detached: false};
    window.workspaceProbe = probe;
    new MutationObserver(records => {
      probe.detached ||= records.some(({removedNodes}) =>
        Array.from(removedNodes).some(node => node.contains(navigation) || node.contains(mainContent))
      );
    }).observe(document.body, {childList: true, subtree: true});
  });

  const progress = page.getByRole("navigation", {name: "Progress tools"});
  const practice = page.getByRole("navigation", {name: "Practice tools"});
  const practical = page.getByRole("navigation", {name: "Practice navigation"});
  for (const [navigation, label, path, heading, category] of [
    [progress, "Learning progress", "/progress", "Learning progress"],
    [sidebar, "Skill Passport", "/skill-passport", "Skill Passport", "Progress"],
    [sidebar, "Daily assessment", "/daily-test", /A little practice goes a long way/, "Practice"],
    [practice, "Practice lab", "/practice-test", "The practice lab."],
    [practice, "Practical studio", "/practical", "Turn learning into something real."],
    [main, "Run a SQL challenge", "/practical/sql", "SQL sandbox"],
    [practical, "Practical Studio", "/practical", "Turn learning into something real."],
    [main, "Try spreadsheet practice", "/practical/spreadsheet", "Spreadsheet practice"],
    [sidebar, "Learning roadmap", "/roadmap", "A map of what comes next.", "Roadmap"],
    [sidebar, "Saved roadmaps", "/roadmap/saved", "Saved career roadmaps", "Roadmap"],
    [sidebar, "Career explorer", "/careers", "A career worth exploring.", "Career"],
    [sidebar, "Resume studio", "/resume", "There’s a story in your resume.", "Career"],
    [sidebar, "Job preparation", "/careers/job-gap", "Job preparation", "Career"],
    [sidebar, "Mentor space", "/mentor-chat", "Your mentor space.", "Guidance"],
    [sidebar, "Sage agent", "/agent", "Sage agent", "Guidance"],
    [page, "Open my profile", "/profile", "Your learning profile."],
    [sidebar, "Overview", "/dashboard", /^Keep growing,/],
  ]) {
    if (category) {
      const toggle = sidebar.getByRole("button", {name: category, exact: true});
      if (await toggle.getAttribute("aria-expanded") === "false") await toggle.click();
    }
    const link = navigation.getByRole("link", {name: label, exact: true});
    await link.click();
    await expect(page).toHaveURL(path);
    await expect(main.getByRole("heading", {name: heading, level: 1, exact: true})).toBeVisible();
    if ([progress, practice, sidebar].includes(navigation)) await expect(link).toHaveAttribute("aria-current", "page");
    expect(await sidebar.evaluate(navigation => navigation === window.workspaceProbe?.navigation), path).toBe(true);
    expect(await main.evaluate(mainContent => mainContent === window.workspaceProbe?.mainContent), path).toBe(true);
  }
  await page.goBack();
  await expect(page).toHaveURL("/profile");
  await expect(main.getByRole("heading", {name: "Your learning profile.", exact: true})).toBeVisible();
  expect(await sidebar.evaluate(navigation => navigation === window.workspaceProbe?.navigation)).toBe(true);
  expect(await main.evaluate(mainContent => mainContent === window.workspaceProbe?.mainContent)).toBe(true);
  expect(await page.evaluate(() => window.workspaceProbe?.detached)).toBe(false);

  await main.getByRole("link", {name: "Account & privacy ↗", exact: true}).click();
  await expect(page).toHaveURL("/account");
  await expect(main.getByRole("heading", {name: "Account & privacy.", exact: true})).toBeVisible();
  expect(documentRequests).toEqual([]);
});

test("the workspace stays available while a feature and its data load", async ({page}) => {
  let releasePage, releaseData;
  const pendingPage = new Promise(resolve => { releasePage = resolve; });
  const pendingData = new Promise(resolve => { releaseData = resolve; });
  let sagePageRequests = 0;
  let sageDataRequests = 0;
  await page.route(url => url.pathname === "/agent", async route => {
    if (route.request().headers().rsc !== "1") return route.fallback();
    sagePageRequests++;
    await pendingPage;
    await route.continue();
  });
  await page.route("**/api/agent/state", async route => {
    sageDataRequests++;
    await pendingData;
    await route.fulfill({status: 404, json: {code: "agent_unavailable"}});
  });

  try {
    await page.goto("/skill-passport");
    const sidebar = page.getByRole("navigation", {name: "Main navigation"});
    const main = page.getByRole("main");
    await expect(main.getByRole("heading", {name: "Skill Passport", exact: true})).toBeVisible();
    await sidebar.evaluate(navigation => { window.initialWorkspaceNavigation = navigation; });
    await sidebar.getByRole("button", {name: "Guidance", exact: true}).click();
    await sidebar.getByRole("link", {name: "Sage agent", exact: true}).click();

    await expect.poll(() => sagePageRequests).toBeGreaterThan(0);
    await expect(sidebar.getByRole("link", {name: "Overview", exact: true})).toBeVisible();
    expect(await sidebar.evaluate(navigation => navigation === window.initialWorkspaceNavigation)).toBe(true);
    releasePage();

    await expect.poll(() => sageDataRequests).toBeGreaterThan(0);
    await expect(main.getByRole("heading", {name: "Sage agent", exact: true})).toBeVisible();
    await expect(main.getByRole("status").filter({hasText: "Loading Sage"})).toBeVisible();
    expect(await sidebar.evaluate(navigation => navigation === window.initialWorkspaceNavigation)).toBe(true);
    releaseData();

    await expect(main.getByRole("heading", {name: "Sage isn’t available yet", exact: true})).toBeVisible();
  } finally {
    releasePage();
    releaseData();
  }
});

test("Progress combines skill targets, history and recommendations, including previous links",async({page})=>{
  let insightReads=0;
  await page.route("**/api/ai/insights",route=>{
    insightReads++;
    return route.fulfill({json:{cached:true,analysis:{overallAssessment:"Review your SQL fundamentals."}}});
  });

  await page.goto("/skill-graph");
  await expect(page).toHaveURL(/\/progress#skill-targets$/);
  await expect(page.getByRole("heading",{name:"Learning progress",exact:true})).toBeVisible();
  await expect(page.getByRole("table").getByRole("rowheader",{name:"SQL Fundamentals"})).toBeVisible();
  await page.getByRole("combobox",{name:"Assessment history view"}).selectOption("practice");
  await expect(page.getByRole("link",{name:"Open the practice lab",exact:true})).toBeVisible();
  await expect(page.getByRole("heading",{name:"30-day accuracy comparison"})).toBeVisible();
  expect(insightReads).toBe(0);
  await page.getByText("Learning recommendations",{exact:true}).click();
  await expect(page.getByText("Review your SQL fundamentals.",{exact:true})).toBeVisible();
  expect(insightReads).toBeGreaterThan(0);

  await page.goto("/ai-insights");
  await expect(page).toHaveURL(/\/progress\?show=insights#learning-insights$/);
  await expect(page.getByText("Review your SQL fundamentals.",{exact:true})).toBeVisible();
  await page.goto("/performance");
  await expect(page).toHaveURL(/\/progress#assessment-comparison$/);
  await expect(page.getByRole("heading",{name:"30-day accuracy comparison"})).toBeVisible();
});

test("Job preparation keeps the posting workflow together with the interview entry point",async({page})=>{
  await page.goto("/interview-prep");
  await expect(page).toHaveURL(/\/careers\/job-gap\?section=interview#interview$/);
  await expect(page.getByRole("heading",{name:"Job preparation",exact:true})).toBeVisible();
  await expect(page.locator("#interview").getByRole("link",{name:"Explore StitchUp"})).toBeVisible();
  await page.getByRole("textbox",{name:"Job description"}).fill("Required qualifications\nUse SQL to analyze customer data.");
  await page.getByRole("button",{name:"Analyze job description"}).click();
  const plan=page.getByRole("region",{name:"Targeted preparation plan"});
  await expect(plan.getByRole("heading",{name:/^Start with SQL/})).toBeVisible();
  await expect(plan.getByRole("link",{name:"Try the SQL sandbox"})).toBeVisible();
  await expect(page.getByRole("navigation",{name:"Career tools"}).getByRole("link",{name:"Job preparation"})).toHaveAttribute("aria-current","page");
});

test("atlas supports skill discovery, honest empty filters and the list alternative",async({page},info)=>{
  await page.goto("/roadmap");
  await expect(page.getByRole("heading",{name:"Your foundation milestones"})).toBeVisible();
  await page.getByRole("searchbox",{name:"Search skills in your roadmap"}).fill("SQL");
  await expect(page.getByRole("status").filter({hasText:/1 of \d+ areas/})).toBeVisible();
  await page.getByRole("combobox",{name:"Filter skills by learning progress"}).selectOption("target");
  await expect(page.getByRole("heading",{name:"No skills match this view."})).toBeVisible();
  await page.getByRole("button",{name:"Show all learning areas"}).click();
  await page.getByRole("button",{name:"List",exact:true}).click();
  await expect(page.getByRole("region",{name:/Interactive skill map/})).toHaveCount(0);
  await page.getByRole("button",{name:"Map",exact:true}).click();
  await expect(page.getByRole("region",{name:/Interactive skill map/})).toBeVisible();
  await page.locator(".learning-atlas").screenshot({path:info.outputPath("atlas-desktop.png")});
});

test("career comparison and intermediate milestones preview without changing the saved goal",async({page})=>{
  await page.goto("/careers");
  const before=await (await page.request.post("/api/demo/db",{data:{table:"profiles",single:"required"}})).json();
  await page.locator("summary").filter({hasText:"Compare career paths"}).click();
  await page.getByRole("combobox",{name:"Add a career to compare"}).selectOption({label:"Data Analyst"});
  await page.getByRole("combobox",{name:"Add a career to compare"}).selectOption({label:"Frontend Developer"});
  await expect(page.locator(".career-compare-grid article")).toHaveCount(2);
  await page.locator(".career-compare-grid article").filter({has:page.getByRole("heading",{name:"Frontend Developer",exact:true})}).getByRole("button",{name:"Preview this direction"}).click();
  await page.getByRole("combobox",{name:"Learning level",exact:true}).selectOption("intermediate");
  await expect(page.getByRole("heading",{name:"Your intermediate milestones"})).toBeVisible();
  const profile=await page.request.post("/api/demo/db",{data:{table:"profiles",single:"required"}});
  expect((await profile.json()).data).toEqual(before.data);
  await page.getByRole("link",{name:"Work on a practical activity"}).click();
  await expect(page.getByRole("combobox",{name:"Your activity"}).locator("option:checked")).toHaveText("Frontend Developer");
  await expect(page.getByRole("combobox",{name:"Learning stage"})).toHaveValue("intermediate");
});

test("stored skill deep links survive loading and same-page milestone navigation",async({page})=>{
  const sql=await (await page.request.post("/api/demo/db",{data:{table:"skills",filters:[{column:"name",op:"eq",value:"SQL Fundamentals"}],single:"required"}})).json();
  await page.goto(`/roadmap?skill=${sql.data.id}#learning-map`);
  await expect(page.getByRole("button",{name:/^SQL Fundamentals\. .*Not assessed/})).toHaveAttribute("aria-pressed","true");
  await page.getByRole("link",{name:"Python Basics",exact:true}).first().click();
  await expect(page.getByRole("button",{name:/^Python Basics\. .*Not assessed/})).toHaveAttribute("aria-pressed","true");
});

test("private practical drafts save without XP and expose an explicit sharing boundary",async({page},info)=>{
  await page.goto("/practical");
  await expect(page.getByRole("heading",{name:"Turn learning into something real."})).toBeVisible();
  await page.getByRole("textbox",{name:/Evidence and explanation/}).fill("Synthetic project: I checked the source records, explained the assumptions, compared the results and documented one improvement after testing.");
  await page.getByRole("button",{name:/Save.*draft/i}).click();
  await expect(page.getByRole("status")).toContainText(/saved/i);
  const stats=await page.request.post("/api/demo/db",{data:{table:"user_stats",single:"required"}});
  expect((await stats.json()).data.xp).toBe(0);
  await page.screenshot({path:info.outputPath("practical-desktop.png"),fullPage:true});
});

test("phone layouts stay within the viewport with readable controls",async({page},info)=>{
  await page.setViewportSize({width:355,height:820});
  await page.goto("/dashboard");
  const sidebar = page.locator("#workspace-navigation");
  await sidebar.evaluate(node => { window.phoneWorkspaceNavigation = node; });
  await page.getByRole("button",{name:"Open navigation"}).click();
  const drawer=page.getByRole("dialog",{name:"Workspace navigation"});
  const roadmap=drawer.getByRole("button",{name:"Roadmap",exact:true});
  await roadmap.click();
  await expect(roadmap).toHaveAttribute("aria-expanded","true");
  await expect(drawer.getByRole("link",{name:"Saved roadmaps",exact:true})).toBeVisible();
  await drawer.getByRole("link",{name:"Learning roadmap",exact:true}).click();
  await expect(drawer).toHaveCount(0);
  await expect(page.getByRole("navigation",{name:"Roadmap tools"}).getByRole("link",{name:"Saved roadmaps"})).toBeVisible();
  expect(await sidebar.evaluate(node => node === window.phoneWorkspaceNavigation)).toBe(true);
  await page.getByRole("button",{name:"Open navigation"}).click();
  await expect(roadmap).toHaveAttribute("aria-expanded","true");
  await expect(drawer.getByRole("link",{name:"Learning roadmap",exact:true})).toHaveAttribute("aria-current","page");
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);
  for(const route of ["/dashboard","/roadmap","/careers","/practical","/progress","/careers/job-gap"]){
    await page.goto(route);
    await expect(page.locator("h1")).toBeVisible();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),route).toBe(true);
    expect(await page.locator("body").innerText()).not.toContain("Application error");
  }
  await page.screenshot({path:info.outputPath("practical-phone.png"),fullPage:true});
});

test("a second daily tab shows the saved attempt without mismatched answer review or a new award",async({page})=>{
  await page.route("**/api/ai/generate-questions",route=>route.fulfill({json:{questions:[{id:"synthetic-question",prompt:"Which action checks this result?",options:["Compare with the stated inputs","Assume it is correct"],difficulty:1,skill_name:"SQL"}],assessment_token:"ui-contract-only",difficulty:1,difficultyLabel:"Foundation"}}));
  await page.route("**/api/daily-test/submit",route=>route.fulfill({json:{alreadyCompleted:true,completed_at:"2026-11-06T00:00:00Z",correct_count:7,total_count:10,xp_earned:85,review:[]}}));
  await page.goto("/daily-test");
  await page.getByRole("button",{name:"Begin today’s assessment"}).click();
  await page.getByText("Compare with the stated inputs",{exact:true}).click();
  await expect(page.getByRole("radio",{name:/Compare with the stated inputs/})).toBeChecked();
  await page.getByRole("button",{name:"Finish assessment"}).click();
  await expect(page.getByText(/Today’s saved assessment: 7\/10/)).toBeVisible();
  await expect(page.getByText(/This submission did not award additional XP/)).toBeVisible();
  await expect(page.getByRole("heading",{name:"Question Review"})).toHaveCount(0);
});
