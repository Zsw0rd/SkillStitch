import { ConfidenceBadge, type ConfidenceLevel } from "./ConfidenceBadge";

export type SubskillRow = {
  id: string; name: string; confidence: ConfidenceLevel;
  knowledgeScore: number | null; scoreRange: [number, number] | null;
};

/** A precise score is shown only from "low" confidence upward; never for insufficient evidence. */
export function SubskillBreakdown({ subskills }: { subskills: SubskillRow[] }) {
  if (!subskills.length) return null;
  return (
    <details className="mt-3 rounded-xl border border-line bg-surface px-4 py-3">
      <summary className="cursor-pointer text-sm font-semibold min-h-[44px] flex items-center">
        Subskill breakdown ({subskills.length})
      </summary>
      <ul className="divided mt-2" aria-label="Subskills">
        {subskills.map(s => {
          const scored = s.knowledgeScore !== null && ["low", "moderate", "high"].includes(s.confidence);
          return (
            <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
              <span className="min-w-0">{s.name}</span>
              <span className="flex items-center gap-2">
                {scored
                  ? <span className="tabular-nums text-muted">{s.knowledgeScore}%{s.scoreRange ? ` (likely ${s.scoreRange[0]}-${s.scoreRange[1]}%)` : ""}</span>
                  : <span className="text-muted">Not enough evidence</span>}
                <ConfidenceBadge confidence={s.confidence} />
              </span>
            </li>
          );
        })}
      </ul>
    </details>
  );
}
