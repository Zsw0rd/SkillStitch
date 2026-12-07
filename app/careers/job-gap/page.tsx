import { redirect } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { SubscriptionUpgrade } from "@/components/SubscriptionUpgrade";
import { createClient } from "@/lib/supabase/server";
import { careerCatalogue, careerForName, careerSkillForKey, careerSkillForName } from "@/lib/careerCatalog";
import { loadCareerRequirements } from "@/lib/careerRequirements";
import type { JobSkill } from "@/lib/jobGap";
import { canUseProFeatures, getSubscriptionAccess, SubscriptionAccessUnavailable } from "@/lib/subscriptionEntitlements";
import careerResources from "@/ml/data/careers/resources.json";
import baseResources from "@/ml/data/resources.json";
import { JobGap } from "./ui";
import type { InterviewPractice } from "./interview";

export const metadata = { title: "Job preparation · SkillStitch" };

export default async function JobPreparationPage({ searchParams }: {
  searchParams: Promise<{ section?: string }>;
}) {
  const openInterview = (await searchParams).section === "interview";
  const client = await createClient();
  const { data: { user } } = await client.auth.getUser();
  if (!user) redirect("/auth/login");
  const { data: profile, error } = await client.from("profiles")
    .select("onboarded,full_name,target_role_id,custom_target_role,career_level,career_focus_skill_ids,roles(name)")
    .eq("id", user.id).maybeSingle();
  if (error) throw new Error("Could not load your profile.");
  if (!profile?.onboarded) redirect("/onboarding");
  const access = await getSubscriptionAccess(client, user).catch(error => {
    if (error instanceof SubscriptionAccessUnavailable) return null;
    throw error;
  });
  if (!access || !canUseProFeatures(client, access)) return <AppShell displayName={profile.full_name || "Learner"}>
    <div className="mx-auto max-w-4xl space-y-6">
      <h1 className="page-title">Job preparation</h1>
      <SubscriptionUpgrade description="Compare a job description with your skills and rehearse interview answers with Pro." unavailable={!access} />
    </div>
  </AppShell>;

  const role = Array.isArray(profile.roles) ? profile.roles[0] : profile.roles;
  const career = careerForName(role?.name);
  const level = profile.career_level === "intermediate" ? "intermediate" : "foundation";
  const curriculum = career?.curriculum[level];
  const firstEssentialSkill = career?.requirements.filter(item => item.essential)
    .sort((first, second) => second.importance - first.importance)[0]?.skill;
  // The job-gap preview remains available to demos and before billing is enabled.
  // Interview questions retain the stricter subscription requirement.
  const interview: InterviewPractice | null = access.enabled && access.tier === "pro" && !user.is_anonymous
    ? {
        roleName: profile.custom_target_role || career?.name || "Career interview practice",
        hasCareer: Boolean(career),
        skillName: firstEssentialSkill ? careerSkillForKey(firstEssentialSkill)?.name : undefined,
        scenario: {
          title: curriculum?.case_title || "A practical decision",
          prompt: curriculum?.case_task || "You join a small team and inherit a deliverable with an unclear brief and a deadline tomorrow. How would you clarify the outcome, prioritize the work and check delivery?",
          checks: curriculum?.case_acceptance?.slice(0, 4) || [
            "State the outcome and constraints.",
            "Explain your first two actions.",
            "Describe a check you would run before handing over the work.",
          ],
        },
      }
    : null;

  const [skills, scores, requirements] = await Promise.all([
    client.from("skills").select("id,name").order("name"),
    client.from("user_skill_scores").select("skill_id,score,updated_at").eq("user_id", user.id),
    loadCareerRequirements(client, profile),
  ]);
  if (skills.error || scores.error) throw new Error("Could not load your learning evidence.");

  const scoreById = new Map((scores.data || []).map(row => [row.skill_id, row]));
  const roadmap = new Set(requirements.map(row => row.skill_id));
  const evidenceByKey = new Map<string, JobSkill>();
  for (const row of skills.data || []) {
    const skill = careerSkillForName(row.name);
    if (!skill) continue;
    const recorded = scoreById.get(row.id);
    const id = evidenceByKey.has(skill.key) && !roadmap.has(row.id) && row.name !== skill.name ? null : row.id;
    if (id) evidenceByKey.set(skill.key, { id, key: skill.key, name: skill.name, score: recorded ? Number(recorded.score) : null,
      assessedAt: recorded?.updated_at || null, onRoadmap: roadmap.has(id) });
  }

  const resources = [...careerResources, ...baseResources];
  const preparationResources = Object.fromEntries(careerCatalogue.skills.flatMap(skill => {
    const choices = resources.filter(resource => resource.topics.includes(skill.topic || "") && resource.difficulty === "beginner");
    const choice = choices[0] || resources.find(resource => resource.topics.includes(skill.topic || ""));
    return choice ? [[skill.key, { title: choice.title, url: choice.url }]] : [];
  }));
  return <AppShell displayName={profile.full_name || "Learner"}>
    <JobGap
      key={user.id}
      ownerId={user.id}
      skills={Array.from(evidenceByKey.values())}
      resources={preparationResources}
      interview={interview}
      openInterview={openInterview}
    />
  </AppShell>;
}
