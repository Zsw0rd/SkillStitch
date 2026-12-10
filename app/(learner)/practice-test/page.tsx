import { redirect } from "next/navigation";
import { createHash } from "node:crypto";
import { z } from "zod";
import { SubscriptionUpgrade } from "@/components/SubscriptionUpgrade";
import { getLearnerSession } from "@/lib/supabase/learner";
import { loadCareerRequirements } from "@/lib/careerRequirements";
import { hasKnowledgeCoverage } from "@/lib/careerCatalog";
import { PracticeTestClient } from "./ui";
import { assessmentContextKey } from "@/lib/assessmentContext";
import { loadFocusedPracticeSkill } from "@/lib/focusedPractice";
import { learningFlags } from "@/lib/learningEngine/flags";
import { getProFeatureAccess } from "@/lib/subscriptionEntitlements";

export default async function PracticeTestPage({ searchParams }: { searchParams: Promise<{ focus?: string }> }) {
    const { client: supabase, user } = await getLearnerSession();
    if (!user) redirect("/auth/login");

    const { data: profile } = await supabase.from("profiles").select("*").eq("id", user.id).maybeSingle();
    if (!profile?.onboarded) redirect("/onboarding");

    const { focus: requested } = await searchParams;
    const focusId = z.string().uuid().safeParse(requested);
    if (focusId.success) {
        const access = await getProFeatureAccess(supabase, user);
        if (access !== "available") return (
            <SubscriptionUpgrade feature="Focused practice" description="Take a knowledge check on a specific skill with StitchUp." unavailable={access === "unavailable"} />
        );
    }
    const focus = focusId.success ? await loadFocusedPracticeSkill(supabase, focusId.data) : null;
    if (requested !== undefined && !focus) redirect("/practice-test");
    const contextKey = assessmentContextKey(profile);

    const [{ data: recentAttempts }, roleSkills] = await Promise.all([
        focus ? { data: [] } : supabase.from("practice_attempts")
            .select("score, difficulty_level, created_at")
            .eq("user_id", user.id).order("created_at", { ascending: false }).limit(5),
        focus ? [] : loadCareerRequirements(supabase, profile),
    ]);
    const skillNames = roleSkills.map(rs => rs.skills?.name).filter(name => name && hasKnowledgeCoverage(name));

    return (
        <div className="max-w-5xl mx-auto">
            <PracticeTestClient
                key={focus?.id || "roadmap"}
                ownerId={user.id}
                contextKey={focus ? createHash("sha256").update(contextKey + focus.id).digest("hex") : contextKey}
                focus={focus}
                recentAttempts={recentAttempts || []}
                skillNames={focus ? [focus.name] : skillNames}
                reportsEnabled={learningFlags().reports}
            />
        </div>
    );
}
