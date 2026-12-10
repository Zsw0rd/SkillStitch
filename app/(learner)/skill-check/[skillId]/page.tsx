import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { getLearnerSession } from "@/lib/supabase/learner";
import { getLearningContext } from "@/lib/learningContext";
import { adaptiveEnabled, isDemoClient } from "@/lib/adaptiveSession";
import { learningFlags } from "@/lib/learningEngine/flags";
import { SkillCheckClient } from "./ui";

/** Adaptive skill check (LEARNING_V2_ADAPTIVE + LEARNING_V2_EXPOSURE). Not linked from navigation yet. */
export default async function SkillCheckPage({ params }: { params: Promise<{ skillId: string }> }) {
  if (!adaptiveEnabled()) notFound();
  const { skillId } = await params;
  if (!z.string().uuid().safeParse(skillId).success) notFound();
  const { client, user } = await getLearnerSession();
  if (!user) redirect("/auth/login");
  if (isDemoClient(client)) notFound();
  const skill = await getLearningContext(client, user.id)
    .then(context => context.skills.find(s => s.id === skillId) ?? null)
    .catch(() => null);
  if (!skill) notFound();
  return (
    <div className="max-w-5xl mx-auto">
      <SkillCheckClient skillId={skill.id} skillName={skill.name} reportsEnabled={learningFlags().reports} />
    </div>
  );
}
