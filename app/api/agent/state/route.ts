import { withApiTelemetry } from "@/lib/apiOperations";
import { agentLlmFeatureEnabled } from "@/lib/agent/config";
import { agentJson, agentRequest } from "@/lib/agent/http";
import { localDate, PROFILE_COLUMNS, TASK_COLUMNS } from "@/lib/agent/store";

const signal = () => AbortSignal.timeout(8000);
const ACTION_COLUMNS = "id,tool,summary,status,initiated_by,channel,requires_approval,result,created_at,executed_at,expires_at";

async function handleGET(request: Request) {
  const context = await agentRequest(request, { mutation: false });
  if (context instanceof Response) return context;
  const { session, admin, user, runtime } = context;

  const { data: profile, error: profileError } = await session.from("agent_profiles").select(PROFILE_COLUMNS).eq("user_id", user.id).abortSignal(signal()).maybeSingle();
  if (profileError) return agentJson({ error: "Could not load Sage." }, 500);
  const llmEnabled = agentLlmFeatureEnabled() && runtime.llm_enabled;
  if (!profile) return agentJson({ enabled: true, llmEnabled, profile: null });

  const today = localDate(profile.timezone);
  const now = new Date().toISOString();
  const utcDay = now.slice(0, 10);
  const [plan, history, goals, constraints, actions, approvals, notifications, usage] = await Promise.all([
    session.from("agent_plans").select("id,version,start_date,horizon_days,summary,reason,created_by,created_at").eq("user_id", user.id).eq("status", "active").abortSignal(signal()).maybeSingle(),
    session.from("agent_plans").select("id,version,status,reason,created_by,created_at").eq("user_id", user.id).order("version", { ascending: false }).limit(10).abortSignal(signal()),
    session.from("agent_goals").select("id,title,kind,target_date,target_score,status,created_by,created_at").eq("user_id", user.id).in("status", ["active", "paused"]).order("created_at").limit(10).abortSignal(signal()),
    session.from("agent_memory").select("id,key,value,starts_on,ends_on").eq("user_id", user.id).eq("kind", "constraint").gte("ends_on", today).order("starts_on").limit(20).abortSignal(signal()),
    admin.from("agent_actions").select(`${ACTION_COLUMNS},undo`).eq("user_id", user.id).order("created_at", { ascending: false }).limit(25).abortSignal(signal()),
    admin.from("agent_actions").select(ACTION_COLUMNS).eq("user_id", user.id).eq("status", "pending_approval").gt("expires_at", now).order("created_at").limit(25).abortSignal(signal()),
    session.from("agent_notifications").select("id,kind,title,body,link,read_at,created_at").eq("user_id", user.id).order("created_at", { ascending: false }).limit(20).abortSignal(signal()),
    session.from("agent_usage_daily").select("calls,input_tokens,output_tokens,reasoning_tokens,cost_micros").eq("user_id", user.id).eq("day", utcDay).abortSignal(signal()).maybeSingle(),
  ]);
  if (plan.error || history.error || goals.error || constraints.error || actions.error || approvals.error || notifications.error || usage.error) {
    return agentJson({ error: "Could not load Sage." }, 500);
  }
  const tasks = plan.data
    ? await session.from("agent_plan_tasks").select(TASK_COLUMNS).eq("user_id", user.id).eq("plan_id", plan.data.id).order("scheduled_date").order("priority", { ascending: false }).limit(120).abortSignal(signal())
    : { data: [], error: null };
  if (tasks.error) return agentJson({ error: "Could not load Sage." }, 500);

  const weekAgo = Date.now() - 7 * 86400000;
  const actionRows = (actions.data ?? []).map(({ undo, ...action }) => ({
    ...action,
    undoable: action.status === "executed" && undo !== null && Date.parse(action.executed_at ?? "") > weekAgo,
  }));
  return agentJson({
    enabled: true,
    llmEnabled,
    profile,
    today,
    plan: plan.data,
    tasks: tasks.data ?? [],
    history: history.data ?? [],
    goals: goals.data ?? [],
    constraints: constraints.data ?? [],
    actions: actionRows,
    approvals: (approvals.data ?? []).map(action => ({ ...action, undoable: false })),
    notifications: notifications.data ?? [],
    usage: {
      calls: usage.data?.calls ?? 0,
      tokens: (usage.data?.input_tokens ?? 0) + (usage.data?.output_tokens ?? 0) + (usage.data?.reasoning_tokens ?? 0),
      costMicros: usage.data?.cost_micros ?? 0,
      callLimit: runtime.user_daily_call_limit,
      tokenLimit: runtime.user_daily_token_limit,
    },
  });
}

export const GET = withApiTelemetry("agent_state", handleGET);
