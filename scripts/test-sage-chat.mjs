// Run against an isolated local Supabase and a local app with deterministic Sage enabled.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";

function localOrigin(value, label) {
  const url = new URL(value);
  assert.ok(url.protocol === "http:" && ["127.0.0.1", "localhost"].includes(url.hostname)
    && !url.username && !url.password && url.pathname === "/" && !url.search && !url.hash,
  `${label} must be a plain HTTP loopback origin`);
  return url.origin;
}

const appOrigin = localOrigin(process.env.TEST_BASE_URL ?? "http://localhost:3000", "App");
const supabaseOrigin = localOrigin(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "", "Supabase");
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
assert.ok(anonKey && serviceKey, "Local Supabase anon and service-role keys are required");
const admin = createClient(supabaseOrigin, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

function dataOf(result) {
  assert.ifError(result.error);
  return result.data;
}

const email = `sage-chat-test-${randomUUID()}@example.com`;
const password = randomBytes(24).toString("base64url");
const { user } = dataOf(await admin.auth.admin.createUser({ email, password, email_confirm: true }));
assert.ok(user?.id);

try {
  dataOf(await admin.from("agent_profiles").insert({ user_id: user.id, status: "active" }));
  const [human, sage] = dataOf(await admin.from("chat_conversations").insert([
    { user_id: user.id, is_ai: false, title: "Synthetic human thread" },
    { user_id: user.id, is_ai: true, title: "Synthetic Sage thread" },
  ]).select("id,is_ai")).sort((a, b) => Number(a.is_ai) - Number(b.is_ai));

  const cookies = new Map();
  const session = createServerClient(supabaseOrigin, anonKey, { cookies: {
    getAll: () => [...cookies].map(([name, value]) => ({ name, value })),
    setAll: entries => { for (const { name, value } of entries) cookies.set(name, value); },
  } });
  dataOf(await session.auth.signInWithPassword({ email, password }));
  const cookie = [...cookies].map(([name, value]) => `${name}=${encodeURIComponent(value)}`).join("; ");
  const state = await fetch(`${appOrigin}/api/agent/state`, { headers: { cookie }, redirect: "error" });
  assert.equal(state.status, 200, "Enable local deterministic Sage and include synthetic accounts in its cohort");
  const active = await state.json();
  assert.equal(active.profile?.status, "active");
  assert.equal(active.llmEnabled, false);

  const send = (path, conversationId) => fetch(`${appOrigin}/api/chat/${path}`, {
    method: "POST", redirect: "error",
    headers: { cookie, origin: appOrigin, "content-type": "application/json" },
    body: JSON.stringify({ conversationId, message: "What should I do today?" }),
  });
  const readMessages = async id => dataOf(await admin.from("chat_messages").select("sender_role").eq("conversation_id", id));

  const denied = await send("send", human.id);
  assert.equal(denied.status, 403, "Sage must reject an owned human conversation");
  assert.deepEqual(await denied.json(), { error: "Invalid conversation" });
  assert.deepEqual(await readMessages(human.id), []);

  const allowed = await send("send", sage.id);
  assert.equal(allowed.status, 200, "Sage must still accept an owned AI conversation");
  const reply = await allowed.json();
  assert.equal(reply.conversationId, sage.id);
  assert.equal(reply.actions?.[0]?.tool, "get_today_plan");
  assert.equal(reply.actions?.[0]?.status, "executed");
  assert.deepEqual((await readMessages(sage.id)).map(row => row.sender_role).sort(), ["ai", "user"]);

  const mentor = await send("mentor-send", human.id);
  assert.equal(mentor.status, 200, "The human mentor endpoint must still accept its owned thread");
  assert.deepEqual(await mentor.json(), { conversationId: human.id, sent: true });
  assert.deepEqual(await readMessages(human.id), [{ sender_role: "user" }]);
  console.log("Sage rejected the human thread without saving messages, answered in its AI thread, and preserved human chat through the mentor endpoint.");
} finally {
  dataOf(await admin.auth.admin.deleteUser(user.id));
}
