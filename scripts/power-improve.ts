/**
 * Power recalculation for the DEV selection and the TEST design. No STT, no LLM.
 *
 *   npx tsx scripts/power-improve.ts --results evals/results/improve-dev-<stamp>.jsonl
 *   npx tsx scripts/power-improve.ts --results ... --test-clean-correct 40
 *
 * The smallest detectable gain uses the paired discordant proportion pi and a two-sided alpha of
 * 0.05 at 80% power: MDE = (z_0.975 + z_0.8) * sqrt(pi / n). n is the number of places (clusters)
 * or clips, reported separately.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const args = process.argv.slice(2);
const opt = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const resultsArg = opt("results");
if (!resultsArg) throw new Error("--results is required");
const testCleanCorrect = opt("test-clean-correct") ? Number(opt("test-clean-correct")) : undefined;
const testPlaces = Number(opt("test-places") ?? 60);

interface Row {
  case_id: string;
  target_feature: string | null;
  condition: string;
  seed: number | null;
  grade: string;
  transcript: string;
}
const rows = readFileSync(join(root, resultsArg), "utf8").trim().split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line) as Row);
const named = rows.filter((r) => r.target_feature != null);
const cleanCorrect = named.filter((r) => r.condition === "clean" && r.grade === "correct");
const ids = new Set(cleanCorrect.map((r) => r.case_id));
const places = new Set(cleanCorrect.map((r) => r.target_feature!));
const noisy = named.filter((r) => r.condition !== "clean" && ids.has(r.case_id));

const z = 1.959963984540054 + 0.8416212335729143;
const mde = (pi: number, n: number) => (pi > 0 && n > 0 ? z * Math.sqrt(pi / n) : 0);
const failureRate = (condition: string) => {
  const list = noisy.filter((r) => r.condition === condition);
  return list.length ? list.filter((r) => r.grade !== "correct").length / list.length : 0;
};
const pi5 = failureRate("noise_5db");
const pi0 = failureRate("noise_0db");
const pip = noisy.length ? noisy.filter((r) => r.grade !== "correct").length / noisy.length : 0;

const table = (label: string, pi: number) => [60, 72, places.size].map((n) => ({
  label,
  pi: Number(pi.toFixed(3)),
  n,
  mde_points: Number((100 * mde(pi, n)).toFixed(1)),
}));

const out = {
  at: new Date().toISOString(),
  results: resultsArg,
  dev_selection: {
    clean_correct_clips: ids.size,
    clean_correct_places: places.size,
    noisy_rows: noisy.length,
    discordant_5db: Number(pi5.toFixed(3)),
    discordant_0db: Number(pi0.toFixed(3)),
    discordant_pooled: Number(pip.toFixed(3)),
  },
  dev_mde: [...table("5db", pi5), ...table("0db", pi0)],
  protocol_table: [0.15, 0.25, 0.35].map((pi) => ({ discordant: pi, mde_60_places: Number((100 * mde(pi, 60)).toFixed(1)), mde_72_clips: Number((100 * mde(pi, 72)).toFixed(1)) })),
  test_design: testCleanCorrect == null ? null : {
    clean_correct_clips_read: testCleanCorrect,
    design_clips: 72,
    design_places: 60,
    places_read: false,
    mde_5db_60_places: Number((100 * mde(pi5, testPlaces)).toFixed(1)),
    mde_0db_60_places: Number((100 * mde(pi0, testPlaces)).toFixed(1)),
    mde_5db_46_clips: Number((100 * mde(pi5, 46)).toFixed(1)),
    mde_0db_46_clips: Number((100 * mde(pi0, 46)).toFixed(1)),
    mde_5db_40_places: Number((100 * mde(pi5, 40)).toFixed(1)),
    mde_0db_40_places: Number((100 * mde(pi0, 40)).toFixed(1)),
    note: "the number of places in the clean-correct TEST selection is sealed; 60 is the design bound and 40 is the DEV selection",
  },
};
console.log(JSON.stringify(out, null, 1));
