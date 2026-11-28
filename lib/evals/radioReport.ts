/**
 * Markdown for the radio benchmark. Pure: records in, text out. Every group shows its n, and a
 * difference is only claimed when the two 95% intervals do not overlap; otherwise the report says
 * "not distinguishable with n clips".
 */
import { distanceM } from "../geo/geo";
import {
  bootstrapQuantile,
  fieldResults,
  outcomeCorrect,
  placement,
  unexpectedQuestion,
  wrongExpectedQuestion,
  quantile,
  wilson,
  wordErrorRate,
  type Field,
  type Interval,
  type RadioRecord,
} from "./radio";

export const MIN_INTERVAL_N = 5;
export const SMALL_N_NOTE = "n trop petit pour un intervalle";

export const CHAIN_NOTE = "The degradation chain has not been validated by listening (cha?ne non valid?e ? l'?coute).";

export const SYNTHETIC_NOTE =
  "The source clips are synthetic macOS voices: 15 English, 3 French and 11 Ukrainian. This benchmark measures the pipeline's robustness to degradation, not its performance on real radio speech.";

/** The clip's name without its profile and condition: the same key in clean and degraded runs. */
export function clipKey(r: RadioRecord): string {
  const prefix = `${r.profile}/${r.condition}/`;
  return r.id.startsWith(prefix) ? r.id.slice(prefix.length) : r.id;
}

const cell = (text: string) => text.replace(/\|/g, "\\|");

function expectedText(r: RadioRecord): string {
  const e = r.expected;
  const parts: string[] = [e.status ?? "resolved"];
  if (e.feature_id) parts.push(e.feature_id);
  if (e.heading_to) parts.push(`towards ${e.heading_to}`);
  if (e.choices?.length) parts.push(`choices ${e.choices.join(", ")}`);
  return cell(parts.join(" ; "));
}

function gotText(r: RadioRecord): string {
  const g = r.got;
  const parts = [g.status ?? "no status"];
  if (g.feature_id) parts.push(g.feature_id);
  if (g.heading_to) parts.push(`towards ${g.heading_to}`);
  if (g.candidates?.length) parts.push(`candidates ${g.candidates.join(", ")}`);
  if (g.question) parts.push(`question "${g.question}"`);
  if (g.held) parts.push(`held (${g.held.reason}${g.held.question ? `: ${g.held.question}` : ""})`);
  return cell(parts.join(" ; "));
}

function failureReason(r: RadioRecord): string {
  if (r.got.held) return "held";
  if (unexpectedQuestion(r)) return "unexpected question";
  if (wrongExpectedQuestion(r)) return "wrong expected question";
  return "wrong answer";
}

export interface Group {
  key: string;
  profile: string;
  condition: string;
  n: number;
  records: RadioRecord[];
  wer: number;
  wer_ci: Interval;
  fields: Record<Field, { correct: number; total: number; rate: number; ci: Interval }>;
  placement: { n: number; median_m: number; p90_m: number; median_ci: Interval; p90_ci: Interval };
  risk: { placed: number; wrong: number; coverage: number; risk: number; questions: number };
  outcome: { correct: number; total: number; held: number; unexpected: number; wrong_question: number };
}

function werOf(rows: RadioRecord[]): { errors: number; words: number; rate: number } {
  let errors = 0;
  let words = 0;
  for (const r of rows) {
    const w = wordErrorRate(r.reference, r.hypothesis);
    errors += w.errors;
    words += w.words;
  }
  return { errors, words, rate: words ? errors / words : 0 };
}

function werInterval(rows: RadioRecord[], seed: number): Interval {
  if (!rows.length) return { lo: Number.NaN, hi: Number.NaN };
  const rng = (() => {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  })();
  const samples: number[] = [];
  for (let k = 0; k < 500; k++) {
    let errors = 0;
    let words = 0;
    for (let i = 0; i < rows.length; i++) {
      const r = rows[Math.floor(rng() * rows.length)];
      const w = wordErrorRate(r.reference, r.hypothesis);
      errors += w.errors;
      words += w.words;
    }
    samples.push(words ? errors / words : 0);
  }
  return { lo: quantile(samples, 0.025), hi: quantile(samples, 0.975) };
}

