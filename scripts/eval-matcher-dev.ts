/**
 * Offline matcher evaluation on the stored DEV intents. No STT, no LLM.
 *
 * For every stored intent, the script compares the current matcher (`off`) with V0-V3 on the same
 * query and gazetteer. It simulates the resolver's name decision (GOOD_SCORE and SCORE_MARGIN) and
 * counts recovered, broken, confident false placements and the discordance. The 60 DEV negatives
 * are matched directly from their template text. Thresholds are tuned on DEV only.
 *
 *   npx tsx scripts/eval-matcher-dev.ts --results evals/results/improve-dev-2026-12-01-20-27-06.jsonl \
 *     --intents evals/results/improve-intents-dev-2026-12-01-20-27-06.jsonl
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AreaId } from "../lib/geo/areas";
import { loadGazetteer, searchByName } from "../lib/geo/gazetteer";
import { GOOD_SCORE, SCORE_MARGIN } from "../lib/geo/resolver";
import { matchNames, type MatcherMode } from "../lib/geo/nameMatcher";

const root = process.cwd();
const args = process.argv.slice(2);
const opt = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const resultsArg = opt("results") ?? "evals/results/improve-dev-2026-12-01-20-27-06.jsonl";
const intentsArg = opt("intents") ?? "evals/results/improve-intents-dev-2026-12-01-20-27-06.jsonl";

interface SplitCase {
  id: string;
  split: string;
  kind: string;
  area: AreaId;
  lang: string;
  name_lang: string | null;
  text: string;
  target_feature: string | null;
  expected: string;
}
const split = JSON.parse(readFileSync(join(root, "evals/improve-split.json"), "utf8")) as { cases: SplitCase[] };
const byId = new Map(split.cases.map((c) => [c.id, c]));
const intents = readFileSync(join(root, intentsArg), "utf8").trim().split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line) as {
  case_id: string;
  condition: string;
  seed: number | null;
  transcript: string;
  intent: { landmark_name?: string | null; landmark_name_lemma?: string | null; landmark_text?: string | null; language?: string | null } | null;
  expected: { status: string; choices?: string[]; feature_id?: string | null; heading_to?: string | null };
});
const results = readFileSync(join(root, resultsArg), "utf8").trim().split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line) as {
  case_id: string;
  condition: string;
  seed: number | null;
  target_feature: string | null;
  grade: string;
});
const gradeById = new Map(results.map((r) => [`${r.case_id}/${r.condition}/${r.seed ?? "clean"}`, r.grade]));

type Outcome = { kind: "resolved"; id: string } | { kind: "ambiguous"; candidates: string[] } | { kind: "none" };
function decide(hits: { feature: { id: string }; score: number }[]): Outcome {
  const good = hits.filter((h) => h.score >= GOOD_SCORE);
  if (!good.length) return { kind: "none" };
  const top = good[0];
  const contenders = good.filter((h) => top.score - h.score <= SCORE_MARGIN);
  if (contenders.length > 1) return { kind: "ambiguous", candidates: contenders.slice(0, 3).map((h) => h.feature.id) };
  return { kind: "resolved", id: top.feature.id };
}

function simulatedGrade(expected: { status: string; choices?: string[]; feature_id?: string | null; heading_to?: string | null }, out: Outcome): "correct" | "false_placement" | "question" {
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

function normChars(s: string): string {
  return s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[?'\`?]/g, "'").replace(/[^\p{L}\p{N}']+/gu, " ").trim().replace(/\s+/g, " ");
}
function compactChars(s: string): string {
  return normChars(s).replace(/[^\p{L}\p{N}]/gu, "");
}
function lev(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}
/** Same token-window distance as the margin analysis: the name's own length, one shorter for long names. */
function nameDistance(name: string, transcript: string): number {
  const ref = compactChars(name);
  if (!ref) return 1;
  const toks = normChars(transcript).split(" ").filter(Boolean);
  if (!toks.length) return 1;
  const k = Math.max(1, normChars(name).split(" ").filter(Boolean).length);
  let best = 1;
  for (const size of k >= 3 ? [k - 1, k] : [k]) {
    if (size < 1 || size > toks.length) continue;
    for (let i = 0; i + size <= toks.length; i++) {
      const hyp = compactChars(toks.slice(i, i + size).join(" "));
      if (hyp) best = Math.min(best, lev(ref, hyp) / Math.max(ref.length, hyp.length));
    }
  }
  return best;
}
const queryOf = (r: (typeof intents)[number]) => r.intent ? (r.intent.landmark_name ?? r.intent.landmark_name_lemma ?? r.intent.landmark_text ?? "") : "";
const languageOf = (c: SplitCase) => (c.lang === "fr" || c.lang === "uk" ? c.lang : "en") as "en" | "fr" | "uk";
const nameLanguageOf = (c: SplitCase) => (c.name_lang === "fr" || c.name_lang === "uk" ? c.name_lang : c.area === "vincennes" ? "fr" : "uk") as "en" | "fr" | "uk";

