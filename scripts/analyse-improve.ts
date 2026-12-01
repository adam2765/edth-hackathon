/**
 * Post-hoc analysis of the DEV baseline: exclusion motifs, false placements, and the matcher
 * margin on noisy failures of clips that are correct on clean. No STT, no LLM.
 *
 *   npx tsx scripts/analyse-improve.ts --results evals/results/improve-dev-<stamp>.jsonl
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadGazetteer } from "../lib/geo/gazetteer";
import type { AreaId } from "../lib/geo/areas";

const root = process.cwd();
const args = process.argv.slice(2);
const opt = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const resultsArg = opt("results");
if (!resultsArg) throw new Error("--results is required");

interface Row {
  id: string;
  case_id: string;
  kind: string;
  area: string;
  lang: string;
  voice: string;
  engine: string;
  target_feature: string | null;
  expected_name: string | null;
  text: string;
  condition: string;
  seed: number | null;
  draw: string;
  transcript: string;
  got_status: string | null;
  got_feature: string | null;
  got_heading: string | null;
  got_candidates: string[];
  grade: string;
  error: string | null;
}
const rows = readFileSync(join(root, resultsArg), "utf8").trim().split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line) as Row);

const featureName = new Map<string, string>();
for (const area of ["vincennes", "kyiv", "izium"] as AreaId[]) {
  for (const f of loadGazetteer(area)) featureName.set(f.id, f.name);
}

function norm(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[’'`´]/g, "'")
    .replace(/[^\p{L}\p{N}']+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}
const chars = (s: string) => norm(s).replace(/[^\p{L}\p{N}]/gu, "");
function lev(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}
/** Smallest normalised character edit distance between the name and a token window of the transcript. */
function nameDistance(name: string, transcript: string): number {
  const ref = chars(name);
  if (!ref) return 1;
  const tokens = norm(transcript).split(" ").filter(Boolean);
  if (!tokens.length) return 1;
  const k = Math.max(1, norm(name).split(" ").filter(Boolean).length);
  let best = 1;
  // Only the name's own length, and one token shorter for long names. A longer window would let a
  // context word ("near", "je suis") dilute the distance and call a lost name "close".
  for (const size of k >= 3 ? [k - 1, k] : [k]) {
    if (size < 1 || size > tokens.length) continue;
    for (let i = 0; i + size <= tokens.length; i++) {
      const hyp = chars(tokens.slice(i, i + size).join(" "));
      if (!hyp) continue;
      best = Math.min(best, lev(ref, hyp) / Math.max(ref.length, hyp.length));
    }
  }
  return best;
}

const named = rows.filter((r) => r.target_feature != null);
const clean = named.filter((r) => r.condition === "clean");
const cleanCorrect = clean.filter((r) => r.grade === "correct");
const cleanCorrectIds = new Set(cleanCorrect.map((r) => r.case_id));

const GENERIC = new Set(["Аптека", "Пам’ятник", "Пам'ятник"]);
const TRACK = new Set(["existing/vincennes-tracks/t5", "existing/vincennes-tracks/t7", "existing/vincennes-tracks/t9"]);
const exclusions = clean
  .filter((r) => r.grade !== "correct")
  .map((r) => {
    const distance = r.expected_name ? nameDistance(r.expected_name, r.transcript) : 1;
    let motif = "name_loss";
    if (TRACK.has(r.case_id)) motif = "track_state";
    else if (r.expected_name && GENERIC.has(r.expected_name)) motif = "generic_target";
    else if (distance <= 0.35) motif = "intact_name_question";
    return { case_id: r.case_id, lang: r.lang, voice: r.voice, target: r.expected_name, transcript: r.transcript, grade: r.grade, distance: Number(distance.toFixed(3)), motif };
  });

const noisy = rows.filter((r) => r.target_feature != null && r.condition !== "clean");
const population = noisy.filter((r) => cleanCorrectIds.has(r.case_id));
const failures = population.filter((r) => r.grade !== "correct");
const margin = failures.map((r) => {
  if (!r.transcript.trim()) return { ...r, distance: 1, bucket: "empty_transcript" as const };
  const distance = r.expected_name ? nameDistance(r.expected_name, r.transcript) : 1;
  const bucket = distance <= 0.35 ? "close" as const : distance <= 0.7 ? "partial" as const : "lost" as const;
  return { ...r, distance, bucket };
});
const count = (list: { bucket?: string }[], bucket: string) => list.filter((x) => x.bucket === bucket).length;
const byDraw = [...new Set(margin.map((r) => r.draw))].sort().map((draw) => {
  const list = margin.filter((r) => r.draw === draw);
  return { draw, n: list.length, close: count(list, "close"), partial: count(list, "partial"), lost: count(list, "lost"), empty: count(list, "empty_transcript") };
});
const byLanguage = [...new Set(margin.map((r) => r.lang))].sort().map((lang) => {
  const list = margin.filter((r) => r.lang === lang);
  return { lang, n: list.length, close: count(list, "close"), partial: count(list, "partial"), lost: count(list, "lost"), empty: count(list, "empty_transcript") };
});
const byVoice = [...new Set(margin.map((r) => r.voice))].sort().map((voice) => {
  const list = margin.filter((r) => r.voice === voice);
  return { voice, n: list.length, close: count(list, "close"), partial: count(list, "partial"), lost: count(list, "lost"), empty: count(list, "empty_transcript") };
});

const falsePlacements = rows.filter((r) => r.grade === "false_placement").map((r) => ({
  case_id: r.case_id,
  condition: r.condition,
  seed: r.seed,
  lang: r.lang,
  voice: r.voice,
  transcript: r.transcript,
  expected: r.expected_name,
  placed: r.got_feature ? featureName.get(r.got_feature) ?? r.got_feature : r.got_heading ? featureName.get(r.got_heading) ?? r.got_heading : null,
  placed_id: r.got_feature ?? r.got_heading,
}));

const emptyRows = rows.filter((r) => !r.transcript.trim()).map((r) => ({ case_id: r.case_id, condition: r.condition, seed: r.seed, lang: r.lang, voice: r.voice, grade: r.grade }));

const out = {
  at: new Date().toISOString(),
  results: resultsArg,
  named_clean: { n: clean.length, correct: cleanCorrect.length, rate: clean.length ? cleanCorrect.length / clean.length : 0 },
  exclusions,
  exclusion_counts: exclusions.reduce((acc, x) => { acc[x.motif] = (acc[x.motif] ?? 0) + 1; return acc; }, {} as Record<string, number>),
  margin: {
    clean_correct_clips: cleanCorrectIds.size,
    population_rows: population.length,
    failures: failures.length,
    close: count(margin, "close"),
    partial: count(margin, "partial"),
    lost: count(margin, "lost"),
    empty: count(margin, "empty_transcript"),
    close_points: population.length ? count(margin, "close") / population.length : 0,
    by_draw: byDraw,
    by_language: byLanguage,
    by_voice: byVoice,
  },
  false_placements: falsePlacements,
  empty_transcripts: emptyRows,
};
const outFile = resultsArg.replace(/\.jsonl$/, "-analysis.json");
writeFileSync(join(root, outFile), JSON.stringify(out, null, 1) + "\n");
console.log(JSON.stringify(out, null, 1));
console.log(`Saved ${outFile}`);
