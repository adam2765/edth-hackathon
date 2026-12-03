/**
 * Reproduces the 34 broken rows of the first V0 (exact-only) on the stored DEV intents.
 * The corrected V0 keeps the current matcher score as a floor and breaks none.
 *
 *   npx tsx scripts/analyse-v0-broken.ts
 */
import { readFileSync, writeFileSync } from "node:fs";
import { loadGazetteer, searchByName } from "../lib/geo/gazetteer";
import { matchNames } from "../lib/geo/nameMatcher";
import { GOOD_SCORE, SCORE_MARGIN } from "../lib/geo/resolver";
import type { AreaId } from "../lib/geo/areas";

interface SplitCase {
  id: string;
  area: AreaId;
  lang: string;
  name_lang: string | null;
  target_feature: string | null;
  kind: string;
}
interface IntentRow {
  case_id: string;
  condition: string;
  seed: number | null;
  transcript: string;
  intent: { landmark_name?: string | null; landmark_name_lemma?: string | null; landmark_text?: string | null } | null;
  expected: { status: string; choices?: string[]; feature_id?: string | null; heading_to?: string | null };
}
interface Hit {
  feature: { id: string };
  score: number;
}
type Outcome = { kind: "resolved"; id: string } | { kind: "ambiguous"; candidates: string[] } | { kind: "none" };
interface Broken {
  case_id: string;
  condition: string;
  seed: number | null;
  transcript: string;
  transcribed_name: string;
  expected_name: string | null;
  off_decision: string;
  off_grade: string;
  v0_decision: string;
  v0_grade: string;
}

const split = (JSON.parse(readFileSync("evals/improve-split.json", "utf8")) as { cases: SplitCase[] }).cases;
const byId = new Map(split.map((c) => [c.id, c]));
const intents = readFileSync("evals/results/improve-intents-dev-2026-12-01-20-27-06.jsonl", "utf8").trim().split(/\r?\n/).map((line) => JSON.parse(line) as IntentRow);

function decide(hits: Hit[]): Outcome {
  const good = hits.filter((h) => h.score >= GOOD_SCORE);
  if (!good.length) return { kind: "none" };
  const top = good[0];
  const contenders = good.filter((h) => top.score - h.score <= SCORE_MARGIN);
  if (contenders.length > 1) return { kind: "ambiguous", candidates: contenders.slice(0, 3).map((h) => h.feature.id) };
  return { kind: "resolved", id: top.feature.id };
}
function simGrade(expected: IntentRow["expected"], out: Outcome): string {
  if (expected.status === "ambiguous") {
    if (out.kind === "ambiguous" && (!expected.choices?.length || expected.choices.some((id) => out.candidates.includes(id)))) return "correct";
    return out.kind === "resolved" ? "false_placement" : "question";
  }
  if (out.kind === "resolved") {
    const want = expected.feature_id ?? expected.heading_to ?? null;
    if (want == null) return "correct";
    return out.id === want ? "correct" : "false_placement";
  }
  return "question";
}
const featureName = (area: AreaId, id: string | null): string | null => (id ? loadGazetteer(area).find((f) => f.id === id)?.name ?? id : null);
const describe = (out: Outcome, area: AreaId): string =>
  out.kind === "resolved" ? `resolved: ${featureName(area, out.id)}` : out.kind === "ambiguous" ? `ambiguous: ${out.candidates.map((id) => featureName(area, id)).join(", ")}` : "none";

const broken: Broken[] = [];
for (const r of intents) {
  const c = byId.get(r.case_id);
  if (!c || c.target_feature == null || c.kind === "negative-text") continue;
  const query = r.intent ? (r.intent.landmark_name ?? r.intent.landmark_name_lemma ?? r.intent.landmark_text ?? "") : "";
  if (!query.trim()) continue;
  const gz = loadGazetteer(c.area);
  const off = decide(searchByName(query, gz));
  if (simGrade(r.expected, off) !== "correct") continue;
  const lang = c.lang === "fr" || c.lang === "uk" ? c.lang : "en";
  const nameLang = c.name_lang === "fr" || c.name_lang === "uk" ? c.name_lang : c.area === "vincennes" ? "fr" : "uk";
  const v0 = decide(matchNames(query, gz, lang, nameLang, "v0"));
  const v0Grade = simGrade(r.expected, v0);
  if (v0Grade === "correct") continue;
  broken.push({
    case_id: r.case_id,
    condition: r.condition,
    seed: r.seed,
    transcript: r.transcript,
    transcribed_name: query,
    expected_name: featureName(c.area, c.target_feature),
    off_decision: describe(off, c.area),
    off_grade: "correct",
    v0_decision: describe(v0, c.area),
    v0_grade: v0Grade,
  });
}

const unique: Broken[] = [];
const seen = new Set<string>();
for (const b of broken) {
  if (seen.has(b.case_id)) continue;
  seen.add(b.case_id);
  unique.push(b);
}
const out = {
  at: new Date().toISOString(),
  note: "old V0 was exact-only and dropped the current score; the fixed V0 keeps the current score as a floor and is identical to off in the real-resolver table",
  broken_rows: broken.length,
  unique_broken_cases: unique.length,
  first10_distinct: unique.slice(0, 10),
  broken,
};
writeFileSync("evals/results/improve-dev-2026-12-01-20-27-06-v0-broken.json", JSON.stringify(out, null, 1) + "\n");
console.log("broken rows", broken.length, "unique cases", unique.length);
for (const b of unique.slice(0, 10)) console.log(JSON.stringify(b));
