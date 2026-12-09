"use client";

import { useState, useRef, useEffect, useCallback } from "react";
import { createClient as createBrowserClient } from "@/lib/supabase/browser";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/toast/bus";
import { Send, User, GraduationCap, Trash2 } from "lucide-react";

interface Message {
  id?: string;
  sender_id?: string;
  sender_role: string;
  content: string;
  created_at?: string;
}

interface Props {
  mentorId: string;
  students: { id: string; name: string }[];
  conversations: any[];
  initialMessages: Message[];
  initialConversationId: string | null;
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

export function MentorChatPanel({
  mentorId,
  students,
  conversations: initialConversations,
  initialMessages,
  initialConversationId,
}: Props) {
  const [selectedStudent, setSelectedStudent] = useState<string>(
    initialConversations[0]?.user_id || students[0]?.id || "",
  );
  const [messages, setMessages] = useState<Message[]>(initialMessages);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [conversationId, setConversationId] = useState<string | null>(
    initialConversationId,
  );
  const [clearPending, setClearPending] = useState(false);
  const [clearRequestedByMe, setClearRequestedByMe] = useState(false);
  const selectionVersion = useRef(0);
  const selectedStudentRef = useRef(selectedStudent);
  const bottomRef = useRef<HTMLDivElement>(null);
  const [supabase] = useState(() => createBrowserClient());

  useEffect(() => {
    const viewport = bottomRef.current?.parentElement;
    viewport?.scrollTo({ top: viewport.scrollHeight, behavior: "smooth" });
  }, [messages]);

  const pollMessages = useCallback(async () => {
    if (!selectedStudent || selectedStudentRef.current !== selectedStudent)
      return;
    const version = selectionVersion.current;
    const isCurrent = () =>
      version === selectionVersion.current &&
      selectedStudentRef.current === selectedStudent;

    try {
      const discoverRes = await fetch(
        `/api/chat/mentor-conversations?studentId=${selectedStudent}`,
        { cache: "no-store" },
      );
      if (!discoverRes.ok) return;

      const discoverData = await discoverRes.json();
      if (!isCurrent() || !discoverData.conversationId) return;

      const cid = discoverData.conversationId;
      setConversationId(cid);

      const [msgRes, clearRes] = await Promise.all([
        fetch(`/api/chat/messages?conversationId=${cid}`, {
          cache: "no-store",
        }),
        fetch(`/api/chat/clear?conversationId=${cid}`, { cache: "no-store" }),
      ]);

      if (msgRes.ok) {
        const msgData = await msgRes.json();
        if (isCurrent() && msgData.messages) setMessages(msgData.messages);
      }

      if (clearRes.ok) {
        const clearData = await clearRes.json();
        if (!isCurrent()) return;
        setClearPending(clearData.clearPending);
        setClearRequestedByMe(clearData.requestedByMe);
      }
    } catch {
      // Ignore transient polling failures.
    }
  }, [selectedStudent]);

  useEffect(() => {
    const interval = setInterval(() => {
      void pollMessages();
    }, 3000);

    return () => clearInterval(interval);
  }, [pollMessages]);

  async function loadStudentChat(studentId: string) {
    if (sending) return;
    selectedStudentRef.current = studentId;
    const version = ++selectionVersion.current;
    setSelectedStudent(studentId);
    setInput("");
    setMessages([]);
    setConversationId(null);
    setClearPending(false);
    setClearRequestedByMe(false);

    try {
      const res = await fetch(
        `/api/chat/mentor-conversations?studentId=${studentId}`,
        { cache: "no-store" },
      );
      if (!res.ok) return;

      const data = await res.json();
      if (version !== selectionVersion.current || !data.conversationId) return;

      setConversationId(data.conversationId);

      const msgRes = await fetch(
        `/api/chat/messages?conversationId=${data.conversationId}`,
        { cache: "no-store" },
      );
      if (msgRes.ok) {
        const msgData = await msgRes.json();
        if (version !== selectionVersion.current) return;
        setMessages(msgData.messages || []);
      }
    } catch {
      // Ignore manual refresh failures.
    }
  }

  useEffect(() => {
    if (!conversationId) return;
    const version = selectionVersion.current;

    const channel = supabase
      .channel(`mentor-chat-${conversationId}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "chat_messages",
          filter: `conversation_id=eq.${conversationId}`,
        },
        (payload) => {
          const message = payload.new as {
            id: string;
            sender_id?: string;
            sender_role: string;
            content: string;
            created_at: string;
          };

          if (
            message.sender_role !== "user" ||
            version !== selectionVersion.current
          )
            return;

          setMessages((prev) =>
            appendMessage(prev, {
              id: message.id,
              sender_id: message.sender_id,
              sender_role: message.sender_role,
              content: message.content,
              created_at: message.created_at,
            }),
          );
        },
      )
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          void pollMessages();
        }
      });

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [conversationId, pollMessages, supabase]);

  async function sendMessage(e?: React.FormEvent) {
    e?.preventDefault();
    const text = input.trim();
    if (!text || sending || !selectedStudent) return;

    setInput("");
    setSending(true);

    const optimisticMessage = {
      id: `temp-${Date.now()}`,
      sender_role: "mentor",
      content: text,
      sender_id: mentorId,
      created_at: new Date().toISOString(),
    };

    setMessages((prev) => [...prev, optimisticMessage]);

    try {
      const res = await fetch("/api/chat/mentor-send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: text,
          conversationId,
          targetUserId: selectedStudent,
        }),
      });
      const data = await res.json();

      if (!res.ok) {
        setMessages((prev) =>
          prev.filter((m) => m.id !== optimisticMessage.id),
        );
        toast("Error", data.error || "Failed to send");
        setSending(false);
        return;
      }

      if (data.conversationId) setConversationId(data.conversationId);
      setTimeout(() => {
        void pollMessages();
      }, 500);
    } catch {
      setMessages((prev) => prev.filter((m) => m.id !== optimisticMessage.id));
      toast("Error", "Network error");
    }

    setSending(false);
  }

  async function requestClearChat() {
    if (!conversationId) return;
    const version = selectionVersion.current;

    try {
      const res = await fetch("/api/chat/clear", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conversationId, action: "request" }),
      });

      if (res.ok && version === selectionVersion.current) {
        toast("Request Sent", "Waiting for student to accept.");
        setClearPending(true);
        setClearRequestedByMe(true);
      }
    } catch {
      toast("Error", "Failed");
    }
  }

  async function respondClearChat(accept: boolean) {
    if (!conversationId) return;
    const version = selectionVersion.current;

    try {
      const res = await fetch("/api/chat/clear", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          conversationId,
          action: accept ? "accept" : "reject",
        }),
      });

      if (res.ok && version === selectionVersion.current) {
        if (accept) {
          setMessages([]);
          toast("Cleared", "Chat cleared.");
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

  const studentName =
    students.find((s) => s.id === selectedStudent)?.name || "Student";

  return (
    <div className="mx-auto max-w-6xl">
      <header className="page-header">
        <div>
          <h1 className="page-title">Conversations</h1>
          <p className="page-description">
            A dedicated space for your assigned learners.
          </p>
        </div>
      </header>

      <div className="flex flex-col gap-4 md:flex-row">
        <nav
          aria-label="Assigned learners"
          className="flex shrink-0 gap-2 overflow-x-auto md:w-60 md:flex-col md:overflow-visible"
        >
          {students.map((s) => (
            <button
              key={s.id}
              onClick={() => loadStudentChat(s.id)}
              disabled={sending}
              aria-pressed={selectedStudent === s.id}
              className={`min-h-11 whitespace-nowrap rounded-xl border px-3 py-2.5 text-left text-sm transition disabled:cursor-wait disabled:opacity-60 ${selectedStudent === s.id ? "border-forest bg-sage-soft font-semibold text-ink" : "border-line bg-surface text-muted hover:bg-paper-soft hover:text-ink"}`}
            >
              <span className="flex items-center gap-2">
                <GraduationCap className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{s.name}</span>
              </span>
            </button>
          ))}
          {students.length === 0 && (
            <p className="p-2 text-[13px] text-muted">No students assigned</p>
          )}
        </nav>

        <section
          aria-label={`Conversation with ${studentName}`}
          className="panel flex min-w-0 flex-1 flex-col overflow-hidden"
        >
          <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
            <h2 className="truncate text-sm font-semibold text-ink">
              {studentName}
            </h2>
            {conversationId && messages.length > 0 && !clearPending && (
              <Button
                variant="secondary"
                size="sm"
                onClick={requestClearChat}
                className="gap-1.5 text-rust"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                Clear
              </Button>
            )}
          </div>

          {clearPending && !clearRequestedByMe && (
            <div className="callout mx-4 mt-3 flex-col" data-tone="warning">
              <p>Student has requested to clear this chat.</p>
              <div className="flex gap-2">
                <Button
                  variant="danger"
                  size="sm"
                  onClick={() => respondClearChat(true)}
                >
                  Accept & Clear
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => respondClearChat(false)}
                >
                  Reject
                </Button>
              </div>
            </div>
          )}

          {clearPending && clearRequestedByMe && (
            <p className="callout mx-4 mt-3" data-tone="warning" role="status">
              Waiting for student to accept clear request...
            </p>
          )}

          <div
            className="h-[55vh] min-h-72 space-y-3 overflow-y-auto p-4"
            role="log"
            aria-label="Messages"
          >
            {messages.length === 0 && (
              <div className="flex h-full items-center justify-center text-center text-sm text-muted">
                {selectedStudent
                  ? "No messages yet. Send the first message to start the chat."
                  : "No students assigned."}
              </div>
            )}

            {messages.map((m, i) => {
              const mine = m.sender_role === "mentor";
              return (
                <div
                  key={m.id || `${i}-${m.created_at}`}
                  className={`flex gap-2 ${mine ? "flex-row-reverse" : ""}`}
                >
                  <span
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border ${mine ? "border-forest bg-forest text-white" : "border-line bg-paper-soft text-forest"}`}
                  >
                    {mine ? (
                      <User className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <GraduationCap className="h-4 w-4" aria-hidden="true" />
                    )}
                    <span className="sr-only">{mine ? "You" : studentName}</span>
                  </span>
                  <div className="max-w-[78%]">
                    <div
                      className={`whitespace-pre-wrap break-words rounded-2xl px-3.5 py-2 text-sm leading-6 ${mine ? "bg-sage-soft text-ink" : "border border-line bg-paper-soft text-ink"}`}
                    >
                      {m.content}
                    </div>
                    {m.created_at && (
                      <p
                        className={`mt-1 text-xs text-muted ${mine ? "text-right" : ""}`}
                      >
                        {new Date(m.created_at).toLocaleTimeString([], {
                          hour: "numeric",
                          minute: "2-digit",
                        })}
                      </p>
                    )}
                  </div>
                </div>
              );
            })}

            <div ref={bottomRef} />
          </div>

          <div className="border-t border-line bg-surface p-3">
            <form onSubmit={sendMessage} className="flex gap-2">
              <Input
                aria-label="Message to learner"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder={`Message ${studentName}...`}
                disabled={sending || !selectedStudent}
                className="flex-1 text-sm"
                maxLength={2000}
              />
              <Button
                type="submit"
                aria-label="Send message to learner"
                disabled={sending || !input.trim() || !selectedStudent}
                className="px-3"
              >
                <Send className="h-4 w-4" aria-hidden="true" />
              </Button>
            </form>
          </div>
        </section>
      </div>
    </div>
  );
}
