"use client";

import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { toast } from "@/components/toast/bus";
import Link from "next/link";
import {
  Brain,
  Sparkles,
  Target,
  BookOpen,
  TrendingUp,
  Clock,
} from "lucide-react";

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
      <summary className="cursor-pointer text-lg font-semibold">Learning recommendations</summary>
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
    <motion.div className="mt-4"
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35 }}
    >
      <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-4">
        <div>
          <p className="text-sm text-muted">Get suggested resources and next steps based on your target role and assessed skills.</p>
          {lastUpdated && (
            <div className="mt-1 flex items-center gap-1.5 text-xs text-muted">
              <Clock className="w-3 h-3" />
              Last analyzed: {formatDate(lastUpdated)}
            </div>
          )}
        </div>
        {hasRole && (
          <Button disabled={loading || initialLoading} onClick={analyze}>
            <Brain className="w-4 h-4" />
            {loading
              ? "Analyzing..."
              : analysis
                ? "Refresh insights"
                : "Find my focus"}
          </Button>
        )}
      </div>

      {!hasRole && (
        <div className="mt-6 rounded-2xl border border-line bg-paper-soft p-6 text-muted">
          Go to{" "}
          <Link href="/onboarding" className="text-forest hover:underline">
            onboarding
          </Link>{" "}
          and pick a target role to unlock AI analysis.
        </div>
      )}

      {(loading || initialLoading) && <p className="mt-4 text-sm text-muted" role="status">Loading recommendations…</p>}

      {analysis && !loading && !initialLoading && (
        <div className="mt-8 space-y-6">
          {/* Your current chapter */}
          <Card className="border-emerald-500/20 bg-gradient-to-br from-emerald-500/5 to-paper">
            <CardHeader className="p-6 pb-0">
              <div className="flex items-center gap-2">
                <Sparkles className="w-5 h-5 text-forest" />
                <h2 className="text-xl font-semibold">Assessment summary</h2>
              </div>
            </CardHeader>
            <CardContent className="p-6">
              <p className="text-ink leading-relaxed">
                {analysis.overallAssessment}
              </p>
              {meta && (
                <div className="mt-4 flex gap-4 text-xs text-muted">
                  <span>{meta.skillCount} skills analyzed</span>
                  <span>•</span>
                  <span>{meta.gapCount} gaps identified</span>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Strengths */}
          {analysis.strengthAreas?.length > 0 && (
            <Card>
              <CardHeader className="p-6 pb-0">
                <div className="flex items-center gap-2">
                  <TrendingUp className="w-5 h-5 text-forest" />
                  <h2 className="text-xl font-semibold">
                    What’s working for you
                  </h2>
                </div>
              </CardHeader>
              <CardContent className="p-6">
                <div className="flex flex-wrap gap-2">
                  {analysis.strengthAreas.map((s, i) => (
                    <Badge key={i} tone="good">
                      {s}
                    </Badge>
                  ))}
                </div>
              </CardContent>
            </Card>
          )}

          {/* Priority gaps */}
          {analysis.criticalGaps?.length > 0 && (
            <Card>
              <CardHeader className="p-6 pb-0">
                <div className="flex items-center gap-2">
                  <Target className="w-5 h-5 text-rust" />
                  <h2 className="text-xl font-semibold">
                    Skill Gaps &amp; Recommendations
                  </h2>
                </div>
                <p className="mt-1 text-sm text-muted">
                  Prioritized by severity and impact on your target role.
                </p>
              </CardHeader>
              <CardContent className="p-6 grid md:grid-cols-2 gap-4">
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
                    <div
                      key={i}
                      className="rounded-2xl border border-line bg-paper-soft p-5"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <div className="text-lg font-semibold">{g.skill}</div>
                          <div className="mt-1 text-sm text-muted">
                            {g.assessed === false
                              ? "Baseline assessment needed"
                              : `Score: ${g.currentScore}% → Target: ${g.targetScore}% | Gap: ${g.gap} pts`}
                          </div>
                        </div>
                        <Badge tone={tone as any}>{g.severity}</Badge>
                      </div>
                      <p className="mt-3 text-sm text-muted leading-relaxed">
                        {g.recommendation}
                      </p>

                      {g.resources?.length > 0 && (
                        <div className="mt-4 space-y-2">
                          <div className="text-xs text-muted uppercase tracking-wide">
                            Suggested Resources
                          </div>
                          {g.resources.map((r, ri) => (
                            <div
                              key={ri}
                              className="flex items-start gap-3 rounded-xl bg-paper-soft p-3"
                            >
                              <BookOpen className="w-4 h-4 mt-0.5 text-muted shrink-0" />
                              <div>
                                <div className="text-sm font-medium">
                                  {r.url ? (
                                    <a
                                      href={r.url}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="text-forest hover:underline"
                                    >
                                      {r.title}
                                    </a>
                                  ) : (
                                    r.title
                                  )}
                                </div>
                                <div className="text-xs text-muted">
                                  {r.provider} • {r.type}
                                  {r.estimatedHours
                                    ? ` • ~${r.estimatedHours}h`
                                    : ""}
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </CardContent>
            </Card>
          )}

          {/* Learning Path */}
          {analysis.learningPath?.length > 0 && (
            <Card>
              <CardHeader className="p-6 pb-0">
                <div className="flex items-center gap-2">
                  <BookOpen className="w-5 h-5 text-sky" />
                  <h2 className="text-xl font-semibold">
                    Personalized Learning Path
                  </h2>
                </div>
              </CardHeader>
              <CardContent className="p-6">
                <div className="relative">
                  <div className="absolute left-4 top-0 bottom-0 w-px bg-gradient-to-b from-emerald-500/50 via-blue-500/50 to-purple-500/50" />
                  <div className="space-y-6">
                    {analysis.learningPath.map((phase, i) => (
                      <div key={i} className="relative pl-10">
                        <div className="absolute left-2 top-1 w-5 h-5 rounded-full bg-paper-soft border-2 border-emerald-400/60 flex items-center justify-center">
                          <span className="text-[10px] font-bold text-forest">
                            {phase.phase}
                          </span>
                        </div>
                        <div className="rounded-2xl border border-line bg-paper-soft p-4">
                          <div className="flex items-center justify-between gap-2">
                            <div className="font-semibold">{phase.title}</div>
                            <Badge tone="neutral">{phase.duration}</Badge>
                          </div>
                          <p className="mt-2 text-sm text-muted">
                            {phase.focus}
                          </p>
                          {phase.milestones?.length > 0 && (
                            <div className="mt-3 space-y-1">
                              {phase.milestones.map((m, mi) => (
                                <div
                                  key={mi}
                                  className="flex items-center gap-2 text-sm text-muted"
                                >
                                  <div className="w-1.5 h-1.5 rounded-full bg-emerald-400/60 shrink-0" />
                                  {m}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </CardContent>
            </Card>
          )}

        </div>
      )}
    </motion.div>
  );
}
