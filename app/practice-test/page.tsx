import { redirect } from "next/navigation";
import { createHash } from "node:crypto";
import { z } from "zod";
import { AppShell } from "@/components/AppShell";
import { createClient } from "@/lib/supabase/server";
import { loadCareerRequirements } from "@/lib/careerRequirements";
import { hasKnowledgeCoverage } from "@/lib/careerCatalog";
import { PracticeTestClient } from "./ui";
import { assessmentContextKey } from "@/lib/assessmentContext";
import { loadFocusedPracticeSkill } from "@/lib/focusedPractice";

export default async function PracticeTestPage({ searchParams }: { searchParams: Promise<{ focus?: string }> }) {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) redirect("/auth/login");

    const { data: profile } = await supabase.from("profiles").select("*").eq("id", user.id).maybeSingle();
    if (!profile?.onboarded) redirect("/onboarding");

    const { focus: requested } = await searchParams;
    const focusId = z.string().uuid().safeParse(requested);
    const focus = focusId.success ? await loadFocusedPracticeSkill(supabase, focusId.data) : null;
    if (requested !== undefined && !focus) redirect("/practice-test");
    const contextKey = assessmentContextKey(profile);

    // Get last 5 practice attempts for adaptive difficulty
    const { data: recentAttempts } = focus ? { data: [] } : await supabase
        .from("practice_attempts")
        .select("score, difficulty_level, created_at")
        .eq("user_id", user.id)
        .order("created_at", { ascending: false })
        .limit(5);

    // Get user's roadmap skills for question generation
    const roleSkills = focus ? [] : await loadCareerRequirements(supabase, profile);
    const skillNames = roleSkills.map(rs => rs.skills?.name).filter(name => name && hasKnowledgeCoverage(name));

    return (
        <AppShell displayName={profile.full_name || user.email || "User"}>
            <div className="max-w-4xl mx-auto">
                <PracticeTestClient
                    key={focus?.id || "roadmap"}
                    ownerId={user.id}
                    contextKey={focus ? createHash("sha256").update(contextKey + focus.id).digest("hex") : contextKey}
                    focus={focus}
                    recentAttempts={recentAttempts || []}
                    skillNames={focus ? [focus.name] : skillNames}
                />
            </div>
        </AppShell>
    );
}
