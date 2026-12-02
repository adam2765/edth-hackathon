/**
 * Power of the TEST matcher contrast, using the DEV pipeline→matcher discordance. No STT, no LLM.
 *
 *   npx tsx scripts/power-matcher.ts --matcher evals/results/improve-dev-2026-12-01-20-27-06-matcher.json
 *
 * The 75 DEV rows without a name query are ties in the full population, so the discordance and the
 * net gain are divided by the full DEV row count, not only by the 305 matcher-evaluable rows.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const args = process.argv.slice(2);
const opt = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const matcherArg = opt("matcher") ?? "evals/results/improve-dev-2026-12-01-20-27-06-matcher.json";
const devRows = Number(opt("dev-rows") ?? 380);
const testClips = Number(opt("test-clips") ?? 46);
const testPlaces = Number(opt("test-places") ?? 60);
const devPlaces = Number(opt("dev-places") ?? 40);
const margin = Number(opt("margin") ?? 0.138);

const doc = JSON.parse(readFileSync(join(root, matcherArg), "utf8")) as {
  rows: number;
  skipped_rows: number;
  baseline: { correct: number; falseTotal: number };
  per_variant: {
    config: { mode: string; threshold?: number; phoneticDistance?: number };
    correct: number;
    falseTotal: number;
    recovered: number;
    broken: number;
    changed: number;
    discordantCorrectness: number;
    closeRecall: number;
    eligible: boolean;
  }[];
};

const z = 1.959963984540054 + 0.8416212335729143;
const mde = (pi: number, n: number) => (pi > 0 && n > 0 ? z * Math.sqrt(pi / n) : 0);

const variants = doc.per_variant.map((v) => {
  const netRows = v.recovered - v.broken;
  const netPoints = netRows / devRows;
  const discordanceAll = v.discordantCorrectness / devRows;
  const discordanceEvaluable = v.discordantCorrectness / doc.rows;
  return {
    mode: v.config.mode,
    threshold: v.config.threshold ?? null,
    phonetic_distance: v.config.phoneticDistance ?? null,
    correct: v.correct,
    false_total: v.falseTotal,
    eligible: v.eligible,
    recovered: v.recovered,
    broken: v.broken,
    net_gain_rows: netRows,
    net_gain_points: Number((100 * netPoints).toFixed(1)),
    discordance_all: Number((100 * discordanceAll).toFixed(1)),
    discordance_evaluable: Number((100 * discordanceEvaluable).toFixed(1)),
    mde_60_places: Number((100 * mde(discordanceAll, testPlaces)).toFixed(1)),
    mde_46_clips: Number((100 * mde(discordanceAll, testClips)).toFixed(1)),
    mde_40_places: Number((100 * mde(discordanceAll, devPlaces)).toFixed(1)),
    powered_for_observed_gain: netPoints >= mde(discordanceAll, testPlaces),
  };
});

const out = {
  at: new Date().toISOString(),
  matcher: matcherArg,
  dev_rows: devRows,
  matcher_rows: doc.rows,
  skipped_rows: doc.skipped_rows,
  test_clean_correct_clips: testClips,
  test_places: testPlaces,
  dev_selected_places: devPlaces,
  max_margin_points: Number((100 * margin).toFixed(1)),
  baseline: doc.baseline,
  variants,
  conclusion:
    variants.every((v) => !v.eligible || v.net_gain_rows <= 0)
      ? "no variant passes the guardrail with a positive net gain; the TEST noise run would spend calls without an adoptable matcher"
      : variants.some((v) => v.eligible && v.powered_for_observed_gain)
        ? "at least one eligible variant has an observed gain at or above the MDE"
        : "the eligible variants have observed gains below the MDE; the TEST noise run is underpowered for the measured effect",
};
const outFile = matcherArg.replace(/\.json$/, "-power.json");
writeFileSync(join(root, outFile), JSON.stringify(out, null, 1) + "\n");
console.log(JSON.stringify(out, null, 1));
console.log(`Saved ${outFile}`);
