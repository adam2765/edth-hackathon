/**
 * Scoring for the radio benchmark: word error rate, field accuracy, placement error and the
 * risk/coverage curve. Pure; the CLI is scripts/eval-radio.ts. The WER normalises both sides
 * before comparing, including common number words, so «триста» and "300" count the same.
 */
import { distanceM, type LatLon } from "../geo/geo";

export interface RadioExpected {
  status?: "resolved" | "ambiguous" | "unresolved" | null;
  /** Accepted candidate ids when the expected answer is a question. */
  choices?: string[];
  feature_id?: string | null;
  heading_to?: string | null;
  relation?: string | null;
  distance_m?: number | null;
  direction?: string | null;
  point?: LatLon | null;
}

export interface RadioGot {
  status?: "resolved" | "ambiguous" | "unresolved" | null;
  candidates?: string[];
  question?: string | null;
  /** Set when the coordinator held the report, for example no call sign heard. */
  held?: { reason: string; question?: string | null } | null;
  feature_id?: string | null;
  heading_to?: string | null;
  relation?: string | null;
  distance_m?: number | null;
  direction?: string | null;
  point?: LatLon | null;
  confidence?: number | null;
}

export interface RadioRecord {
  id: string;
  profile: string;
  condition: string;
  /** SHA-256 of the clip, so deterministic conditions can drop byte-identical clips. */
  audio_sha256?: string;
  lang: string;
  reference: string;
  hypothesis: string;
  expected: RadioExpected;
  got: RadioGot;
}

const NUMBER_WORDS: Record<string, string> = {
  zero: "0", one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9", ten: "10",
  eleven: "11", twelve: "12", thirteen: "13", fourteen: "14", fifteen: "15", sixteen: "16", seventeen: "17", eighteen: "18", nineteen: "19", twenty: "20",
  thirty: "30", forty: "40", fifty: "50", sixty: "60", seventy: "70", eighty: "80", ninety: "90", hundred: "100",
  un: "1", une: "1", deux: "2", trois: "3", quatre: "4", cinq: "5", sept: "7", huit: "8", neuf: "9", dix: "10",
  onze: "11", douze: "12", treize: "13", quatorze: "14", quinze: "15", seize: "16", vingt: "20", trente: "30", quarante: "40", cinquante: "50", soixante: "60", cent: "100",
  ноль: "0", нуль: "0", один: "1", одна: "1", две: "2", два: "2", три: "3", четыре: "4", пʼять: "5", пять: "5", шесть: "6", семь: "7", восемь: "8", девять: "9", десять: "10",
  двадцать: "20", тридцать: "30", сорок: "40", пятьдесят: "50", шестьдесят: "60", семьдесят: "70", восемьдесят: "80", девяносто: "90", сто: "100",
  двісті: "200", двести: "200", триста: "300", чотириста: "400", четыреста: "400", пʼятсот: "500", пятьсот: "500",
};

/**
 * Lower case, punctuation and apostrophes out, number words as digits, one space. The same form
 * on the reference and the hypothesis, so a number written two ways is not a word error.
 */
