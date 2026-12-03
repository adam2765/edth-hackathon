/**
 * Real-resolver matcher evaluation on the stored DEV intents. No STT, no LLM.
 *
 * The previous matcher-level simulation agreed with the recorded pipeline outcome on only 73% of
 * the rows, so this script runs the real resolver (`resolveReport`) on the stored intents, with the
 * same sequential mission state as the run: the track list for the Vincennes track scenario, the
 * BRAVO 2 last position for t5/t9, and a lastPosition update after each resolved report.
 * The 4 rows with no extracted intent (empty transcripts) are ties.
 *
 *   npx tsx scripts/eval-matcher-resolver.ts
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AREAS, type AreaId } from "../lib/geo/areas";
import { loadGazetteer } from "../lib/geo/gazetteer";
import { resolveReport } from "../lib/geo/tracks";
import { setMatcherContext, type MatcherMode } from "../lib/geo/nameMatcher";
import type { Intent, LastPosition } from "../lib/geo/types";

const root = process.cwd();
const args = process.argv.slice(2);
const opt = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const resultsArg = opt("results") ?? "evals/results/improve-dev-2026-12-01-20-27-06.jsonl";
const intentsArg = opt("intents") ?? "evals/results/improve-intents-dev-2026-12-01-20-27-06.jsonl";
const now = Date.now();

interface SplitCase {
  id: string;
  split: string;
  area: AreaId;
  lang: string;
  name_lang: string | null;
  text: string;
  target_feature: string | null;
  kind: string;
}
const split = JSON.parse(readFileSync(join(root, "evals/improve-split.json"), "utf8")) as { cases: SplitCase[] };
const byId = new Map(split.cases.map((c) => [c.id, c]));
const intents = readFileSync(join(root, intentsArg), "utf8").trim().split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line) as {
  case_id: string;
  condition: string;
  seed: number | null;
  transcript: string;
  intent: Intent | null;
  expected: { status: string; choices?: string[]; feature_id?: string | null; heading_to?: string | null };
});
const results = new Map(readFileSync(join(root, resultsArg), "utf8").trim().split(/\r?\n/).filter(Boolean).map((line) => {
  const r = JSON.parse(line) as { case_id: string; condition: string; seed: number | null; grade: string; got_status: string | null };
  return [`${r.case_id}/${r.condition}/${r.seed ?? "clean"}`, r] as const;
}));
const extraction = (JSON.parse(readFileSync(join(root, "evals/extraction.cases.json"), "utf8")) as { cases: { area: string; text: string; from?: { feature: string; street?: string; heading_deg?: number } }[] }).cases;
const mairie = loadGazetteer("vincennes").find((f) => f.id === "way/83816816")!;

function lastFor(c: SplitCase): LastPosition | null {
  if (c.id === "existing/vincennes-tracks/t5" || c.id === "existing/vincennes-tracks/t9") {
    return { lat: mairie.lat, lon: mairie.lon, ts: now - 60_000, radius_m: 40 };
  }
  const e = extraction.find((x) => x.area === c.area && x.text === c.text);
  const id = e?.from?.feature;
  if (!id) return null;
  const crossing = /^crossing\/(-?[\d.]+),(-?[\d.]+)$/.exec(id);
  if (crossing) return { lat: Number(crossing[1]), lon: Number(crossing[2]), ts: now - 60_000, radius_m: 40 };
  const f = loadGazetteer(c.area).find((g) => g.id === id);
  if (!f) return null;
  return { lat: f.lat, lon: f.lon, ts: now - 60_000, radius_m: 40, ...(e?.from?.street ? { street: e.from.street } : {}), ...(e?.from?.heading_deg != null ? { heading_deg: e.from.heading_deg } : {}) };
}
function tracksFor(c: SplitCase): { n: number }[] {
  return c.id.startsWith("existing/vincennes-tracks/") ? [{ n: 1 }, { n: 2 }, { n: 3 }, { n: 4 }] : [];
}
const languageOf = (c: SplitCase) => (c.lang === "fr" || c.lang === "uk" ? c.lang : "en") as "en" | "fr" | "uk";
const nameLanguageOf = (c: SplitCase) => (c.name_lang === "fr" || c.name_lang === "uk" ? c.name_lang : c.area === "vincennes" ? "fr" : "uk") as "en" | "fr" | "uk";

type Grade = "correct" | "false_placement" | "question";
interface ResolutionLike {
  status: string;
  candidates?: { id: string }[];
  evidence?: { feature_id?: string | null };
  heading_to?: { id: string; lat: number; lon: number };
  track?: { placement?: { pin?: { lat: number; lon: number } } };
  pin?: { lat: number; lon: number };
}
function grade(expected: { status: string; choices?: string[]; feature_id?: string | null; heading_to?: string | null }, out: ResolutionLike): Grade {
  if (expected.status === "ambiguous") {
    const candidates = (out.candidates ?? []).map((x: { id: string }) => x.id);
    if (out.status === "ambiguous" && (!expected.choices?.length || expected.choices.some((id) => candidates.includes(id)))) return "correct";
    return out.status === "resolved" ? "false_placement" : "question";
  }
  if (out.status === "resolved") {
    const gotF = out.evidence?.feature_id ?? null;
    const gotH = out.heading_to?.id ?? null;
    const wantF = expected.feature_id ?? null;
    const wantH = expected.heading_to ?? null;
    if (!wantF && !wantH) return "correct";
    return (wantF == null || gotF === wantF) && (wantH == null || gotH === wantH) ? "correct" : "false_placement";
  }
  return "question";
}

function resolveOne(c: SplitCase, intent: Intent, transcript: string, last: LastPosition | null, tracks: { n: number }[]): ResolutionLike {
  try {
    return resolveReport({ intent, transcript, lastPosition: last, now, gazetteer: loadGazetteer(c.area), areaCentre: AREAS[c.area].centre, tracks, observer: "EVAL" }) as unknown as ResolutionLike;
  } catch {
    return { status: "unresolved", candidates: [] };
  }
}

interface Row {
  c: SplitCase;
  r: (typeof intents)[number];
  expected: { status: string; choices?: string[]; feature_id?: string | null; heading_to?: string | null };
  close: boolean;
  closeDistance: number;
  storedGrade: string;
  storedStatus: string | null;
}
const rows: Row[] = [];
const negatives: { c: SplitCase; name: string }[] = [];
const NEG_PREFIX = /^(?:I'm at|I'm in front of|I'm near|Je suis à|Je suis devant|Je suis près de|Я на|Я перед|Я біля)\s+(.+?)\.$/;
for (const c of split.cases) {
  if (c.split === "dev" && c.kind === "negative-text") {
    const m = NEG_PREFIX.exec(c.text);
    negatives.push({ c, name: m ? m[1] : c.text });
  }
}

function normChars(s: string): string {
  return s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[’'`´]/g, "'").replace(/[^\p{L}\p{N}']+/gu, " ").trim().replace(/\s+/g, " ");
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

for (const r of intents) {
  const c = byId.get(r.case_id);
  if (!c || c.target_feature == null || c.kind === "negative-text") continue;
  const expectedName = loadGazetteer(c.area).find((f) => f.id === c.target_feature)?.name ?? "";
  const distance = expectedName ? nameDistance(expectedName, r.transcript) : 1;
  const stored = results.get(`${r.case_id}/${r.condition}/${r.seed ?? "clean"}`);
  rows.push({
    c,
    r,
    expected: r.expected,
    close: distance <= 0.35,
    closeDistance: distance,
    storedGrade: stored?.grade ?? "question",
    storedStatus: stored?.got_status ?? null,
  });
}

interface Config {
  mode: MatcherMode;
  threshold?: number;
  phoneticDistance?: number;
  shortNameLength?: number;
}
function runSequences(config: Config): Map<string, { grade: Grade; out: ResolutionLike }> {
  const out = new Map<string, { grade: Grade; out: ResolutionLike }>();
  const byCase = new Map<string, Row[]>();
  for (const row of rows) {
    if (!row.r.intent) continue;
    if (!byCase.has(row.c.id)) byCase.set(row.c.id, []);
    byCase.get(row.c.id)!.push(row);
  }
  for (const [caseId, list] of byCase) {
    const c = byId.get(caseId)!;
    let last = lastFor(c);
    const tracks = tracksFor(c);
    for (const row of list) {
      if (!row.r.intent) continue;
      setMatcherContext({
        mode: config.mode,
        lang: languageOf(c),
        nameLang: nameLanguageOf(c),
        threshold: config.threshold,
        phoneticDistance: config.phoneticDistance,
        shortNameLength: config.shortNameLength,
      });
      const res = resolveOne(c, row.r.intent, row.r.transcript, last, tracks);
      setMatcherContext(null);
      const key = `${row.r.case_id}/${row.r.condition}/${row.r.seed ?? "clean"}`;
      out.set(key, { grade: grade(row.expected, res), out: res });
      if (res.status === "resolved") {
        const pt = res.track?.placement?.pin ?? res.pin ?? (res.heading_to ? { lat: res.heading_to.lat, lon: res.heading_to.lon } : null);
        if (pt) last = { lat: pt.lat, lon: pt.lon, ts: now, radius_m: 0 };
      }
    }
  }
  return out;
}

const off = runSequences({ mode: "off" });
let agreeCategory = 0;
let agreeStatus = 0;
const mismatches: { id: string; replay: string; replayStatus: string; stored: string; storedStatus: string | null }[] = [];
for (const row of rows) {
  if (!row.r.intent) continue;
  const key = `${row.r.case_id}/${row.r.condition}/${row.r.seed ?? "clean"}`;
  const replay = off.get(key)!;
  const storedCategory = row.storedGrade === "correct" ? "correct" : row.storedGrade === "false_placement" ? "false_placement" : "question";
  if (replay.grade === storedCategory) agreeCategory++;
  if (replay.out.status === row.storedStatus) agreeStatus++;
  else mismatches.push({ id: key, replay: replay.grade, replayStatus: replay.out.status, stored: storedCategory, storedStatus: row.storedStatus });
}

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
  const run = config.mode === "off" ? off : runSequences(config);
  let correct = 0;
  let falseNamed = 0;
  let recovered = 0;
  let broken = 0;
  let changed = 0;
  let discordantCorrectness = 0;
  let closeN = 0;
  let closeCorrect = 0;
  for (const row of rows) {
    if (!row.r.intent) continue;
    const key = `${row.r.case_id}/${row.r.condition}/${row.r.seed ?? "clean"}`;
    const nowGrade = run.get(key)!.grade;
    if (nowGrade === "correct") correct++;
    if (nowGrade === "false_placement") falseNamed++;
    const offGrade = off.get(key)!.grade;
    if (offGrade !== "correct" && nowGrade === "correct") recovered++;
    if (offGrade === "correct" && nowGrade !== "correct") broken++;
    if (nowGrade !== offGrade) changed++;
    if ((offGrade === "correct") !== (nowGrade === "correct")) discordantCorrectness++;
    if (row.close) {
      closeN++;
      if (nowGrade === "correct") closeCorrect++;
    }
  }
  let negativeFalse = 0;
  for (const n of negatives) {
    setMatcherContext({
      mode: config.mode,
      lang: languageOf(n.c),
      nameLang: nameLanguageOf(n.c),
      threshold: config.threshold,
      phoneticDistance: config.phoneticDistance,
      shortNameLength: config.shortNameLength,
    });
    const intent: Intent = {
      kind: "position",
      landmark_text: n.name,
      landmark_name: n.name,
      landmark_name_lemma: n.name,
      landmark_category: null,
      relation: "at",
      distance_m: null,
      direction: null,
      language: languageOf(n.c),
      confidence: 0.95,
      subject: "self",
      track_ref: null,
      track_kind: null,
      track_count: null,
      track_text: null,
      track_heading: null,
    };
    const res = resolveOne(n.c, intent, n.name, null, []);
    setMatcherContext(null);
    if (res.status === "resolved") negativeFalse++;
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
  for (const phoneticDistance of [0, 1]) candidates.push(metrics({ mode: "v3", threshold, phoneticDistance, shortNameLength: 6 }));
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
  const list = candidates.filter((x) => x.config.mode === m);
  byMode.set(m, list.reduce((a, b) => (better(a, b) ? a : b)));
}
const eligible = [...byMode.values()].filter((x) => x.falseTotal <= baseline.falseTotal);
const bestEligible = eligible.length ? eligible.reduce((a, b) => (better(a, b) ? a : b)) : null;
const adoptable = !!bestEligible && bestEligible.correct > baseline.correct;

const out = {
  at: new Date().toISOString(),
  results: resultsArg,
  intents: intentsArg,
  method: "real resolver on the stored intents, sequential mission state; track list 1-4 for vincennes-tracks, BRAVO 2 last position at the mairie for t5/t9, lastPosition updated after each resolved report",
  rows: rows.filter((r) => r.r.intent).length,
  skipped_no_intent: rows.filter((r) => !r.r.intent).length,
  agreement: {
    category: { ok: agreeCategory, n: rows.filter((r) => r.r.intent).length, rate: agreeCategory / rows.filter((r) => r.r.intent).length },
    status: { ok: agreeStatus, n: rows.filter((r) => r.r.intent).length, rate: agreeStatus / rows.filter((r) => r.r.intent).length },
    mismatches,
  },
  negatives_note: "the name is cut from the template text and passed as landmark_name/landmark_text in a minimal position intent, relation at, no category; no LLM extraction",
  baseline,
  per_variant: [...byMode.values()].map((x) => ({ ...x, eligible: x.falseTotal <= baseline.falseTotal })),
  grid: candidates,
  chosen: bestEligible ? bestEligible.config.mode : "none",
  chosen_metrics: bestEligible,
  adoptable,
  decision: adoptable ? `adopt ${bestEligible!.config.mode}` : "no variant beats the current pipeline within the guardrail",
};
const outFile = resultsArg.replace(/\.jsonl$/, "-matcher-resolver.json");
writeFileSync(join(root, outFile), JSON.stringify(out, null, 1) + "\n");
console.log(JSON.stringify(out, null, 1));
console.log(`Saved ${outFile}`);
