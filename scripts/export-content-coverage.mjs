// Build-time coverage export. Vercel functions cannot read ml/ at runtime, so
// the admin content-quality view consumes lib/generated/content-coverage.json.
// Eligible bank = data/questions.json + careers/questions.json + lessons/questions.json
// (same union as ml/career_catalogue.load_learning_content) minus ids in
// data/question-quality.json "excluded" and data/lessons/question-exclusions.json
// (same union as ml/service.load_question_exclusions). Guide-only/scope filters
// that apply at serving time are not replicated. Run: npm run content:coverage
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = (path) => JSON.parse(readFileSync(root + path, "utf8"));
const levelKeys = [1, 2, 3, 4, 5];
const blank = () => ({ bank: [0, 0, 0, 0, 0], approved: [0, 0, 0, 0, 0], machine_verified: [0, 0, 0, 0, 0], machine_reviewed_provisional: [0, 0, 0, 0, 0], human_reviewed: [0, 0, 0, 0, 0], mapping_review_flags: 0 });
const bump = (row, field, level) => { if (level >= 1 && level <= 5) row[field][level - 1] += 1; };

const taxonomy = read("lib/generated/taxonomy-index.json");
const map = read("ml/data/taxonomy/question-map.json").rows;
// Placement above uses the raw embedding map as a planning estimate only. Serving uses reviewed
// rows first (a null there blocks other labels), then model labels at confidence >= 0.8
// (DECISIONS D18, D20; same rule as ml/service._load_question_map), counted as bank_objective_served.
const reviewed = read("ml/data/taxonomy/question-map-reviewed.json").rows;
const labelled = read("ml/data/taxonomy/question-map-labelled.json").rows;
const servedObjective = (id) => (id in reviewed ? reviewed[id]?.objective_id : (labelled[id]?.confidence >= 0.8 ? labelled[id]?.objective_id : null)) || null;
const bank = [...read("ml/data/questions.json"), ...read("ml/data/careers/questions.json"), ...read("ml/data/lessons/questions.json")];
const excluded = new Set([...read("ml/data/question-quality.json").excluded.map((row) => row.id), ...read("ml/data/lessons/question-exclusions.json").map((row) => row.id)]);
const approved = readFileSync(root + "ml/data/generated/approved.jsonl", "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));

const topics = {};
const subskillTopic = {};
for (const [topic, value] of Object.entries(taxonomy.topics)) {
  topics[topic] = { ...blank(), subskills: {} };
  for (const subskill of value.subskills) {
    topics[topic].subskills[subskill.id] = { ...blank(), name: subskill.name };
    subskillTopic[subskill.id] = topic;
  }
}
const place = (subskillId, apply) => {
  const topic = subskillTopic[subskillId];
  if (!topic) return false;
  apply(topics[topic]); apply(topics[topic].subskills[subskillId]);
  return true;
};

let bankEligible = 0, bankExcluded = 0, bankUnmapped = 0, bankObjectiveServed = 0;
const totals = blank();
for (const question of bank) {
  if (excluded.has(question.id)) { bankExcluded += 1; continue; }
  if (servedObjective(question.id)) bankObjectiveServed += 1;
  const mapped = map[question.id];
  const level = Math.round(Number(question.difficulty));
  const placed = mapped && place(mapped.subskill_id, (row) => { bump(row, "bank", level); if (mapped.review) row.mapping_review_flags += 1; });
  if (!placed) { bankUnmapped += 1; continue; }
  bankEligible += 1; bump(totals, "bank", level);
  if (mapped.review) totals.mapping_review_flags += 1;
}
let approvedCounted = 0;
for (const item of approved) {
  if (item.status !== "approved" || item.eligible === false) continue;
  const provenance = ["machine_verified", "machine_reviewed_provisional", "human_reviewed"].includes(item.provenance) ? item.provenance : null;
  if (!provenance) continue;
  const level = Number(item.difficulty);
  const apply = (row) => { bump(row, "approved", level); bump(row, provenance, level); };
  if (place(item.subskill_id, apply)) { approvedCounted += 1; apply(totals); }
}
const empty = (row) => row.bank.every((n) => n === 0) && row.approved.every((n) => n === 0);
const emptySubskills = Object.entries(topics).flatMap(([topic, value]) => Object.entries(value.subskills).filter(([, row]) => empty(row)).map(([id, row]) => ({ topic, id, name: row.name })));

const output = {
  version: 1,
  taxonomy_version: taxonomy.version,
  levels: levelKeys,
  release_targets: { beta_approved_min: 8000, beta_approved_max: 10000, note: "Generated items count only once approved; the bank is reported separately." },
  totals: { ...totals, bank_eligible: bankEligible, bank_excluded: bankExcluded, bank_unmapped: bankUnmapped, bank_objective_served: bankObjectiveServed, approved_generated: approvedCounted },
  empty_subskills: emptySubskills,
  topics,
};
writeFileSync(root + "lib/generated/content-coverage.json", JSON.stringify(output, null, 1) + "\n");
console.log(`bank eligible ${bankEligible} by level ${totals.bank.join("/")} (excluded ${bankExcluded}, unmapped ${bankUnmapped}); approved generated ${approvedCounted} by level ${totals.approved.join("/")}; empty subskills ${emptySubskills.length}`);
