import * as React from "react";
import { Loader2 } from "lucide-react";
import { cn } from "./cn";

const variants = {
  primary: "bg-forest text-white hover:bg-[#1b3d35] border border-transparent shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]",
  secondary: "bg-surface text-ink border border-line-strong hover:border-ink/30 hover:bg-white",
  soft: "bg-surface text-ink border border-line hover:bg-paper-soft",
  ghost: "text-muted hover:bg-paper-soft hover:text-ink border border-transparent",
  danger: "bg-rust text-white hover:bg-[#8a3524] border border-transparent",
} as const;

const sizes = {
  sm: "min-h-9 rounded-lg px-3 py-1.5 text-[13px]",
  md: "min-h-11 rounded-xl px-4 py-2.5 text-sm",
  lg: "min-h-12 rounded-xl px-6 py-3 text-[15px]",
} as const;

export function Button({
  className,
  variant = "primary",
  size = "md",
  loading = false,
  children,
  disabled,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: keyof typeof variants;
  size?: keyof typeof sizes;
  loading?: boolean;
}) {
  return (
    <button
      className={cn(
        "inline-flex items-center justify-center gap-2 font-semibold transition duration-150 ease-calm active:translate-y-px disabled:opacity-50 disabled:cursor-not-allowed disabled:active:translate-y-0",
        sizes[size],
        variants[variant],
        className,
      )}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...props}
    >
      {loading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
      {children}
    </button>
  );
}
