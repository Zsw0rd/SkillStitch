"use client";

import { useState, useRef, useEffect, useCallback } from "react";
import { createClient as createBrowserClient } from "@/lib/supabase/browser";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/toast/bus";
import { BrandMark } from "@/components/Brand";
import Link from "next/link";
import { LEGAL } from "@/lib/legal";
import {
  ArrowUpRight,
  CircleAlert,
  Route,
  Send,
  Plus,
  UserCheck,
  Trash2,
} from "lucide-react";

interface Message {
  id?: string;
  sender_role: string;
  content: string;
  created_at?: string;
  actions?: ChatAction[];
}

// Sage tool results returned with an AI reply. Client-side only; never persisted.
interface ChatAction {
  status: "executed" | "pending_approval" | "rejected" | "failed";
  tool?: string;
  message?: string;
  actionId?: string;
  undoable?: boolean;
  undone?: boolean;
}

interface Props {
  initialAiMessages: Message[];
  initialAiConversationId: string | null;
  mentorInfo: { id: string; name: string } | null;
  initialHumanMessages: Message[];
  initialHumanConversationId: string | null;
  externalAiAvailable: boolean;
  aiConsent: boolean;
  sageCommandsAvailable: boolean;
}

type ChatMode = "ai" | "human";

function Formatted({ text }: { text: string }) {
  const blocks = text.split(/\n{2,}/).map((block) => block.split("\n"));
  const inline = (line: string) =>
    line.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
      part.startsWith("**") && part.endsWith("**") && part.length > 4 ? <strong key={i}>{part.slice(2, -2)}</strong> : part,
    );
  return (
    <div className="space-y-3">
      {blocks.map((lines, bi) => {
        const bullets = lines.every((l) => /^\s*[-*•]\s+/.test(l));
        const numbered = lines.every((l) => /^\s*\d+[.)]\s+/.test(l));
        if (bullets || numbered) {
          const Tag = numbered ? "ol" : "ul";
          return (
            <Tag key={bi} className={`space-y-1 pl-5 ${numbered ? "list-decimal" : "list-disc"}`}>
              {lines.map((l, li) => <li key={li}>{inline(l.replace(/^\s*([-*•]|\d+[.)])\s+/, ""))}</li>)}
            </Tag>
          );
        }
        return <p key={bi} className="whitespace-pre-wrap">{inline(lines.join("\n"))}</p>;
      })}
    </div>
  );
}

function appendMessage(prev: Message[], next: Message) {
  if (next.id && prev.some((message) => message.id === next.id)) {
    return prev;
  }

  return [...prev, next].sort((a, b) => {
    const left = a.created_at ? new Date(a.created_at).getTime() : 0;
    const right = b.created_at ? new Date(b.created_at).getTime() : 0;
    return left - right;
  });
}

