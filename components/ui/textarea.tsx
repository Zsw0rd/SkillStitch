import * as React from "react";
import { cn } from "./cn";
export function Textarea({
  className,
  ...props
}: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      className={cn(
        "w-full min-h-[110px] rounded-xl border border-line-strong bg-surface px-4 py-3 text-[15px] leading-7 text-ink placeholder:text-muted/70 outline-none transition hover:border-ink/25 focus:border-forest focus:ring-4 focus:ring-forest/10 aria-[invalid=true]:border-rust",
        className,
      )}
      {...props}
    />
  );
}
