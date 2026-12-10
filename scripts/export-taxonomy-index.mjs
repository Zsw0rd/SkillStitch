// Exports a compact, deterministic taxonomy index for runtime use (Vercel functions cannot read ml/data).
import { readdirSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dir = join(root, "ml", "data", "taxonomy", "skills");
const topics = {};
let version = "";
for (const file of readdirSync(dir).filter(f => f.endsWith(".json")).sort()) {
  const data = JSON.parse(readFileSync(join(dir, file), "utf8"));
  const topic = data.topic;
  if (!topic) throw new Error(`${file}: missing topic`);
  if (data.version && data.version > version) version = data.version;
  topics[topic] = {
    subskills: (data.subskills ?? []).map(s => ({
      id: s.id,
      name: s.name,
      levels: s.levels ?? [],
      objectives: (s.objectives ?? []).map(o => ({ id: o.id, statement: o.statement })),
    })),
  };
}
const sorted = Object.fromEntries(Object.keys(topics).sort().map(k => [k, topics[k]]));
const out = join(root, "lib", "generated", "taxonomy-index.json");
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify({ version, topics: sorted }) + "\n");
console.log(`taxonomy-index: ${Object.keys(sorted).length} topics, version ${version}`);
