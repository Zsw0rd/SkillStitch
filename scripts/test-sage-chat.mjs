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

const accounts = [];

async function createAccount() {
  const email = "sage-chat-test-" + randomUUID() + "@example.com";
  const password = randomBytes(24).toString("base64url");
  const { user } = dataOf(await admin.auth.admin.createUser({ email, password, email_confirm: true }));
  assert.ok(user?.id);
  accounts.push(user.id);

  const cookies = new Map();
  const session = createServerClient(supabaseOrigin, anonKey, { cookies: {
    getAll: () => [...cookies].map(([name, value]) => ({ name, value })),
    setAll: entries => { for (const { name, value } of entries) cookies.set(name, value); },
  } });
  dataOf(await session.auth.signInWithPassword({ email, password }));
  const cookie = [...cookies].map(([name, value]) => name + "=" + encodeURIComponent(value)).join("; ");
  return { id: user.id, cookie, session };
}

function request(path, account, body) {
  return fetch(appOrigin + path, {
    method: body === undefined ? "GET" : "POST",
    redirect: "error",
    headers: body === undefined ? { cookie: account.cookie } : {
      cookie: account.cookie, origin: appOrigin, "content-type": "application/json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
}

async function readMessages(conversationId, account, expectedStatus) {
  const response = await request("/api/chat/messages?conversationId=" + conversationId, account);
  assert.equal(response.status, expectedStatus);
  return response.json();
}

try {
  const learner = await createAccount();
  const mentor = await createAccount();
  dataOf(await admin.from("agent_profiles").insert({ user_id: learner.id, status: "active" }));
  dataOf(await admin.from("admin_users").insert({
    id: mentor.id, admin_role: "mentor", display_name: "Synthetic test mentor",
  }));
  dataOf(await admin.from("mentor_assignments").insert({ user_id: learner.id, mentor_id: mentor.id }));
  const [human, sage] = dataOf(await admin.from("chat_conversations").insert([
    { user_id: learner.id, is_ai: false, title: "Synthetic human thread" },
    { user_id: learner.id, is_ai: true, title: "Synthetic Sage thread" },
  ]).select("id,is_ai")).sort((a, b) => Number(a.is_ai) - Number(b.is_ai));

  const state = await request("/api/agent/state", learner);
  assert.equal(state.status, 200, "Enable local deterministic Sage and include synthetic accounts in its cohort");
  const active = await state.json();
  assert.equal(active.profile?.status, "active");
  assert.equal(active.llmEnabled, false);

  const message = "What should I do today?";
  const denied = await request("/api/chat/send", learner, { conversationId: human.id, message });
  assert.equal(denied.status, 403, "Sage must reject an owned human conversation");
  assert.deepEqual(await denied.json(), { error: "Invalid conversation" });
  assert.deepEqual((await readMessages(human.id, learner, 200)).messages, []);

  const allowed = await request("/api/chat/send", learner, { conversationId: sage.id, message });
  assert.equal(allowed.status, 200, "Sage must still accept an owned AI conversation");
  const reply = await allowed.json();
  assert.equal(reply.conversationId, sage.id);
  assert.equal(reply.actions?.[0]?.tool, "get_today_plan");
  assert.equal(reply.actions?.[0]?.status, "executed");
  const learnerMessages = (await readMessages(sage.id, learner, 200)).messages;
  assert.deepEqual(learnerMessages.map(row => row.sender_role).sort(), ["ai", "user"]);
  assert.equal(learnerMessages.find(row => row.sender_role === "ai").content, reply.reply);
  assert.deepEqual(await readMessages(sage.id, mentor, 404), { error: "Not found" });
  assert.deepEqual(dataOf(await mentor.session.from("chat_conversations").select("id").eq("id", sage.id)), []);
  assert.deepEqual(dataOf(await mentor.session.from("chat_messages").select("id").eq("conversation_id", sage.id)), []);

  const learnerSend = await request("/api/chat/mentor-send", learner, { conversationId: human.id, message });
  assert.equal(learnerSend.status, 200);
  assert.deepEqual(await learnerSend.json(), { conversationId: human.id, sent: true });

  const mentorSend = await request("/api/chat/mentor-send", mentor, {
    conversationId: human.id, targetUserId: learner.id, message: "Synthetic mentor reply.",
  });
  assert.equal(mentorSend.status, 200);
  assert.deepEqual(await mentorSend.json(), { conversationId: human.id, sent: true });
  for (const account of [learner, mentor]) {
    const messages = (await readMessages(human.id, account, 200)).messages;
    assert.deepEqual(messages.map(row => row.sender_role), ["user", "mentor"]);
  }
  console.log("Sage kept its private thread from the assigned mentor, saved its deterministic reply, and preserved two-way human chat.");
} finally {
  for (const id of accounts.reverse()) {
    dataOf(await admin.auth.admin.deleteUser(id));
  }
}
