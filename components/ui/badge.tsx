import * as React from "react";
import { cn } from "./cn";

const tones = {
  neutral: "bg-paper-soft border-line text-muted",
  good: "bg-sage-soft border-[#c9dbd1] text-forest",
  brand: "bg-forest border-forest text-white",
  info: "bg-[#e4ecf0] border-[#c9d9e2] text-sky",
  warn: "bg-[#f6ecd6] border-[#e8d3a8] text-[#7a4f0f]",
  bad: "bg-peach border-[#e7c3b7] text-rust",
} as const;

export function Badge({
  className,
  tone = "neutral",
  ...props
}: React.HTMLAttributes<HTMLSpanElement> & {
  tone?: keyof typeof tones;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[12px] leading-5 font-semibold",
        tones[tone],
        className,
      )}
      {...props}
    />
  );
}