interface Row {
  c: SplitCase;
  r: (typeof intents)[number];
  query: string;
  expected: { status: string; choices?: string[]; feature_id?: string | null; heading_to?: string | null };
  storedGrade: string;
  close: boolean;
  closeDistance: number;
  off: "correct" | "false_placement" | "question";
  offOutcome: Outcome;
}
const rows: Row[] = [];
for (const r of intents) {
  const c = byId.get(r.case_id);
  if (!c || c.target_feature == null || c.kind === "negative-text") continue;
  const query = queryOf(r);
  if (!query.trim()) continue;
  const gz = loadGazetteer(c.area);
  const hits = searchByName(query, gz);
  const offOutcome = decide(hits);
  const expectedName = gz.find((f) => f.id === c.target_feature)?.name ?? "";
  const closeDistance = expectedName ? nameDistance(expectedName, r.transcript) : 1;
  rows.push({ c, r, query, expected: r.expected, storedGrade: gradeById.get(`${r.case_id}/${r.condition}/${r.seed ?? "clean"}`) ?? "question", close: closeDistance <= 0.35, closeDistance, off: simulatedGrade(r.expected, offOutcome), offOutcome });
}

// Template text to the name a negative case says, without the relation phrase.
const NEG_PREFIX = /^(?:I'm at|I'm in front of|I'm near|Je suis à|Je suis devant|Je suis près de|Я на|Я перед|Я біля)\s+(.+?)\.$/;
const negatives = split.cases.filter((c) => c.split === "dev" && c.kind === "negative-text" && c.area).map((c) => {
  const m = NEG_PREFIX.exec(c.text);
  return { c, name: m ? m[1] : c.text };
});

function binomCdf(k: number, n: number, p: number): number {
  let sum = 0;
  let term = Math.pow(1 - p, n);
  for (let i = 0; i <= k; i++) {
    if (i > 0) term *= ((n - i + 1) / i) * (p / (1 - p));
    sum += term;
  }
  return sum;
}
function upper95(k: number, n: number): number {
  if (k >= n) return 1;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    if (binomCdf(k, n, mid) > 0.05) lo = mid;
    else hi = mid;
  }
  return hi;
}

interface Config {
  mode: MatcherMode;
  threshold?: number;
  phoneticDistance?: number;
  shortNameLength?: number;
}
interface Metrics {
  config: Config;
  correct: number;
  falseNamed: number;
  negativeFalse: number;
  falseTotal: number;
  recovered: number;
  broken: number;
  changed: number;
  discordantCorrectness: number;
  closeN: number;
  closeCorrect: number;
  closeRecall: number;
  negativeRate: number;
  negativeUpper95: number;
  negativeN: number;
}
function metrics(config: Config): Metrics {
  let correct = 0;
  let falseNamed = 0;
  let recovered = 0;
  let broken = 0;
  let changed = 0;
  let discordantCorrectness = 0;
  let closeN = 0;
  let closeCorrect = 0;
  rows.forEach((row) => {
    const gz = loadGazetteer(row.c.area);
    const hits = config.mode === "off"
      ? searchByName(row.query, gz)
      : matchNames(row.query, gz, languageOf(row.c), nameLanguageOf(row.c), config.mode, {
          threshold: config.threshold,
          phoneticDistance: config.phoneticDistance,
          shortNameLength: config.shortNameLength,
        });
    const out = decide(hits as { feature: { id: string }; score: number }[]);
    const grade = simulatedGrade(row.expected, out);
    if (grade === "correct") correct++;
    if (grade === "false_placement") falseNamed++;
    const offCorrect = row.off === "correct";
    const nowCorrect = grade === "correct";
    if (!offCorrect && nowCorrect) recovered++;
    if (offCorrect && !nowCorrect) broken++;
    if (grade !== row.off) changed++;
    if (offCorrect !== nowCorrect) discordantCorrectness++;
    if (row.close) { closeN++; if (nowCorrect) closeCorrect++; }
    return grade;
  });
  let negativeFalse = 0;
  for (const n of negatives) {
    const gz = loadGazetteer(n.c.area);
    const hits = config.mode === "off"
      ? searchByName(n.name, gz)
      : matchNames(n.name, gz, languageOf(n.c), nameLanguageOf(n.c), config.mode, {
          threshold: config.threshold,
          phoneticDistance: config.phoneticDistance,
          shortNameLength: config.shortNameLength,
        });
    if (decide(hits as { feature: { id: string }; score: number }[]).kind === "resolved") negativeFalse++;
  }
  return {
    config,
    correct,
    falseNamed,
    negativeFalse,
    falseTotal: falseNamed + negativeFalse,
    recovered,
    broken,
    changed,
    discordantCorrectness,
    closeN,
    closeCorrect,
    closeRecall: closeN ? closeCorrect / closeN : 0,
    negativeRate: negatives.length ? negativeFalse / negatives.length : 0,
    negativeUpper95: upper95(negativeFalse, negatives.length),
    negativeN: negatives.length,
  };
}

