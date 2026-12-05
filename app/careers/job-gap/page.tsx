import { redirect } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { SubscriptionUpgrade } from "@/components/SubscriptionUpgrade";
import { createClient } from "@/lib/supabase/server";
import { careerCatalogue, careerSkillForName } from "@/lib/careerCatalog";
import { loadCareerRequirements } from "@/lib/careerRequirements";
import type { JobSkill } from "@/lib/jobGap";
import { getProFeatureAccess } from "@/lib/subscriptionEntitlements";
import careerResources from "@/ml/data/careers/resources.json";
import baseResources from "@/ml/data/resources.json";
import { JobGap } from "./ui";

export default async function JobGapPage() {
  const client = await createClient();
  const { data: { user } } = await client.auth.getUser();
  if (!user) redirect("/auth/login");
  const { data: profile, error } = await client.from("profiles")
    .select("onboarded,full_name,target_role_id,career_level,career_focus_skill_ids").eq("id", user.id).maybeSingle();
  if (error) throw new Error("Could not load your profile.");
  if (!profile?.onboarded) redirect("/onboarding");
  const access = await getProFeatureAccess(client, user);
  if (access !== "available") return <AppShell displayName={profile.full_name || "Learner"}>
    <SubscriptionUpgrade feature="Job gap analysis" description="Compare a job description with your skills and find focused ways to prepare with Pro." unavailable={access === "unavailable"} />
  </AppShell>;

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
    <JobGap key={user.id} ownerId={user.id} skills={Array.from(evidenceByKey.values())} resources={preparationResources} />
  </AppShell>;
}
