import { redirect } from "next/navigation";
import { getLearnerSession } from "@/lib/supabase/learner";
import { agentAllowedForUser, agentFeatureEnabled, isDemoClient } from "@/lib/agent/config";
import { confirmedGeminiKey } from "@/lib/ai/privacy";
import { externalAiConsent } from "@/lib/legalAccount";
import { MentorChatUI } from "./ui";

export default async function MentorChatPage() {
    const { client: supabase, user } = await getLearnerSession();
    if (!user) redirect("/auth/login");
    const demo = isDemoClient(supabase) || Boolean(user.is_anonymous);
    const externalAiAvailable = !demo && Boolean(confirmedGeminiKey());
    const sageCommandsAvailable = !demo && agentFeatureEnabled() && agentAllowedForUser(user.id);

    const [aiConsent, { data: aiConversations }, { data: assignmentRows }] = await Promise.all([
        externalAiAvailable ? externalAiConsent(supabase, user.id).catch(() => false) : false,
        supabase.from("chat_conversations")
            .select("id")
            .eq("user_id", user.id)
            .eq("is_ai", true)
            .order("created_at", { ascending: false })
            .limit(1),
        supabase.from("mentor_assignments")
            .select("mentor_id, admin_users!mentor_assignments_mentor_id_fkey(display_name)")
            .eq("user_id", user.id)
            .order("assigned_at", { ascending: false })
            .limit(1),
    ]);

    const aiConvId = aiConversations?.[0]?.id ?? null;
    const aiMessagesQuery = aiConvId
        ? Promise.resolve(supabase
            .from("chat_messages")
            .select("id, sender_role, content, created_at")
            .eq("conversation_id", aiConvId)
            .order("created_at", { ascending: true }))
        : null;

    const assignment = assignmentRows?.[0] ?? null;

    let mentorInfo: { id: string; name: string } | null = null;
    let humanMessages: any[] = [];
    let humanConvId: string | null = null;

    if (assignment) {
        const mentorId = assignment.mentor_id;

        mentorInfo = {
            id: mentorId,
            name: (assignment as any).admin_users?.display_name || "Your Mentor",
        };

        // Prefer the conversation linked to this mentor so both sides read the same thread.
        const { data: humanConversations } = await supabase
            .from("chat_conversations")
            .select("id, mentor_id")
            .eq("user_id", user.id)
            .eq("is_ai", false)
            .eq("mentor_id", mentorId)
            .order("created_at", { ascending: true })
            .limit(1);

        let humanConv = humanConversations?.[0] ?? null;

        if (!humanConv) {
            const { data: fallbackConversations } = await supabase
                .from("chat_conversations")
                .select("id, mentor_id")
                .eq("user_id", user.id)
                .eq("is_ai", false)
                .order("created_at", { ascending: true })
                .limit(1);

            humanConv = fallbackConversations?.[0] ?? null;

            if (humanConv && !humanConv.mentor_id) {
                await supabase
                    .from("chat_conversations")
                    .update({ mentor_id: mentorId })
                    .eq("id", humanConv.id);
            }
        }

        if (humanConv) {
            humanConvId = humanConv.id;
        } else {
            // Auto-create the mentor-linked conversation so the mentor can see it immediately.
            const { data: newConv } = await supabase
                .from("chat_conversations")
                .insert({ user_id: user.id, mentor_id: mentorId, is_ai: false, title: "Mentor Chat" })
                .select("id")
                .single();
            if (newConv) humanConvId = newConv.id;
        }

        if (humanConvId) {
            const { data: msgs } = await supabase
                .from("chat_messages")
                .select("id, sender_id, sender_role, content, created_at")
                .eq("conversation_id", humanConvId)
                .order("created_at", { ascending: true });
            humanMessages = msgs || [];
        }
    }

    const aiMessages = (await aiMessagesQuery)?.data ?? [];

    return (
        <MentorChatUI
            initialAiMessages={aiMessages}
            initialAiConversationId={aiConvId}
            mentorInfo={mentorInfo}
            initialHumanMessages={humanMessages}
            initialHumanConversationId={humanConvId}
            externalAiAvailable={externalAiAvailable}
            aiConsent={aiConsent}
            sageCommandsAvailable={sageCommandsAvailable}
        />
    );
}
