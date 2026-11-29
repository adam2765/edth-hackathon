/**
 * Draw the two small SVGs used by evals/radio-synthesis.md.
 *
 * WER is cumulative: total word errors / total words across clips. A multi-draw point is the mean
 * of the draw-level cumulative WERs. The bars resample clips with replacement.
 *
 *   npx tsx scripts/radio-figures.ts
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { clipKey } from "../lib/evals/radioReport";
import { wordErrorRate, type RadioRecord } from "../lib/evals/radio";

const root = join(__dirname, "..");
const load = (file: string) =>
  readFileSync(join(root, file), "utf8")
    .trim()
    .split(/\r?\n/)
    .map((line) => JSON.parse(line) as RadioRecord);

const files = {
  analog20: "evals/results/radio-analog-2026-11-29-01-41-56.jsonl",
  analog10: "evals/results/radio-analog-2026-11-29-01-46-34.jsonl",
  analog5: ["evals/results/radio-analog-2026-11-29-01-51-11.jsonl", "evals/results/radio-analog-2026-11-29-16-30-00.jsonl", "evals/results/radio-analog-2026-11-29-16-39-00.jsonl"],
  analog0: ["evals/results/radio-analog-2026-11-28-22-18-17.jsonl", "evals/results/radio-analog-2026-11-29-16-30-00.jsonl", "evals/results/radio-analog-2026-11-29-16-39-00.jsonl"],
  digital20: "evals/results/radio-digital-2026-11-29-15-39-19.jsonl",
  digital10: "evals/results/radio-digital-2026-11-29-15-43-55.jsonl",
  digital5: "evals/results/radio-digital-2026-11-29-15-48-29.jsonl",
  digital0: "evals/results/radio-digital-2026-11-29-15-52-55.jsonl",
  bitrate: "evals/results/radio-analog-2026-11-29-17-38-36.jsonl",
};

export type Point = { x: number; wer: number; lo: number; hi: number };
type ClipW = { errors: number; words: number };

function quantile(xs: number[], q: number): number {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.round(q * (s.length - 1))))];
}

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clipWords(file: string, condition?: string): Map<string, ClipW> {
  const out = new Map<string, ClipW>();
  for (const r of load(file).filter((x) => !condition || x.condition === condition)) {
    const w = wordErrorRate(r.reference, r.hypothesis);
    out.set(clipKey(r), { errors: w.errors, words: w.words });
  }
  return out;
}

function cumulative(perClip: Map<string, ClipW>, seed: number): Point {
  const clips = [...perClip.entries()];
  const sum = (selected: typeof clips): { errors: number; words: number } =>
    selected.reduce(
      (s, [, v]) => ({ errors: s.errors + v.errors, words: s.words + v.words }),
      { errors: 0, words: 0 },
    );
  const total = sum(clips);
  const random = rng(seed);
  const samples: number[] = [];
  for (let k = 0; k < 2000; k++) {
    const picked: typeof clips = [];
    for (let i = 0; i < clips.length; i++) picked.push(clips[Math.floor(random() * clips.length)]);
    const s = sum(picked);
    samples.push(s.words ? s.errors / s.words : 0);
  }
  return {
    x: 0,
    wer: total.words ? total.errors / total.words : 0,
    lo: quantile(samples, 0.025),
    hi: quantile(samples, 0.975),
  };
}

function one(file: string, condition?: string, seed = 1): Point {
  return cumulative(clipWords(file, condition), seed);
}

function many(fileList: string[], condition: string, seed = 1): Point {
  const draws = fileList.map((file) => clipWords(file, condition));
  const keys = [...new Set(draws.flatMap((d) => [...d.keys()]))];
  const observed = draws.map((draw) => {
    let errors = 0;
    let words = 0;
    for (const key of keys) {
      const c = draw.get(key);
      if (!c) continue;
      errors += c.errors;
      words += c.words;
    }
    return words ? errors / words : 0;
  });
  const random = rng(seed);
  const samples: number[] = [];
  for (let k = 0; k < 2000; k++) {
    const picked: string[] = [];
    for (let i = 0; i < keys.length; i++) picked.push(keys[Math.floor(random() * keys.length)]);
    const perDraw = draws.map((draw) => {
      let errors = 0;
      let words = 0;
      for (const key of picked) {
        const c = draw.get(key);
        if (!c) continue;
        errors += c.errors;
        words += c.words;
      }
      return words ? errors / words : 0;
    });
    samples.push(perDraw.reduce((s, x) => s + x, 0) / perDraw.length);
  }
  return {
    x: 0,
    wer: observed.reduce((s, x) => s + x, 0) / observed.length,
    lo: quantile(samples, 0.025),
    hi: quantile(samples, 0.975),
  };
}

export function figurePoints(): {
  analog: Point[];
  digital: Point[];
  bitrate: Point[];
} {
  const analog = [
    { ...many(files.analog0, "noise_0db", 11), x: 0 },
    { ...many(files.analog5, "noise_5db", 12), x: 5 },
    { ...one(files.analog10, undefined, 13), x: 10 },
    { ...one(files.analog20, undefined, 14), x: 20 },
  ];
  const digital = [
    { ...one(files.digital0, undefined, 21), x: 0 },
    { ...one(files.digital5, undefined, 22), x: 5 },
    { ...one(files.digital10, undefined, 23), x: 10 },
    { ...one(files.digital20, undefined, 24), x: 20 },
  ];
  const bitrate = ["bp_opus_6k", "bp_opus_12k", "bp_opus_24k"].map((condition, i) => ({
    ...one(files.bitrate, condition, 31 + i),
    x: [6, 12, 24][i],
  }));
  return { analog, digital, bitrate };
}

function svgSnr(a: Point[], d: Point[]): string {
  const W = 620;
  const H = 360;
  const left = 62;
  const right = 20;
  const top = 24;
  const bottom = 54;
  const xs = [0, 5, 10, 20];
  const px = (x: number) => left + (x / 20) * (W - left - right);
  const py = (y: number) => H - bottom - y * (H - top - bottom);
  const series = (points: Point[], color: string) => {
    const line = points.map((p, i) => `${i ? "L" : "M"} ${px(p.x).toFixed(1)} ${py(p.wer).toFixed(1)}`).join(" ");
    const bars = points
      .map((p) => `<line x1="${px(p.x).toFixed(1)}" y1="${py(p.lo).toFixed(1)}" x2="${px(p.x).toFixed(1)}" y2="${py(p.hi).toFixed(1)}" stroke="${color}" stroke-width="1.5"/><line x1="${(px(p.x) - 4).toFixed(1)}" y1="${py(p.hi).toFixed(1)}" x2="${(px(p.x) + 4).toFixed(1)}" y2="${py(p.hi).toFixed(1)}" stroke="${color}"/><line x1="${(px(p.x) - 4).toFixed(1)}" y1="${py(p.lo).toFixed(1)}" x2="${(px(p.x) + 4).toFixed(1)}" y2="${py(p.lo).toFixed(1)}" stroke="${color}"/>`)
      .join("");
    const dots = points.map((p) => `<circle cx="${px(p.x).toFixed(1)}" cy="${py(p.wer).toFixed(1)}" r="4" fill="${color}"/>`).join("");
    return `<path d="${line}" fill="none" stroke="${color}" stroke-width="2"/>${bars}${dots}`;
  };
  const yLabels = [0, 0.25, 0.5, 0.75, 1]
    .map((y) => `<line x1="${left}" y1="${py(y).toFixed(1)}" x2="${W - right}" y2="${py(y).toFixed(1)}" stroke="#dde"/><text x="${left - 8}" y="${(py(y) + 4).toFixed(1)}" text-anchor="end" font-size="11">${Math.round(100 * y)}%</text>`)
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img">
<rect width="100%" height="100%" fill="#fff"/>
<text x="${left}" y="16" font-size="13" font-weight="bold">WER by SNR, cumulative errors/words, bootstrap by clip</text>
${yLabels}<line x1="${left}" y1="${top}" x2="${left}" y2="${H - bottom}" stroke="#234"/><line x1="${left}" y1="${H - bottom}" x2="${W - right}" y2="${H - bottom}" stroke="#234"/>
${series(a, "#234")}${series(d, "#b33")}
${xs.map((x) => `<text x="${px(x).toFixed(1)}" y="${H - bottom + 20}" text-anchor="middle" font-size="12">${x} dB</text>`).join("")}
<text x="${W - right - 150}" y="${top + 10}" font-size="12" fill="#234">analog</text><text x="${W - right - 70}" y="${top + 10}" font-size="12" fill="#b33">digital</text>
</svg>`;
}

function svgBitrate(points: Point[]): string {
  const W = 620;
  const H = 360;
  const left = 62;
  const right = 20;
  const top = 24;
  const bottom = 54;
  const xs = [6, 12, 24];
  const px = (x: number) => left + ((x - xs[0]) / (xs[xs.length - 1] - xs[0])) * (W - left - right);
  const py = (y: number) => H - bottom - (y / 0.35) * (H - top - bottom);
  const line = points.map((p, i) => `${i ? "L" : "M"} ${px(p.x).toFixed(1)} ${py(p.wer).toFixed(1)}`).join(" ");
  const bars = points
    .map((p) => `<line x1="${px(p.x).toFixed(1)}" y1="${py(p.lo).toFixed(1)}" x2="${px(p.x).toFixed(1)}" y2="${py(p.hi).toFixed(1)}" stroke="#234" stroke-width="1.5"/><line x1="${(px(p.x) - 4).toFixed(1)}" y1="${py(p.hi).toFixed(1)}" x2="${(px(p.x) + 4).toFixed(1)}" y2="${py(p.hi).toFixed(1)}" stroke="#234"/><line x1="${(px(p.x) - 4).toFixed(1)}" y1="${py(p.lo).toFixed(1)}" x2="${(px(p.x) + 4).toFixed(1)}" y2="${py(p.lo).toFixed(1)}" stroke="#234"/>`)
    .join("");
  const dots = points.map((p) => `<circle cx="${px(p.x).toFixed(1)}" cy="${py(p.wer).toFixed(1)}" r="4" fill="#234"/>`).join("");
  const yLabels = [0, 0.1, 0.2, 0.3]
    .map((y) => `<line x1="${left}" y1="${py(y).toFixed(1)}" x2="${W - right}" y2="${py(y).toFixed(1)}" stroke="#dde"/><text x="${left - 8}" y="${(py(y) + 4).toFixed(1)}" text-anchor="end" font-size="11">${Math.round(100 * y)}%</text>`)
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img">
<rect width="100%" height="100%" fill="#fff"/>
<text x="${left}" y="16" font-size="13" font-weight="bold">WER by Opus bitrate, bandpass→Opus, cumulative errors/words</text>
${yLabels}<line x1="${left}" y1="${top}" x2="${left}" y2="${H - bottom}" stroke="#234"/><line x1="${left}" y1="${H - bottom}" x2="${W - right}" y2="${H - bottom}" stroke="#234"/>
${bars}<path d="${line}" fill="none" stroke="#234" stroke-width="2"/>${dots}
${xs.map((x) => `<text x="${px(x).toFixed(1)}" y="${H - bottom + 20}" text-anchor="middle" font-size="12">${x} kbps</text>`).join("")}
</svg>`;
}

if (process.argv[1]?.endsWith("radio-figures.ts")) {
  const points = figurePoints();
  mkdirSync(join(root, "evals/figures"), { recursive: true });
  writeFileSync(join(root, "evals/figures/radio-wer-snr.svg"), svgSnr(points.analog, points.digital), "utf8");
  writeFileSync(join(root, "evals/figures/radio-wer-bitrate.svg"), svgBitrate(points.bitrate), "utf8");
  console.log("wrote 2 SVGs");
}
