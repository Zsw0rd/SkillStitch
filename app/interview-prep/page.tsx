import Link from "next/link";
import { AppShell } from "@/components/AppShell";
import { SubscriptionUpgrade } from "@/components/SubscriptionUpgrade";
import { careerForName, careerSkillForKey } from "@/lib/careerCatalog";
import { loadProWorkspace } from "@/lib/proWorkspace";

export const metadata = { title: "Interview preparation · SkillStitch" };

export default async function InterviewPrepPage() {
  const { client, user, displayName, allowed, unavailable } = await loadProWorkspace("/interview-prep");
  if (!allowed) return <AppShell displayName={displayName}><SubscriptionUpgrade feature="Interview preparation" description="Rehearse role-specific scenarios and check your answers against a rubric." unavailable={unavailable} /></AppShell>;

  const { data: profile, error } = await client.from("profiles").select("custom_target_role,career_level,roles(name)").eq("id", user.id).maybeSingle();
  if (error) throw new Error("Could not load your interview preparation.");
  const relation = profile?.roles;
  const role = (Array.isArray(relation) ? relation[0] : relation) as { name: string } | null | undefined;
  const career = careerForName(role?.name);
  const level = profile?.career_level === "intermediate" ? "intermediate" : "foundation";
  const curriculum = career?.curriculum[level];
  const skill = career?.requirements.filter(item => item.essential).sort((first, second) => second.importance - first.importance)[0]?.skill;
  const skillName = skill && careerSkillForKey(skill)?.name;
  const questions = [
    {
      title: curriculum?.case_title || "A practical decision",
      prompt: curriculum?.case_task || "You join a small team and inherit a deliverable with an unclear brief and a deadline tomorrow. How would you clarify the outcome, prioritize the work and check delivery?",
      checks: curriculum?.case_acceptance?.slice(0, 4) || ["State the outcome and constraints.", "Explain your first two actions.", "Describe a check you would run before handing over the work."],
    },
    {
      title: "Evidence from your own work",
      prompt: `Walk through a project where you used ${skillName || "a skill from your roadmap"}. What did you personally do, what changed, and how did you check the outcome?`,
      checks: ["Name the goal and your own responsibility.", "Explain a choice or trade-off you made.", "Give evidence of the result and one thing you would improve."],
    },
    {
      title: "Responding to feedback",
      prompt: "A reviewer says your deliverable meets the basic brief but cannot be verified. What would you change, and how would you show that the revision worked?",
      checks: ["Clarify what the reviewer needs to verify.", "Describe a specific revision and a reproducible check.", "Explain the result and any remaining limitation."],
    },
  ];

  return <AppShell displayName={displayName}>
    <article className="mx-auto max-w-3xl space-y-5">
      <header>
        <h1 className="page-title">Interview preparation</h1>
        <p className="mt-3 text-sm text-muted">{profile?.custom_target_role || career?.name || "Career interview practice"} · Rehearse an answer, then open the rubric to review it.</p>
        {!career && <Link href="/careers" className="secondary-link mt-3">Choose a career for tailored questions</Link>}
      </header>
      {questions.map(question => <section key={question.title} className="panel space-y-4 p-5 sm:p-7">
        <h2 className="text-lg font-semibold">{question.title}</h2>
        <p className="text-sm leading-6 text-muted">{question.prompt}</p>
        <details>
          <summary className="cursor-pointer text-sm font-semibold">Show answer rubric</summary>
          <ul className="mt-3 list-disc space-y-2 pl-5 text-sm text-muted">{question.checks.map(check => <li key={check}>{check}</li>)}</ul>
        </details>
      </section>)}
    </article>
  </AppShell>;
}
