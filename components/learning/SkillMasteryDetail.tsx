"use client";

import { useEffect, useState } from "react";
import { ConfidenceBadge, type ConfidenceLevel } from "./ConfidenceBadge";
import { SubskillBreakdown, type SubskillRow } from "./SubskillBreakdown";

type ProfileSkill = { skillId: string; knowledge: { confidence: ConfidenceLevel }; subskills: SubskillRow[] };
let cached: Promise<ProfileSkill[] | null> | null = null;

function loadProfile() {
  cached ??= fetch("/api/learning/profile", { cache: "no-store" })
    .then(r => (r.ok ? r.json() : null))
    .then(d => (d?.mode === "on" && d.available ? (d.skills as ProfileSkill[]) : null))
    .catch(() => null);
  return cached;
}

/** Renders nothing unless the server reports mastery mode "on". Flag is also checked by the caller. */
export function SkillMasteryDetail({ skillId, enabled }: { skillId: string; enabled: boolean }) {
  const [skill, setSkill] = useState<ProfileSkill | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    loadProfile().then(list => { if (live) setSkill(list?.find(s => s.skillId === skillId) ?? null); });
    return () => { live = false; };
  }, [enabled, skillId]);
  if (!enabled || !skill) return null;
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 text-sm"><span className="font-semibold">Evidence confidence</span><ConfidenceBadge confidence={skill.knowledge.confidence} /></div>
      <SubskillBreakdown subskills={skill.subskills} />
    </div>
  );
}
