import { DAILY_BLUEPRINT } from "./config";
import type { DailyBlueprint, DailySlotKind } from "./types";

const KINDS: DailySlotKind[] = ["weakness", "misunderstood", "retention", "challenge"];
const REDISTRIBUTE: DailySlotKind[] = ["weakness", "challenge", "retention", "misunderstood"];

export function planDailyBlueprint(length: number, available: Record<DailySlotKind, number>, ratios: DailyBlueprint = DAILY_BLUEPRINT): { blueprint: DailyBlueprint; shortfall: number } {
  const sum = KINDS.reduce((a, k) => a + ratios[k], 0) || 1;
  const quota = KINDS.map(k => (ratios[k] / sum) * length);
  const alloc = quota.map(Math.floor);
  let left = length - alloc.reduce((a, b) => a + b, 0);
  // Largest remainder; ties go to earlier kinds.
  [...KINDS.keys()].sort((a, b) => (quota[b] - alloc[b]) - (quota[a] - alloc[a]) || a - b).slice(0, left).forEach(i => alloc[i]++);
  const blueprint = Object.fromEntries(KINDS.map((k, i) => [k, Math.min(alloc[i], Math.max(0, available[k]))])) as DailyBlueprint;
  let excess = length - KINDS.reduce((a, k) => a + blueprint[k], 0);
  for (const k of REDISTRIBUTE) {
    const take = Math.min(excess, Math.max(0, available[k]) - blueprint[k]);
    if (take > 0) { blueprint[k] += take; excess -= take; }
  }
  return { blueprint, shortfall: excess };
}

/** Round-robin by skill so none exceeds ceil(maxShare*length), unless only capped skills have candidates left. */
export function capSkillShare<T>(bySkill: Record<string, T[]>, length: number, maxShare = 0.4): T[] {
  const cap = Math.ceil(maxShare * length);
  const skills = Object.keys(bySkill).sort();
  const queues = new Map(skills.map(s => [s, [...bySkill[s]]]));
  const taken = new Map(skills.map(s => [s, 0]));
  const out: T[] = [];
  for (const enforce of [true, false]) {
    let progress = true;
    while (out.length < length && progress) {
      progress = false;
      for (const s of skills) {
        const q = queues.get(s)!;
        if (out.length >= length) break;
        if (!q.length || (enforce && taken.get(s)! >= cap)) continue;
        out.push(q.shift()!); taken.set(s, taken.get(s)! + 1); progress = true;
      }
    }
  }
  return out;
}
