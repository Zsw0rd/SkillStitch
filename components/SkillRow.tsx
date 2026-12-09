import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";

export function SkillRow({
  name,
  score,
  category,
}: {
  name: string;
  score: number;
  category: string;
}) {
  const tone =
    category === "Strong"
      ? "good"
      : category === "Moderate"
        ? "warn"
        : "bad";
  return (
    <div className="py-3.5">
      <div className="flex items-center justify-between gap-3">
        <div className="text-sm font-semibold">{name}</div>
        <Badge tone={tone}>{category}</Badge>
      </div>
      <div className="mt-2.5 flex items-center gap-3">
        <Progress value={score} />
        <span className="w-10 text-right text-xs tabular-nums text-muted">
          {score}%
        </span>
      </div>
    </div>
  );
}