export function groups(records: RadioRecord[]): Group[] {
  const by = new Map<string, RadioRecord[]>();
  for (const r of records) {
    const key = `${r.profile}/${r.condition}`;
    by.set(key, [...(by.get(key) ?? []), r]);
  }
  return [...by.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, rows]) => {
      const profile = rows[0].profile;
      const condition = rows[0].condition;
      const wer = werOf(rows);
      const p = placement(rows);
      const errors = rows.map((r) => (r.expected.point && r.got.point ? distanceM(r.expected.point, r.got.point) : null)).filter((x): x is number => x != null);
      const fields: Group["fields"] = {
        place: { correct: 0, total: 0, rate: 0, ci: { lo: Number.NaN, hi: Number.NaN } },
        relation: { correct: 0, total: 0, rate: 0, ci: { lo: Number.NaN, hi: Number.NaN } },
        distance: { correct: 0, total: 0, rate: 0, ci: { lo: Number.NaN, hi: Number.NaN } },
        bearing: { correct: 0, total: 0, rate: 0, ci: { lo: Number.NaN, hi: Number.NaN } },
      };
      for (const r of rows) {
        const f = fieldResults(r);
        for (const key of Object.keys(f) as Field[]) {
          const value = f[key];
          if (value == null) continue;
          fields[key].total++;
          if (value) fields[key].correct++;
        }
      }
      for (const key of Object.keys(fields) as Field[]) {
        const x = fields[key];
        x.rate = x.total ? x.correct / x.total : 0;
        x.ci = x.total >= MIN_INTERVAL_N ? wilson(x.correct, x.total) : { lo: Number.NaN, hi: Number.NaN };
      }
      let placed = 0;
      let wrong = 0;
      for (const r of rows) {
        if (r.got.status !== "resolved" || (!r.got.point && !r.got.feature_id && !r.got.heading_to)) continue;
        placed++;
        const want = r.expected.feature_id ?? r.expected.heading_to;
        const got = r.expected.feature_id ? r.got.feature_id : r.got.heading_to;
        if (want != null && got !== want) wrong++;
      }
      return {
        key,
        outcome: { correct: rows.filter(outcomeCorrect).length, total: rows.length, held: rows.filter((r) => r.got.held != null).length, unexpected: rows.filter(unexpectedQuestion).length, wrong_question: rows.filter(wrongExpectedQuestion).length },
        profile,
        condition,
        n: rows.length,
        records: rows,
        wer: wer.rate,
        wer_ci: rows.length >= MIN_INTERVAL_N ? werInterval(rows, 20261128 + rows.length) : { lo: Number.NaN, hi: Number.NaN },
        fields,
        placement: {
          n: errors.length,
          median_m: p.median_m,
          p90_m: p.p90_m,
          median_ci: errors.length >= MIN_INTERVAL_N ? bootstrapQuantile(errors, 0.5) : { lo: Number.NaN, hi: Number.NaN },
          p90_ci: errors.length >= MIN_INTERVAL_N ? bootstrapQuantile(errors, 0.9) : { lo: Number.NaN, hi: Number.NaN },
        },
        risk: {
          placed,
          wrong,
          coverage: rows.length ? placed / rows.length : 0,
          risk: placed ? wrong / placed : 0,
          questions: rows.length ? (rows.length - placed) / rows.length : 0,
        },
      };
    });
}

export function overlap(a: Interval, b: Interval): boolean {
  if (!Number.isFinite(a.lo) || !Number.isFinite(b.lo)) return true;
  return a.lo <= b.hi && b.lo <= a.hi;
}

const pct = (x: number) => (Number.isFinite(x) ? `${(100 * x).toFixed(0)}%` : "-");
const num = (x: number) => (Number.isFinite(x) ? x.toFixed(1) : "-");
const ci = (i: Interval, scale = 1) => (Number.isFinite(i.lo) ? `[${(scale * i.lo).toFixed(1)}-${(scale * i.hi).toFixed(1)}]` : "-");
const ciPct = (i: Interval) => (Number.isFinite(i.lo) ? `[${(100 * i.lo).toFixed(0)}-${(100 * i.hi).toFixed(0)}]` : "-");
const small = `(${SMALL_N_NOTE})`;

/** The sentence for a comparison: only a non-overlapping interval earns a direction. */
export function compareText(labelA: string, a: Interval, labelB: string, b: Interval, nA: number, nB: number): string {
  const small = nA < MIN_INTERVAL_N || nB < MIN_INTERVAL_N;
  if (small) return `not distinguishable with n = ${nA} and ${nB} clips (${SMALL_N_NOTE}) (non distinguable avec n clips)`;
  if (overlap(a, b)) return `not distinguishable with n = ${nA} and ${nB} clips (non distinguable avec n clips)`;
  const direction = a.lo > b.hi ? `${labelA} is higher than ${labelB}` : `${labelB} is higher than ${labelA}`;
  return `${direction}: ${labelA} ${ciPct(a)} vs ${labelB} ${ciPct(b)} (n = ${nA} and ${nB})`;
}

