"use client";

import { useEffect, useState } from "react";
import { CircleAlert, CircleCheck, Info, X } from "lucide-react";
import { toastBus, type ToastItem } from "./bus";

function toneOf(title: string) {
  return /error|fail|couldn|can’t|can't|not |network|unavailable/i.test(title) ? "error" : /sent|saved|complete|cleared|done|updated|undone|on|resumed|paused|removed/i.test(title) ? "success" : "info";
}

export function Toaster() {
  const [items, setItems] = useState<ToastItem[]>([]);

  useEffect(() => {
    const unsub = toastBus.subscribe((t) => {
      setItems((prev) => [...prev, t]);
      setTimeout(
        () => setItems((prev) => prev.filter((x) => x.id !== t.id)),
        t.ttlMs,
      );
    });
    return () => {
      unsub();
    };
  }, []);

  if (!items.length) return null;

  return (
    <div
      className="toast-stack space-y-2"
      role="status"
      aria-live="polite"
      aria-atomic="false"
    >
      {items.map((t) => {
        const tone = toneOf(t.title);
        const Icon = tone === "error" ? CircleAlert : tone === "success" ? CircleCheck : Info;
        return (
          <div
            key={t.id}
            className="rounded-xl border border-line-strong bg-surface p-4 shadow-lift"
          >
            <div className="flex items-start gap-3">
              <Icon
                className={`mt-0.5 h-[18px] w-[18px] shrink-0 ${tone === "error" ? "text-rust" : tone === "success" ? "text-forest" : "text-sky"}`}
                aria-hidden="true"
              />
              <div className="min-w-0 flex-1 text-sm leading-6">
                <div className="font-semibold text-ink">{t.title}</div>
                {t.message ? <div className="text-muted">{t.message}</div> : null}
              </div>
              <button
                type="button"
                className="-m-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-paper-soft hover:text-ink"
                onClick={() => setItems((prev) => prev.filter((x) => x.id !== t.id))}
                aria-label="Close"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
