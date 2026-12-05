import { careerCatalogue, normalizeCareerText } from "./careerCatalog";
import { JOB_POSTING_LIMIT } from "./jobPostingDraft";

export { JOB_POSTING_LIMIT };
export const JOB_PREPARATION_TARGET = 70;

type Priority = "Required" | "Preferred" | "Mentioned";
export type JobSkill = { id: string; name: string; key: string; score: number | null; assessedAt: string | null; onRoadmap: boolean };
type PostingLine = { text: string; priority: Priority; alternative: boolean; keys: string[] };

const additions: Record<string, string[]> = {
  python: ["python", "pandas"],
  sql: ["sql", "postgresql", "mysql", "sqlite", "sql server", "window functions"],
  algorithms: ["data structures", "algorithms"],
  "machine-learning": ["machine learning", "supervised learning"],
  "data-science": ["statistics", "hypothesis testing", "statistical analysis", "a/b testing"],
  api: ["rest apis", "restful apis", "backend api"],
  linux: ["linux"],
  networking: ["networking"],
  cloud: ["cloud computing", "gcp"],
  testing: ["unit testing", "automated testing", "test automation"],
  spreadsheets: ["pivot tables", "vlookup", "xlookup", "spreadsheet"],
  containers: ["kubernetes", "ci/cd", "github actions"],
  "financial-analysis": ["variance analysis", "financial analysis"],
  seo: ["search engine optimisation"],
  react: ["react.js", "nextjs"],
};

const ambiguousAliases = new Set(["backend", "charts", "campaigns", "discovery", "milestones", "credits", "drafting", "editorial", "audit"]);
const rules = careerCatalogue.skills.flatMap(skill =>
  [...new Set([skill.name, ...skill.aliases, ...(additions[skill.key] || [])].map(normalizeCareerText))]
    .filter(alias => !ambiguousAliases.has(alias) && !(skill.key === "marketing" && alias === "seo"))
    .map(alias => ({ alias, key: skill.key })),
).sort((left, right) => right.alias.length - left.alias.length);

const required = /\b(?:required|requirements?|must(?:\s+have)?|essential|mandatory|minimum|what you(?:'ll| will) do|responsibilities|you will)\b/i;
const preferred = /\b(?:preferred|desirable|bonus|optional|nice[- ]to[- ]have|a plus|good[- ]to[- ]have)\b/i;
const jobTitle = /^(?:(?:entry[- ]level|junior|jr\.?|associate|graduate)\s+)?[a-z][\w &/+-]{1,70}\s(?:developer|engineer|analyst|designer|coordinator|specialist|intern|associate|manager)(?:\s*\([^)]*\))?$/i;
const requirementHeading = /^(?:required|essential|(?:(?:minimum|basic|required|essential)\s+)?(?:qualifications|requirements|responsibilities|what you(?:['’]ll| will) (?:do|need)|what you bring|about you|skills and qualifications|must[- ]haves?|what we(?:['’]re| are) looking for|your role))$/i;
const preferenceHeading = /^(?:preferred|desirable|optional|bonus|nice[- ]to[- ]haves?|good[- ]to[- ]haves?)(?:\s+(?:qualifications|skills|requirements|experience))?$/i;
const unrelatedHeading = /^(?:about us|about the company|about the role|our company|benefits(?: and perks)?|compensation|salary|perks|what we offer|how to apply|equal opportunity|equal employment opportunity)$/i;
const requirementSignal = /\b(?:experience|proficien(?:t|cy)|knowledge|familiarity|ability|degree|certification|diploma|design|deliver|build|develop|create|manage|prepare|investigate|maintain|write|debug|coordinate|analy[sz]e|conduct|review|implement|communicate|monitor|support|work with)\b/i;

function findSkillKeys(text: string) {
  const normalized = ` ${normalizeCareerText(text)} `;
  const occupied: { from: number; to: number }[] = [];
  const keys = new Set<string>();
  for (const { alias, key } of rules) {
    const phrase = ` ${alias} `;
    let position = normalized.indexOf(phrase);
    while (position >= 0) {
      const from = position + 1;
      const to = from + alias.length;
      if (!occupied.some(span => from < span.to && span.from < to)) {
        occupied.push({ from, to });
        keys.add(key);
      }
      position = normalized.indexOf(phrase, from);
    }
  }
  return [...keys];
}

function readPosting(posting: string) {
  const lines: PostingLine[] = [];
  let section: Priority | "Skip" = "Mentioned";
  for (const raw of posting.slice(0, JOB_POSTING_LIMIT).replace(/[•●▪]/g, "\n- ").split(/\r?\n/)) {
    const bullet = /^(?:[-*–—]|\d+[.)])\s+/;
    const isBullet = bullet.test(raw.trim());
    const line = raw.trim().replace(bullet, "").trim();
    if (!line) continue;
    if (section === "Mentioned" && !isBullet && (/^(?:job title|position title)\s*:/i.test(line) || jobTitle.test(line))) continue;
    const separator = line.indexOf(":");
    const heading = (separator >= 0 ? line.slice(0, separator) : line).trim();
    const headingPriority = unrelatedHeading.test(heading) ? "Skip"
      : preferenceHeading.test(heading) ? "Preferred"
      : requirementHeading.test(heading) ? "Required" : null;
    if (headingPriority) section = headingPriority;
    const body = headingPriority ? (separator < 0 ? "" : line.slice(separator + 1).trim()) : line;
    if (!body || section === "Skip") continue;
    for (const text of body.split(/;\s*|(?<=[.!?])\s+(?=[A-Z])/).map(part => part.trim()).filter(Boolean)) {
      if (/\b(?:not required|no experience (?:is )?required|no prior experience|no need (?:for|to))\b/i.test(text)) {
        lines.push({ text, priority: "Mentioned", alternative: false, keys: [] });
        continue;
      }
      const priority = preferred.test(text) ? "Preferred" : required.test(text) ? "Required" : section;
      const keys = findSkillKeys(text);
      if (keys.length || isBullet || priority !== "Mentioned" || requirementSignal.test(text)) {
        lines.push({ text, priority, alternative: /\b(?:or|either|equivalent)\b/i.test(text), keys });
      }
    }
  }
  return lines;
}

