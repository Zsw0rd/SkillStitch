"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { toast } from "@/components/toast/bus";
import Link from "next/link";
import { Brain, BookOpen, Clock } from "lucide-react";

type CriticalGap = {
  skill: string;
  currentScore: number;
  targetScore: number;
  gap: number;
  severity: string;
  assessed?: boolean;
  recommendation: string;
  resources: {
    title: string;
    type: string;
    provider: string;
    url?: string;
    estimatedHours?: number;
  }[];
};

type LearningPhase = {
  phase: number;
  title: string;
  duration: string;
  focus: string;
  milestones: string[];
};

type Analysis = {
  overallAssessment: string;
  strengthAreas: string[];
  criticalGaps: CriticalGap[];
  learningPath: LearningPhase[];
};

export function AIInsightsClient({ hasRole, initiallyOpen }: { hasRole: boolean; initiallyOpen: boolean }) {
  const [loaded, setLoaded] = useState(initiallyOpen);

  return (
    <details id="learning-insights" className="panel scroll-mt-28 p-5 sm:p-6" open={initiallyOpen}
      onToggle={event => { if (event.currentTarget.open) setLoaded(true); }}>
      <summary className="section-title flex min-h-11 cursor-pointer items-center">Learning recommendations</summary>
      {loaded && <LearningInsights hasRole={hasRole} />}
    </details>
  );
}

