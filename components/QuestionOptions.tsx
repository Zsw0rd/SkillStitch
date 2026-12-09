"use client";
import { useId } from "react";
import { Check } from "lucide-react";

export function QuestionOptions({
  options,
  question,
  value,
  onChange,
  disabled = false,
}: {
  options: string[];
  question: string;
  value?: number;
  onChange: (index: number) => void;
  disabled?: boolean;
}) {
  const group = useId();
  return (
    <fieldset className="grid gap-3" disabled={disabled}>
      <legend className="sr-only">{question} Choose one answer.</legend>
      {options.map((option, index) => (
        <label
          key={index}
          className={`assessment-option relative flex cursor-pointer items-start gap-4 rounded-xl border px-4 py-3.5 text-left transition-colors has-[:focus-visible]:outline has-[:focus-visible]:outline-[3px] has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-forest ${value === index ? "border-forest bg-sage-soft shadow-[inset_0_0_0_1px_theme(colors.forest)]" : "border-line-strong bg-surface hover:border-forest/50 hover:bg-paper"} ${disabled ? "pointer-events-none opacity-60" : ""}`}
        >
          <input
            type="radio"
            name={group}
            checked={value === index}
            onChange={() => onChange(index)}
            className="sr-only"
            value={index}
          />
          <span
            aria-hidden="true"
            className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border text-[13px] font-semibold ${value === index ? "border-forest bg-forest text-white" : "border-line-strong bg-paper text-muted"}`}
          >
            {value === index ? (
              <Check size={15} />
            ) : (
              String.fromCharCode(65 + index)
            )}
          </span>
          <span className="flex-1 pt-0.5 text-[16px] leading-7 text-ink">{option}</span>
        </label>
      ))}
    </fieldset>
  );
}