export function buildReport(
  records: RadioRecord[],
  meta: { at: string; base?: string; note?: string; stt?: string; baseline?: RadioRecord[] },
): string {
  const ownClean = records.filter((r) => r.condition === "clean");
  const baselineClean = (meta.baseline ?? []).filter((r) => r.condition === "clean");
  const clean = ownClean.length ? ownClean : baselineClean;
  const degraded = records.filter((r) => r.condition !== "clean");
  const cleanCorrect = new Set(clean.filter(outcomeCorrect).map(clipKey));
  const scoped = clean.length ? [...clean, ...degraded.filter((r) => cleanCorrect.has(clipKey(r)))] : records;
  const gs = groups(scoped);
  const failed: RadioRecord[] = [];
  const seen = new Set<string>();
  for (const r of clean) {
    const key = clipKey(r);
    if (outcomeCorrect(r) || seen.has(key)) continue;
    seen.add(key);
    failed.push(r);
  }
  const lines: string[] = [];
  lines.push("# Radio benchmark");
  lines.push("");
  lines.push(`Generated ${meta.at}${meta.base ? ` against ${meta.base}` : ""}.`);
  if (meta.stt) lines.push(`Speech-to-text model: \`${meta.stt}\`.`);
  lines.push("");
  lines.push(SYNTHETIC_NOTE);
  lines.push("");
  lines.push(CHAIN_NOTE);
  lines.push("");
  lines.push("Every group shows its n. A group under 5 clips shows raw values and 'n trop petit pour un intervalle', with no bootstrap interval. A difference is only named when the two 95% intervals do not overlap; otherwise the report says not distinguishable with n clips. A question is never counted as a placement.");
  lines.push("");
  if (clean.length) {
    lines.push("Degraded groups keep only the clips whose clean run is correct; the n shown is that count. Clips that fail clean are listed below and are not scored in degraded groups.");
  } else {
    lines.push("No clean baseline is present: degraded groups are shown on all clips, without filtering.");
  }
  if (!degraded.length) lines.push("");
  if (!degraded.length) lines.push("This report contains the clean baseline only.");
  lines.push("");
  lines.push("## Groups");
  lines.push("");
  lines.push("| profile / condition | n | WER | outcome | held | unexpected Q | wrong expected Q | place | relation | distance | bearing | placement median (n) | placement p90 | 90% coverage | risk | questions |");
  lines.push("|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|");
  for (const g of gs) {
    lines.push(
      `| ${g.profile} / ${g.condition} | ${g.n} | ${pct(g.wer)} ${g.n < MIN_INTERVAL_N ? small : ciPct(g.wer_ci)} | ${pct(g.outcome.correct / Math.max(1, g.outcome.total))} (${g.outcome.correct}/${g.outcome.total}) | ${g.outcome.held} | ${g.outcome.unexpected} | ${g.outcome.wrong_question} | ${pct(g.fields.place.rate)} (${g.fields.place.total}) ${g.fields.place.total < MIN_INTERVAL_N ? small : ciPct(g.fields.place.ci)} | ${pct(g.fields.relation.rate)} (${g.fields.relation.total}) ${g.fields.relation.total < MIN_INTERVAL_N ? small : ciPct(g.fields.relation.ci)} | ${pct(g.fields.distance.rate)} (${g.fields.distance.total}) ${g.fields.distance.total < MIN_INTERVAL_N ? small : ciPct(g.fields.distance.ci)} | ${pct(g.fields.bearing.rate)} (${g.fields.bearing.total}) ${g.fields.bearing.total < MIN_INTERVAL_N ? small : ciPct(g.fields.bearing.ci)} | ${num(g.placement.median_m)} m (${g.placement.n}) ${g.placement.n < MIN_INTERVAL_N ? small : ci(g.placement.median_ci)} | ${num(g.placement.p90_m)} m ${g.placement.n < MIN_INTERVAL_N ? small : ci(g.placement.p90_ci)} | ${pct(g.risk.coverage)} | ${pct(g.risk.risk)} | ${pct(g.risk.questions)} |`,
    );
  }
  lines.push("");
  lines.push("## Clips failing clean");
  lines.push("");
  if (!clean.length) {
    lines.push("No clean run in this report.");
  } else if (!failed.length) {
    lines.push("None: every clean clip matched its expected answer.");
  } else {
    lines.push("| clip | transcript | expected | coordinator | reason |");
    lines.push("|---|---|---|---|---|");
    for (const r of failed) {
      lines.push(`| ${clipKey(r)} | ${cell(r.hypothesis)} | ${expectedText(r)} | ${gotText(r)} | ${failureReason(r)} |`);
    }
  }
  lines.push("");
  lines.push("## Comparison");
  lines.push("");
  for (let i = 0; i < gs.length; i++) {
    for (let j = i + 1; j < gs.length; j++) {
      const a = gs[i];
      const b = gs[j];
      lines.push(`- ${a.key} vs ${b.key}: WER ${compareText(a.key, a.wer_ci, b.key, b.wer_ci, a.n, b.n)}; placement median ${compareText(a.key, a.placement.median_ci, b.key, b.placement.median_ci, a.placement.n, b.placement.n)}.`);
    }
  }
  lines.push("");
  lines.push("## Limits");
  lines.push("");
  lines.push("Synthetic macOS voices only; no real radio recording, microphone or channel. The noise and degradation are generated from the open sets and the fixed seed in `docs/radio-benchmark.md`. No conclusion for real voices follows.");
  return lines.join("\n") + "\n";
}