function LearningInsights({ hasRole }: { hasRole: boolean }) {
  const [loading, setLoading] = useState(false);
  const [initialLoading, setInitialLoading] = useState(true);
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [meta, setMeta] = useState<any>(null);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);

  // Load cached insights on mount
  useEffect(() => {
    if (!hasRole) {
      setInitialLoading(false);
      return;
    }
    const controller = new AbortController();
    async function loadCached() {
      try {
        const res = await fetch("/api/ai/insights", { signal: controller.signal });
        if (res.ok) {
          const data = await res.json();
          if (data.cached && !controller.signal.aborted) {
            setAnalysis(data.analysis);
            setMeta(data.meta);
            setLastUpdated(data.updatedAt);
          }
        }
      } catch {
        // The learner can still request a fresh analysis if the cache is unavailable.
      } finally {
        if (!controller.signal.aborted) setInitialLoading(false);
      }
    }
    void loadCached();
    return () => controller.abort();
  }, [hasRole]);

  async function analyze() {
    setLoading(true);
    try {
      const res = await fetch("/api/ai/analyze", { method: "POST" });
      if (!res.ok) {
        const errData = await res
          .json()
          .catch(() => ({ error: "Unknown error" }));
        toast("Analysis failed", errData.error || "Something went wrong");
        setLoading(false);
        return;
      }
      const data = await res.json();
      setAnalysis(data.analysis);
      setMeta(data.meta);
      setLastUpdated(new Date().toISOString());
      toast(
        "Analysis complete",
        "Your skill gaps and learning recommendations are ready.",
      );
    } catch (err: any) {
      toast("Network error", err.message);
    }
    setLoading(false);
  }

  function formatDate(iso: string) {
    const d = new Date(iso);
    return d.toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  }

  return (
    <div className="mt-3">
      <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
        <div>
          <p className="max-w-prose text-sm leading-6 text-muted">Get suggested resources and next steps based on your target role and assessed skills.</p>
          {lastUpdated && (
            <p className="mt-1 flex items-center gap-1.5 text-[13px] text-muted">
              <Clock className="h-3.5 w-3.5" aria-hidden="true" />
              Last analyzed: {formatDate(lastUpdated)}
            </p>
          )}
        </div>
        {hasRole && (
          <Button disabled={loading || initialLoading} onClick={analyze}>
            <Brain className="h-4 w-4" aria-hidden="true" />
            {loading
              ? "Analyzing..."
              : analysis
                ? "Refresh insights"
                : "Find my focus"}
          </Button>
        )}
      </div>

      {!hasRole && (
        <div className="callout mt-6" data-tone="info">
          <p>
            Go to{" "}
            <Link href="/onboarding" className="font-semibold underline underline-offset-2">
              onboarding
            </Link>{" "}
            and pick a target role to unlock AI analysis.
          </p>
        </div>
      )}

      {(loading || initialLoading) && <p className="mt-4 text-sm text-muted" role="status">Loading recommendations…</p>}

      {analysis && !loading && !initialLoading && (
        <div className="mt-8 divide-y divide-line">
          <section className="pb-8" aria-labelledby="insight-summary">
            <h2 id="insight-summary" className="font-display font-bold text-3xl text-ink">Assessment summary</h2>
            <p className="mt-3 max-w-prose text-[15px] leading-7 text-ink">{analysis.overallAssessment}</p>
            {meta && (
              <p className="mt-3 text-[13px] text-muted">
                {meta.skillCount} skills analyzed · {meta.gapCount} gaps identified
              </p>
            )}
          </section>

          {analysis.strengthAreas?.length > 0 && (
            <section className="py-8" aria-labelledby="insight-strengths">
              <h2 id="insight-strengths" className="font-display font-bold text-3xl text-ink">What’s working for you</h2>
              <div className="mt-4 flex flex-wrap gap-2">
                {analysis.strengthAreas.map((s, i) => (
                  <Badge key={i} tone="good">{s}</Badge>
                ))}
              </div>
            </section>
          )}

          {analysis.criticalGaps?.length > 0 && (
            <section className="py-8" aria-labelledby="insight-gaps">
              <h2 id="insight-gaps" className="font-display font-bold text-3xl text-ink">Skill Gaps &amp; Recommendations</h2>
              <p className="mt-1 text-sm text-muted">Prioritized by severity and impact on your target role.</p>
              <ol className="divided mt-5">
                {analysis.criticalGaps.map((g, i) => {
                  const tone =
                    g.severity === "unassessed"
                      ? "neutral"
                      : g.severity === "critical"
                        ? "bad"
                        : g.severity === "moderate"
                          ? "warn"
                          : "good";
                  return (
                    <li key={i} className="py-5 first:pt-0 last:pb-0">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <h3 className="text-[17px] font-semibold text-ink">{g.skill}</h3>
                          <p className="mt-1 text-sm text-muted">
                            {g.assessed === false
                              ? "Baseline assessment needed"
                              : `Score: ${g.currentScore}% → Target: ${g.targetScore}% | Gap: ${g.gap} pts`}
                          </p>
                        </div>
                        <Badge tone={tone as any}>{g.severity}</Badge>
                      </div>
                      <p className="mt-3 max-w-prose text-[15px] leading-7 text-ink">{g.recommendation}</p>

                      {g.resources?.length > 0 && (
                        <div className="mt-4">
                          <h4 className="text-[13px] font-semibold text-muted">Suggested resources</h4>
                          <ul className="mt-2 space-y-2">
                            {g.resources.map((r, ri) => (
                              <li key={ri} className="flex items-start gap-3 text-sm">
                                <BookOpen className="mt-0.5 h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
                                <div>
                                  <div className="font-medium">
                                    {r.url ? (
                                      <a href={r.url} target="_blank" rel="noopener noreferrer" className="text-moss underline underline-offset-2">
                                        {r.title}
                                      </a>
                                    ) : (
                                      r.title
                                    )}
                                  </div>
                                  <div className="text-[13px] text-muted">
                                    {r.provider} • {r.type}
                                    {r.estimatedHours ? ` • ~${r.estimatedHours}h` : ""}
                                  </div>
                                </div>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ol>
            </section>
          )}

          {analysis.learningPath?.length > 0 && (
            <section className="pt-8" aria-labelledby="insight-path">
              <h2 id="insight-path" className="font-display font-bold text-3xl text-ink">Personalized Learning Path</h2>
              <ol className="mt-5 space-y-6">
                {analysis.learningPath.map((phase, i) => (
                  <li key={i} className="grid grid-cols-[2rem_1fr] gap-4">
                    <span className="flex h-8 w-8 items-center justify-center rounded-full border border-line-strong bg-surface text-sm font-semibold text-forest">
                      <span className="sr-only">Phase </span>{phase.phase}
                    </span>
                    <div>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-[17px] font-semibold text-ink">{phase.title}</h3>
                        <Badge tone="neutral">{phase.duration}</Badge>
                      </div>
                      <p className="mt-2 max-w-prose text-[15px] leading-7 text-muted">{phase.focus}</p>
                      {phase.milestones?.length > 0 && (
                        <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-muted marker:text-sage">
                          {phase.milestones.map((m, mi) => (
                            <li key={mi}>{m}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </li>
                ))}
              </ol>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