const priorityOrder = { Required: 0, Preferred: 1, Mentioned: 2 };

export function analyzeJobPosting(posting: string, skills: JobSkill[]) {
  const byKey = new Map(skills.map(skill => [skill.key, skill]));
  const competencies = new Map<string, { skill: JobSkill; priority: Priority; alternative: boolean; quotes: string[] }>();
  const manual = new Map<string, { text: string; priority: Priority; reason: string }>();
  for (const line of readPosting(posting)) {
    const matches = line.keys.flatMap(key => byKey.get(key) || []);
    const specific = /\b(?:\d+\+?\s+years?|degree|diploma|certification|licen[cs]e|certified|accredit\w*|advanced|expert|senior|window functions|pivot tables|xlookup|vlookup)\b/i.test(line.text);
    if (!matches.length || line.alternative || specific) {
      const reason = line.alternative ? "Check which alternatives the employer accepts." : specific && matches.length
        ? "Confirm this specific requirement independently." : "Check this wording directly with the posting.";
      manual.set(line.text, { text: line.text, priority: line.priority, reason });
    }
    for (const skill of matches) {
      const current = competencies.get(skill.key);
      if (!current) {
        competencies.set(skill.key, { skill, priority: line.priority, alternative: line.alternative, quotes: [line.text] });
      } else {
        if (priorityOrder[line.priority] < priorityOrder[current.priority]) {
          current.priority = line.priority;
          current.alternative = line.alternative;
        } else if (line.priority === current.priority) {
          current.alternative &&= line.alternative;
        }
        if (!current.quotes.includes(line.text)) current.quotes.push(line.text);
      }
    }
  }

  const items = [...competencies.values()].sort((left, right) =>
    priorityOrder[left.priority] - priorityOrder[right.priority] ||
    Number(left.alternative) - Number(right.alternative) ||
    (left.skill.score ?? -1) - (right.skill.score ?? -1) ||
    left.skill.name.localeCompare(right.skill.name),
  );
  return { items, manual: [...manual.values()].sort((left, right) => priorityOrder[left.priority] - priorityOrder[right.priority]) };
}
