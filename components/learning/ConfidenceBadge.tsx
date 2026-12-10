import { Badge } from "@/components/ui/badge";

export type ConfidenceLevel = "unassessed" | "insufficient" | "low" | "moderate" | "high";

const COPY: Record<ConfidenceLevel, { label: string; tone: "neutral" | "info" | "warn" | "good"; mark: string }> = {
  unassessed: { label: "Not assessed yet", tone: "neutral", mark: "○" },
  insufficient: { label: "Not enough evidence yet", tone: "neutral", mark: "◔" },
  low: { label: "Low confidence", tone: "warn", mark: "◑" },
  moderate: { label: "Moderate confidence", tone: "info", mark: "◕" },
  high: { label: "High confidence", tone: "good", mark: "●" },
};

/** Text plus a shape marker, so the state never relies on colour alone. */
export function ConfidenceBadge({ confidence, className }: { confidence: ConfidenceLevel; className?: string }) {
  const { label, tone, mark } = COPY[confidence];
  return <Badge tone={tone} className={className}><span aria-hidden="true">{mark}</span>{label}</Badge>;
}