export function MentorChatUI({
  initialAiMessages,
  initialAiConversationId,
  mentorInfo,
  initialHumanMessages,
  initialHumanConversationId,
  externalAiAvailable,
  aiConsent,
  sageCommandsAvailable,
}: Props) {
  const [mode, setMode] = useState<ChatMode>("ai");
  const [aiMessages, setAiMessages] = useState<Message[]>(initialAiMessages);
  const [humanMessages, setHumanMessages] =
    useState<Message[]>(initialHumanMessages);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [aiConvId, setAiConvId] = useState<string | null>(
    initialAiConversationId,
  );
  const [humanConvId, setHumanConvId] = useState<string | null>(
    initialHumanConversationId,
  );
  const [sendError, setSendError] = useState<string | null>(null);
  const [undoing, setUndoing] = useState<string | null>(null);
  const [clearPending, setClearPending] = useState(false);
  const [clearRequestedByMe, setClearRequestedByMe] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const pollActiveRef = useRef(true);
  const [supabase] = useState(() => createBrowserClient());

  const messages = mode === "ai" ? aiMessages : humanMessages;
  const canSend = mode === "ai" ? aiConsent || sageCommandsAvailable : Boolean(mentorInfo);

  useEffect(() => {
    const viewport = bottomRef.current?.parentElement;
    viewport?.scrollTo({ top: viewport.scrollHeight, behavior: "smooth" });
  }, [messages]);

  useEffect(() => {
    pollActiveRef.current = true;
    return () => {
      pollActiveRef.current = false;
    };
  }, []);

  const resolveHumanConversationId = useCallback(async () => {
    if (!mentorInfo || !pollActiveRef.current) return humanConvId;

    try {
      const res = await fetch("/api/chat/student-conversation", {
        cache: "no-store",
      });

      if (res.status === 401) {
        pollActiveRef.current = false;
        return null;
      }

      if (!res.ok) return humanConvId;

      const data = await res.json();
      const nextConversationId = data.conversationId || null;

      if (nextConversationId && nextConversationId !== humanConvId) {
        setHumanConvId(nextConversationId);
      }

      return nextConversationId;
    } catch {
      return humanConvId;
    }
  }, [humanConvId, mentorInfo]);

  const pollHumanMessages = useCallback(async () => {
    if (!mentorInfo || !pollActiveRef.current) return;

    try {
      const activeConversationId = await resolveHumanConversationId();
      if (!activeConversationId) return;

      const [msgRes, clearRes] = await Promise.all([
        fetch(`/api/chat/messages?conversationId=${activeConversationId}`, {
          cache: "no-store",
        }),
        fetch(`/api/chat/clear?conversationId=${activeConversationId}`, {
          cache: "no-store",
        }),
      ]);

      if (msgRes.status === 401 || clearRes.status === 401) {
        pollActiveRef.current = false;
        return;
      }

      if (msgRes.ok) {
        const data = await msgRes.json();
        if (data.messages) setHumanMessages(data.messages);
      }

      if (clearRes.ok) {
        const clearData = await clearRes.json();
        setClearPending(clearData.clearPending);
        setClearRequestedByMe(clearData.requestedByMe);
      }
    } catch {
      // Ignore transient polling failures.
    }
  }, [mentorInfo, resolveHumanConversationId]);

  useEffect(() => {
    if (!mentorInfo) return;

    void pollHumanMessages();

    const interval = setInterval(() => {
      if (pollActiveRef.current) {
        void pollHumanMessages();
      }
    }, 3000);

    return () => clearInterval(interval);
  }, [mentorInfo, pollHumanMessages]);

  useEffect(() => {
    if (!humanConvId) return;

    const channel = supabase
      .channel(`student-chat-${humanConvId}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "chat_messages",
          filter: `conversation_id=eq.${humanConvId}`,
        },
        (payload) => {
          const message = payload.new as {
            id: string;
            sender_role: string;
            content: string;
            created_at: string;
          };

          if (message.sender_role !== "mentor") return;

          setHumanMessages((prev) =>
            appendMessage(prev, {
              id: message.id,
              sender_role: message.sender_role,
              content: message.content,
              created_at: message.created_at,
            }),
          );
        },
      )
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          void pollHumanMessages();
        }
      });

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [humanConvId, pollHumanMessages, supabase]);

  async function sendMessage(e?: React.FormEvent) {
    e?.preventDefault();
    const text = input.trim();
    if (!text || sending || !canSend) return;

    setInput("");
    setSendError(null);
    setSending(true);

    if (mode === "ai") {
      setAiMessages((prev) => [
        ...prev,
        {
          sender_role: "user",
          content: text,
          created_at: new Date().toISOString(),
        },
      ]);

      try {
        const res = await fetch("/api/chat/send", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ message: text, conversationId: aiConvId }),
        });
        const data = await res.json();

        if (!res.ok) {
          toast("Error", data.error || "Failed");
          setSendError(data.error || "Sage could not reply.");
          setAiMessages((prev) => prev.slice(0, -1));
          setInput(text);
          setSending(false);
          return;
        }

        if (data.conversationId) setAiConvId(data.conversationId);
        setAiMessages((prev) => [
          ...prev,
          {
            sender_role: "ai",
            content: data.reply,
            created_at: new Date().toISOString(),
            ...(Array.isArray(data.actions) && data.actions.length
              ? { actions: data.actions as ChatAction[] }
              : {}),
          },
        ]);
      } catch {
        toast("Error", "Network error");
        setSendError("Network error. Check your connection and try again.");
        setAiMessages((prev) => prev.slice(0, -1));
        setInput(text);
      }
    } else {
      const optimisticMessage = {
        id: `temp-${Date.now()}`,
        sender_role: "user",
        content: text,
        created_at: new Date().toISOString(),
      };

      setHumanMessages((prev) => [...prev, optimisticMessage]);

      try {
        const res = await fetch("/api/chat/mentor-send", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ message: text, conversationId: humanConvId }),
        });
        const data = await res.json();

        if (!res.ok) {
          setHumanMessages((prev) =>
            prev.filter((m) => m.id !== optimisticMessage.id),
          );
          toast("Error", data.error || "Failed");
          setSendError(data.error || "Your message was not sent.");
          setInput(text);
          setSending(false);
          return;
        }

        if (data.conversationId) setHumanConvId(data.conversationId);
        setTimeout(() => {
          void pollHumanMessages();
        }, 500);
      } catch {
        setHumanMessages((prev) =>
          prev.filter((m) => m.id !== optimisticMessage.id),
        );
        toast("Error", "Network error");
        setSendError("Network error. Check your connection and try again.");
        setInput(text);
      }
    }

    setSending(false);
  }

  async function requestClearChat() {
    if (!humanConvId) return;

    try {
      const res = await fetch("/api/chat/clear", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          conversationId: humanConvId,
          action: "request",
        }),
      });

      if (res.ok) {
        toast(
          "Request Sent",
          "Waiting for mentor to accept the clear request.",
        );
        setClearPending(true);
        setClearRequestedByMe(true);
      }
    } catch {
      toast("Error", "Failed to request clear");
    }
  }

  async function respondClearChat(accept: boolean) {
    if (!humanConvId) return;

    try {
      const res = await fetch("/api/chat/clear", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          conversationId: humanConvId,
          action: accept ? "accept" : "reject",
        }),
      });

      if (res.ok) {
        if (accept) {
          setHumanMessages([]);
          toast("Cleared", "Chat has been cleared.");
        } else {
          toast("Rejected", "Clear request rejected.");
        }

        setClearPending(false);
        setClearRequestedByMe(false);
      }
    } catch {
      toast("Error", "Failed");
    }
  }

  async function undoChatAction(actionId: string) {
    if (undoing) return;
    setUndoing(actionId);
    try {
      const res = await fetch("/api/agent/actions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ op: "undo", action_id: actionId }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setAiMessages((prev) =>
          prev.map((m) =>
            m.actions?.some((a) => a.actionId === actionId)
              ? {
                  ...m,
                  actions: m.actions.map((a) =>
                    a.actionId === actionId ? { ...a, undoable: false, undone: true } : a,
                  ),
                }
              : m,
          ),
        );
        toast("Sage", data.message || "Change undone.");
      } else {
        toast("Sage couldn't undo that", data.message || data.error || "Please try again.");
      }
    } catch {
      toast("Error", "Network error");
    } finally {
      setUndoing(null);
    }
  }

  function startNewAiChat() {
    setAiMessages([]);
    setAiConvId(null);
  }

  const identity = mode === "ai" ? "Sage" : mentorInfo?.name || "Mentor";
  const modeBtn = (active: boolean) =>
    `inline-flex min-h-11 items-center gap-2 rounded-lg px-4 text-sm font-semibold transition ${active ? "bg-surface text-forest shadow-soft" : "text-muted hover:text-ink"}`;

  return (
    <div className="mx-auto max-w-3xl">
      <header className="page-header">
        <div>
          <p className="eyebrow">A little guidance goes a long way</p>
          <h1 className="page-title">Your mentor space.</h1>
          <p className="page-description">Talk through a challenge, make a plan, or find your next step.</p>
        </div>
        <div className="flex gap-2">
          {mode === "ai" && (
            <Button variant="secondary" onClick={startNewAiChat} className="gap-1.5">
              <Plus className="h-4 w-4" aria-hidden="true" />
              New Chat
            </Button>
          )}
          {mode === "human" && humanConvId && humanMessages.length > 0 && !clearPending && (
            <Button variant="secondary" onClick={requestClearChat} className="gap-1.5 text-rust">
              <Trash2 className="h-4 w-4" aria-hidden="true" />
              Clear Chat
            </Button>
          )}
        </div>
      </header>

      {mode === "human" && clearPending && !clearRequestedByMe && (
        <div className="callout mb-4 flex-wrap items-center" data-tone="warning" role="status">
          <p className="flex-1">Your mentor has requested to clear this chat.</p>
          <div className="flex gap-2">
            <Button variant="danger" size="sm" onClick={() => respondClearChat(true)}>Accept & Clear</Button>
            <Button variant="secondary" size="sm" onClick={() => respondClearChat(false)}>Reject</Button>
          </div>
        </div>
      )}

      {mode === "human" && clearPending && clearRequestedByMe && (
        <div className="callout mb-4" data-tone="warning" role="status">
          Waiting for mentor to accept your clear chat request...
        </div>
      )}

      <div className="mb-4 inline-flex flex-wrap gap-1 rounded-xl border border-line bg-paper-soft p-1" role="group" aria-label="Choose your mentor">
        <button aria-pressed={mode === "ai"} aria-controls="mentor-panel" onClick={() => setMode("ai")} className={modeBtn(mode === "ai")}>
          <BrandMark size={18} />
          Sage · AI companion
        </button>
        {mentorInfo ? (
          <button aria-pressed={mode === "human"} aria-controls="mentor-panel" onClick={() => setMode("human")} className={modeBtn(mode === "human")}>
            <UserCheck className="h-4 w-4" aria-hidden="true" />
            {mentorInfo.name}
          </button>
        ) : (
          <span className="inline-flex min-h-11 cursor-not-allowed items-center gap-2 rounded-lg px-4 text-sm text-muted">
            <UserCheck className="h-4 w-4" aria-hidden="true" />
            No mentor assigned
          </span>
        )}
      </div>

      <section id="mentor-panel" role="region" aria-label={mode === "ai" ? "Sage AI companion" : "Assigned mentor conversation"} className="panel overflow-hidden">
        <div className="h-[min(56vh,620px)] min-h-[340px] space-y-7 overflow-y-auto px-4 py-6 sm:px-8" role="log" aria-label="Conversation messages" aria-live="polite">
          {messages.length === 0 && (
            <div className="flex h-full flex-col items-center justify-center text-center">
              <span className="icon-tile mb-4 !h-12 !w-12 bg-sage-soft text-forest">
                {mode === "ai" ? <BrandMark size={26} /> : <UserCheck className="h-6 w-6" aria-hidden="true" />}
              </span>
              <h2 className="font-display font-bold text-3xl text-ink">{mode === "ai" ? "Hi! I'm Sage" : `Chat with ${mentorInfo?.name}`}</h2>
              <p className="mt-2 max-w-sm text-sm leading-6 text-muted">
                {mode === "ai"
                  ? "Ask me about learning strategies, career advice, or study techniques."
                  : "Send a message to your mentor for personalized guidance."}
              </p>
              {mode === "ai" && (
                <div className="mt-6 flex max-w-lg flex-wrap justify-center gap-2">
                  {["Help me plan a study session", "How can I improve my weakest skills?", "How should I prepare for my target role?"].map((prompt) => (
                    <button key={prompt} type="button" onClick={() => setInput(prompt)} className="chip">
                      {prompt}
                      <ArrowUpRight size={13} aria-hidden="true" />
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {messages.map((m, i) => {
            const isOwn = m.sender_role === "user";
            const isAI = m.sender_role === "ai";
            const who = isAI ? "Sage" : mentorInfo?.name || "Mentor";
            return (
              <div key={m.id || `${i}-${m.created_at}`} className={isOwn ? "flex justify-end" : "flex gap-3"}>
                {!isOwn && (
                  <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-sage-soft text-forest" aria-hidden="true">
                    {isAI ? <BrandMark size={18} /> : <UserCheck className="h-4 w-4" />}
                  </span>
                )}
                <div className={isOwn ? "max-w-[85%] rounded-2xl rounded-br-md bg-paper-soft px-4 py-3 text-[15px] leading-7 text-ink" : "min-w-0 max-w-[90%] text-[15px] leading-7 text-ink"}>
                  {isOwn ? <span className="sr-only">You: </span> : <p className="mb-0.5 text-[13px] font-semibold text-muted">{who}</p>}
                  <Formatted text={m.content} />
                  {isAI && m.actions && m.actions.length > 0 && (
                    <ul className="mt-3 space-y-1.5" aria-label="Sage actions">
                      {m.actions.map((a, ai) => (
                        <li
                          key={a.actionId || ai}
                          className={`flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-[13px] ${a.status === "executed" && !a.undone ? "border-forest/20 bg-sage-soft text-ink" : a.status === "pending_approval" ? "border-amber-200 bg-amber-50 text-amber-900" : "border-line text-muted"}`}
                        >
                          {a.status === "pending_approval" ? (
                            <>
                              <span className="font-semibold">Needs approval</span>
                              {a.message && <span>{a.message}</span>}
                              <Link href="/agent#inbox" className="font-semibold underline underline-offset-2">
                                Review in Sage agent
                              </Link>
                            </>
                          ) : (
                            <>
                              <span>{a.undone ? "Change undone." : a.message || (a.status === "executed" ? "Done." : "Not applied.")}</span>
                              {a.status === "executed" && a.undoable && a.actionId && (
                                <button
                                  type="button"
                                  disabled={undoing !== null}
                                  onClick={() => void undoChatAction(a.actionId!)}
                                  className="min-h-8 rounded-md border border-line bg-surface px-2.5 font-semibold text-ink hover:bg-paper-soft disabled:opacity-50"
                                >
                                  Undo
                                </button>
                              )}
                            </>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            );
          })}

          {sending && mode === "ai" && (
            <div className="flex gap-3" role="status">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-sage-soft" aria-hidden="true"><BrandMark size={18} /></span>
              <div className="flex items-center gap-1.5 py-3" aria-hidden="true">
                <span className="h-2 w-2 rounded-full bg-sage motion-safe:animate-pulse" />
                <span className="h-2 w-2 rounded-full bg-sage motion-safe:animate-pulse [animation-delay:200ms]" />
                <span className="h-2 w-2 rounded-full bg-sage motion-safe:animate-pulse [animation-delay:400ms]" />
              </div>
              <span className="sr-only">Sage is replying</span>
            </div>
          )}

          <div ref={bottomRef} />
        </div>

        <div className="border-t border-line bg-surface p-3 sm:p-4">
          {sendError && (
            <div className="callout mb-3 flex-wrap items-center" data-tone="danger" role="alert">
              <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <p className="min-w-0 flex-1">{sendError} Your message is back in the box.</p>
              <Button type="button" variant="secondary" size="sm" disabled={sending || !input.trim()} onClick={() => void sendMessage()}>Try again</Button>
            </div>
          )}
          <form onSubmit={sendMessage} className="flex gap-2">
            <Input
              aria-label={mode === "ai" ? "Message Sage" : "Message your mentor"}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={mode === "ai" ? "Ask Sage about learning, career, study tips..." : `Message ${mentorInfo?.name || "mentor"}...`}
              disabled={sending || !canSend}
              className="flex-1"
              maxLength={2000}
            />
            <Button type="submit" aria-label="Send message" disabled={sending || !canSend || !input.trim()} className="px-4">
              <Send className="h-4 w-4" aria-hidden="true" />
            </Button>
          </form>
          <p className="mt-2 flex justify-between gap-3 text-xs text-muted">
            <span>Chatting with {identity}</span>
            <span aria-label={`${input.length} of 2000 characters`}>{input.length} / 2000</span>
          </p>
        </div>
      </section>

      <div className="mt-6 space-y-3 text-[13px] leading-6 text-muted">
        {mode === "ai" ? (
          <>
            <p>{aiConsent ? "For open-ended replies, Google Gemini processes your message, recent chat history and selected learning context. Parts of the exchange may be sent for moderation. Keep personal or confidential details out of chat and verify important answers." : externalAiAvailable ? "Open-ended replies require optional Google Gemini processing. Review or change your choice before using external AI." : "Open-ended Sage chat is currently unavailable."}</p>
            {!aiConsent && sageCommandsAvailable && <p>If you’ve enabled the Sage agent, try “What should I do today?” or “Make a plan.”</p>}
            <p><Link className="font-semibold text-moss underline underline-offset-2" href="/account#external-ai">Manage external AI permission</Link> · <Link className="font-semibold text-moss underline underline-offset-2" href={`${LEGAL.privacy.href}#ai-processing`}>AI privacy details</Link></p>
          </>
        ) : (
          <p>Your assigned mentor can see and reply to this conversation. Replies may take some time.</p>
        )}
        <Link href="/roadmap" className="secondary-link">
          <Route size={16} aria-hidden="true" />
          Back to your roadmap
          <ArrowUpRight size={14} aria-hidden="true" />
        </Link>
      </div>
    </div>
  );
}