const baseline = metrics({ mode: "off" });
const candidates: Metrics[] = [metrics({ mode: "v0" })];
for (const threshold of [0.1, 0.15, 0.2, 0.25, 0.3, 0.35]) candidates.push(metrics({ mode: "v1", threshold }));
for (const phoneticDistance of [0, 1, 2]) candidates.push(metrics({ mode: "v2", phoneticDistance }));
for (const threshold of [0.15, 0.25, 0.35]) {
  for (const phoneticDistance of [0, 1]) {
    candidates.push(metrics({ mode: "v3", threshold, phoneticDistance, shortNameLength: 6 }));
  }
}

function better(a: Metrics, b: Metrics): boolean {
  if (a.correct !== b.correct) return a.correct > b.correct;
  if (a.falseTotal !== b.falseTotal) return a.falseTotal < b.falseTotal;
  const rank: Record<string, number> = { v0: 0, v1: 1, v2: 2, v3: 3 };
  if (a.config.mode !== b.config.mode) return rank[a.config.mode] < rank[b.config.mode];
  return (a.config.threshold ?? 1) < (b.config.threshold ?? 1) || (a.config.phoneticDistance ?? 9) < (b.config.phoneticDistance ?? 9);
}
const byMode = new Map<MatcherMode, Metrics>();
for (const m of ["v0", "v1", "v2", "v3"] as MatcherMode[]) {
  const list = candidates.filter((x) => x.config.mode === m && x.falseTotal <= baseline.falseTotal);
  const pool = list.length ? list : candidates.filter((x) => x.config.mode === m);
  const best = pool.reduce((a, b) => (better(a, b) ? a : b));
  byMode.set(m, best);
}
const eligible = [...byMode.values()].filter((x) => x.falseTotal <= baseline.falseTotal);
const bestEligible = eligible.length ? eligible.reduce((a, b) => (better(a, b) ? a : b)) : null;
const adoptable = !!bestEligible && bestEligible.correct > baseline.correct;

const out = {
  at: new Date().toISOString(),
  results: resultsArg,
  intents: intentsArg,
  method: "matcher-level on the stored intent query; the resolver name decision is simulated with GOOD_SCORE and SCORE_MARGIN; lastPosition and track state are not replayed",
  rows: rows.length,
  skipped_rows: intents.length - rows.length,
  skipped_reason: "no extracted intent or no name query in the intent",
  baseline,
  per_variant: [...byMode.values()].map((x) => ({ ...x, eligible: x.falseTotal <= baseline.falseTotal })),
  grid: candidates,
  chosen: bestEligible ? bestEligible.config.mode : "none",
  chosen_metrics: bestEligible,
  adoptable,
  decision: adoptable ? `adopt ${bestEligible!.config.mode}` : "no variant beats the current pipeline within the guardrail",
  note: "chosen among the variants with no more false placements than the current pipeline, by correct count, then false placements, then V0/V1/V2/V3 order",
};
const outFile = resultsArg.replace(/\.jsonl$/, "-matcher.json");
writeFileSync(join(root, outFile), JSON.stringify(out, null, 1) + "\n");
console.log(JSON.stringify(out, null, 1));
console.log(`Saved ${outFile}`);
