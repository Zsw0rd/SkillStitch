import * as React from "react";
import { cn } from "./cn";
export function Input({
  className,
  ...props
}: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={cn(
        "w-full min-h-12 rounded-xl border border-line-strong bg-surface px-4 py-3 text-[15px] text-ink placeholder:text-muted/70 outline-none transition hover:border-ink/25 focus:border-forest focus:ring-4 focus:ring-forest/10 aria-[invalid=true]:border-rust disabled:bg-paper-soft disabled:opacity-60",
        className,
      )}
      {...props}
    />
  );
}
