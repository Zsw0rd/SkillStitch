import * as React from "react";
import { cn } from "./cn";

export function Label({
  className,
  ...props
}: React.LabelHTMLAttributes<HTMLLabelElement>) {
  return (
    <label
      className={cn("text-[13px] font-semibold text-ink", className)}
      {...props}
    />
  );
}
