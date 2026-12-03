/**
 * Validity check of the matcher-level simulation against the recorded DEV pipeline result.
 * No STT, no LLM.
 *
 *   npx tsx scripts/check-matcher-simulation.ts
 *
 * The simulation used searchByName + GOOD_SCORE + SCORE_MARGIN and did not replay lastPosition or
 * tracks. This script measures its agreement with the real recorded outcome. Below 95%, the
 * simulation is replaced by scripts/eval-matcher-resolver.ts.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadGazetteer, searchByName } from "../lib/geo/gazetteer";
import { GOOD_SCORE, SCORE_MARGIN } from "../lib/geo/resolver";

const root = process.cwd();
const resultsArg = "evals/results/improve-dev-2026-12-01-20-27-06.jsonl";
const intentsArg = "evals/results/improve-intents-dev-2026-12-01-20-27-06.jsonl";
const split = JSON.parse(readFileSync(join(root, "evals/improve-split.json"), "utf8")) as { cases: { id: string; area: string; target_feature: string | null; kind: string }[] };
const byId = new Map(split.cases.map((c) => [c.id, c]));
const intents = readFileSync(join(root, intentsArg), "utf8").trim().split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line) as {
  case_id: string;
  condition: string;
  seed: number | null;
  intent: { landmark_name?: string | null; landmark_name_lemma?: string | null; landmark_text?: string | null } | null;
  expected: { status: string; choices?: string[]; feature_id?: string | null; heading_to?: string | null };
});
const results = new Map(readFileSync(join(root, resultsArg), "utf8").trim().split(/\r?\n/).filter(Boolean).map((line) => {
  const r = JSON.parse(line) as { case_id: string; condition: string; seed: number | null; grade: string; got_feature: string | null; got_heading: string | null };
  return [`${r.case_id}/${r.condition}/${r.seed ?? "clean"}`, r] as const;
}));

type Outcome = { kind: "resolved"; id: string } | { kind: "ambiguous"; candidates: string[] } | { kind: "none" };
function decide(hits: { feature: { id: string }; score: number }[]): Outcome {
  const good = hits.filter((h) => h.score >= GOOD_SCORE);
  if (!good.length) return { kind: "none" };
  const top = good[0];
  const contenders = good.filter((h) => top.score - h.score <= SCORE_MARGIN);
  if (contenders.length > 1) return { kind: "ambiguous", candidates: contenders.slice(0, 3).map((h) => h.feature.id) };
  return { kind: "resolved", id: top.feature.id };
}
function simGrade(expected: { status: string; choices?: string[]; feature_id?: string | null; heading_to?: string | null }, out: Outcome): string {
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
const mapReal = (g: string) => (g === "correct" ? "correct" : g === "false_placement" ? "false_placement" : "question");

let n = 0;
let category = 0;
let correctness = 0;
let skipped = 0;
const mismatches: { id: string; simulated: string; real: string; realGrade: string; simulatedOutcome: Outcome }[] = [];
for (const r of intents) {
  const c = byId.get(r.case_id);
  if (!c || c.target_feature == null || c.kind === "negative-text") continue;
  const query = r.intent ? (r.intent.landmark_name ?? r.intent.landmark_name_lemma ?? r.intent.landmark_text ?? "") : "";
  if (!query.trim()) {
    skipped++;
    continue;
  }
  const out = decide(searchByName(query, loadGazetteer(c.area as never)));
  const sim = simGrade(r.expected, out);
  const real = results.get(`${r.case_id}/${r.condition}/${r.seed ?? "clean"}`);
  if (!real) continue;
  const realCategory = mapReal(real.grade);
  n++;
  if (sim === realCategory) category++;
  if ((sim === "correct") === (realCategory === "correct")) correctness++;
  if (sim !== realCategory) mismatches.push({ id: `${r.case_id}/${r.condition}/${r.seed ?? "clean"}`, simulated: sim, real: realCategory, realGrade: real.grade, simulatedOutcome: out });
}

const out = {
  at: new Date().toISOString(),
  results: resultsArg,
  intents: intentsArg,
  simulated_rows: n,
  skipped_rows: skipped,
  agreement: {
    category: { ok: category, n, rate: category / n },
    correctness: { ok: correctness, n, rate: correctness / n },
  },
  threshold: 0.95,
  valid: category / n >= 0.95 && correctness / n >= 0.95,
  conclusion: category / n >= 0.95 && correctness / n >= 0.95
    ? "the simulation is close enough to the recorded pipeline"
    : "the simulation is below 95%; replace it with the real resolver on the stored intents",
  mismatches,
};
const outFile = resultsArg.replace(/\.jsonl$/, "-simulation-check.json");
writeFileSync(join(root, outFile), JSON.stringify(out, null, 1) + "\n");
console.log(JSON.stringify({ simulated_rows: n, skipped_rows: skipped, agreement: out.agreement, valid: out.valid, conclusion: out.conclusion }, null, 1));
console.log(`Saved ${outFile}`);