export function normalizeWer(text: string): string {
  const clean = text
    .toLowerCase()
    .normalize("NFC")
    .replace(/[’'`ʼ]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
  const out: string[] = [];
  for (const token of clean.split(/\s+/).filter(Boolean)) {
    out.push(NUMBER_WORDS[token] ?? token);
  }
  return out.join(" ");
}

/** Levenshtein distance on tokens. */
export function editDistance(a: string[], b: string[]): number {
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    previous = current;
  }
  return previous[b.length];
}

export interface Wer {
  errors: number;
  words: number;
  rate: number;
}

export function wordErrorRate(reference: string, hypothesis: string): Wer {
  const ref = normalizeWer(reference).split(" ").filter(Boolean);
  const hyp = normalizeWer(hypothesis).split(" ").filter(Boolean);
  const errors = editDistance(ref, hyp);
  return { errors, words: ref.length, rate: ref.length ? errors / ref.length : hyp.length ? 1 : 0 };
}

export type Field = "place" | "relation" | "distance" | "bearing";

export interface FieldTally {
  correct: number;
  total: number;
}

function same(a: unknown, b: unknown): boolean {
  return a == null || b == null ? a == null && b == null : String(a) === String(b);
}

export function fieldResults(r: RadioRecord): Record<Field, boolean | null> {
  const e = r.expected;
  const g = r.got;
  const resolved = !e.status || e.status === "resolved";
  return {
    place:
      !resolved || (e.feature_id == null && e.heading_to == null)
        ? null
        : (e.feature_id == null || same(e.feature_id, g.feature_id)) &&
          (e.heading_to == null || same(e.heading_to, g.heading_to)),
    relation: !resolved || e.relation == null ? null : same(e.relation, g.relation),
    distance: !resolved || e.distance_m == null ? null : e.distance_m === g.distance_m,
    bearing: !resolved || e.direction == null ? null : same(e.direction, g.direction),
  };
}

export function fieldAccuracy(records: RadioRecord[]): Record<Field, FieldTally> {
  const out: Record<Field, FieldTally> = {
    place: { correct: 0, total: 0 },
    relation: { correct: 0, total: 0 },
    distance: { correct: 0, total: 0 },
    bearing: { correct: 0, total: 0 },
  };
  for (const r of records) {
    const fields = fieldResults(r);
    for (const key of Object.keys(fields) as Field[]) {
      const value = fields[key];
      if (value == null) continue;
      out[key].total++;
      if (value) out[key].correct++;
    }
  }
  return out;
}

/** The map point of a record: its placement, a track's placement, or the destination. */
export function gotPoint(r: RadioRecord): LatLon | null {
  return r.got.point ?? null;
}

export function placementErrorM(r: RadioRecord): number | null {
  if (!r.expected.point || !gotPoint(r)) return null;
  return distanceM(r.expected.point, gotPoint(r)!);
}

export function quantile(xs: number[], q: number): number {
  if (!xs.length) return Number.NaN;
  const s = [...xs].sort((a, b) => a - b);
  const at = (s.length - 1) * q;
  const lo = Math.floor(at);
  const hi = Math.ceil(at);
  return s[lo] + (s[hi] - s[lo]) * (at - lo);
}

export interface Placement {
  n: number;
  median_m: number;
  p90_m: number;
}

export function placement(records: RadioRecord[]): Placement {
  const errors = records.map(placementErrorM).filter((x): x is number => x != null);
  return { n: errors.length, median_m: quantile(errors, 0.5), p90_m: quantile(errors, 0.9) };
}

/** Whether the answer placed a point, and whether that point is the expected one. */
function placed(r: RadioRecord): boolean {
  return r.got.status === "resolved" && (r.got.point != null || r.got.feature_id != null || r.got.heading_to != null);
}

/** Whether the coordinator's answer matches the expected answer, including an expected question. */
export function outcomeCorrect(r: RadioRecord): boolean {
  const e = r.expected;
  const g = r.got;
  if (e.status === "ambiguous") {
    return g.status === "ambiguous" && (!e.choices?.length || e.choices.some((id) => (g.candidates ?? []).includes(id)));
  }
  if (e.status === "unresolved") return g.status === "unresolved";
  if (g.status !== "resolved") return false;
  if (e.feature_id == null && e.heading_to == null) return true;
  return (
    (e.feature_id == null || same(e.feature_id, g.feature_id)) &&
    (e.heading_to == null || same(e.heading_to, g.heading_to))
  );
}

/**
 * When the coordinator asks with candidates, whether the place the case expects is one of them.
 * Null when there is no such question, or the case expects no named place.
 */
export function candidateHit(r: RadioRecord): boolean | null {
  const g = r.got;
  if ((g.status !== "ambiguous" && g.status !== "unresolved") || !g.candidates?.length) return null;
  const e = r.expected;
  if (e.status === "ambiguous") {
    if (!e.choices?.length) return null;
    return e.choices.some((id) => g.candidates!.includes(id));
  }
  if (e.status === "resolved" || !e.status) {
    const want = [e.feature_id, e.heading_to].filter((id): id is string => id != null);
    if (!want.length) return null;
    return want.some((id) => g.candidates!.includes(id));
  }
  return null;
}

/** An expected placement answered by a question, or any question when a placement was expected. */
export function unexpectedQuestion(r: RadioRecord): boolean {
  if (r.got.held != null) return false;
  const expectedResolved = !r.expected.status || r.expected.status === "resolved";
  return expectedResolved && (r.got.status === "ambiguous" || r.got.status === "unresolved");
}

/** An expected choice question answered differently (wrong candidates or another kind of question). */
export function wrongExpectedQuestion(r: RadioRecord): boolean {
  return r.expected.status === "ambiguous" && r.got.held == null && !outcomeCorrect(r);
}

function rightPlace(r: RadioRecord): boolean {
  return outcomeCorrect(r);
}

export interface RiskPoint {
  threshold: number;
  coverage: number;
  risk: number;
  questions: number;
  placed: number;
}

/** Coverage of confident placements and the share of those that are wrong, plus questions. */
export function riskCoverage(records: RadioRecord[], thresholds = [0, 0.25, 0.5, 0.75, 0.9]): RiskPoint[] {
  return thresholds.map((threshold) => {
    const total = records.length;
    let covered = 0;
    let wrong = 0;
    let questions = 0;
    for (const r of records) {
      const confidence = r.got.confidence ?? 0;
      if (!placed(r)) {
        questions++;
        continue;
      }
      if (confidence < threshold) {
        questions++;
        continue;
      }
      covered++;
      if (!rightPlace(r)) wrong++;
    }
    return {
      threshold,
      coverage: total ? covered / total : 0,
      risk: covered ? wrong / covered : 0,
      questions: total ? questions / total : 0,
      placed: covered,
    };
  });
}

export interface Interval {
  lo: number;
  hi: number;
}

export function wilson(k: number, n: number, z = 1.96): Interval {
  if (!n) return { lo: Number.NaN, hi: Number.NaN };
  const p = k / n;
  const den = 1 + (z * z) / n;
  const mid = (p + (z * z) / (2 * n)) / den;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / den;
  return { lo: Math.max(0, mid - half), hi: Math.min(1, mid + half) };
}

export function rngFrom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function bootstrapQuantile(values: number[], q: number, seed = 20261128, reps = 1000): Interval {
  if (!values.length) return { lo: Number.NaN, hi: Number.NaN };
  const rng = rngFrom(seed);
  const out: number[] = [];
  for (let r = 0; r < reps; r++) {
    const sample = new Array<number>(values.length);
    for (let i = 0; i < values.length; i++) sample[i] = values[Math.floor(rng() * values.length)];
    out.push(quantile(sample, q));
  }
  return { lo: quantile(out, 0.025), hi: quantile(out, 0.975) };
}

export interface RadioSummary {
  n: number;
  wer: Wer;
  outcomes: { correct: number; total: number; held: number; unexpected_questions: number; wrong_expected_question: number };
  fields: Record<Field, FieldTally>;
  placement: Placement;
  risk: RiskPoint[];
  languages: Record<string, { n: number; wer: Wer }>;
  profiles: Record<string, { n: number; wer: Wer; placement: Placement }>;
}

export function summarise(records: RadioRecord[], thresholds?: number[]): RadioSummary {
  const errors = records.map((r) => wordErrorRate(r.reference, r.hypothesis));
  const totalErrors = errors.reduce((a, b) => a + b.errors, 0);
  const totalWords = errors.reduce((a, b) => a + b.words, 0);
  const languages: RadioSummary["languages"] = {};
  for (const r of records) {
    const wer = wordErrorRate(r.reference, r.hypothesis);
    const current = languages[r.lang] ?? { n: 0, wer: { errors: 0, words: 0, rate: 0 } };
    current.n++;
    current.wer.errors += wer.errors;
    current.wer.words += wer.words;
    current.wer.rate = current.wer.words ? current.wer.errors / current.wer.words : 0;
    languages[r.lang] = current;
  }
  const profiles: RadioSummary["profiles"] = {};
  for (const profile of new Set(records.map((r) => r.profile))) {
    const rows = records.filter((r) => r.profile === profile);
    const wer = rows.map((r) => wordErrorRate(r.reference, r.hypothesis)).reduce(
      (a, b) => ({ errors: a.errors + b.errors, words: a.words + b.words, rate: 0 }),
      { errors: 0, words: 0, rate: 0 },
    );
    wer.rate = wer.words ? wer.errors / wer.words : 0;
    profiles[profile] = { n: rows.length, wer, placement: placement(rows) };
  }
  const outcomes = {
    correct: records.filter(outcomeCorrect).length,
    total: records.length,
    held: records.filter((r) => r.got.held != null).length,
    unexpected_questions: records.filter(unexpectedQuestion).length,
    wrong_expected_question: records.filter(wrongExpectedQuestion).length,
  };
  return {
    n: records.length,
    wer: { errors: totalErrors, words: totalWords, rate: totalWords ? totalErrors / totalWords : 0 },
    outcomes,
    fields: fieldAccuracy(records),
    placement: placement(records),
    risk: riskCoverage(records, thresholds),
    languages,
    profiles,
  };
}
