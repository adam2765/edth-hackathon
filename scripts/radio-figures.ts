/**
 * Draw the two small SVGs used by evals/radio-synthesis.md.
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

type Point = { x: number; wer: number; lo: number; hi: number };
function quantile(xs: number[], q: number): number {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.round(q * (s.length - 1))))];
}
function bootstrap(perClip: Map<string, number>, seed: number): { wer: number; lo: number; hi: number } {
  const values = [...perClip.values()];
  const wer = values.reduce((s, x) => s + x, 0) / Math.max(1, values.length);
  let a = seed >>> 0;
  const rng = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const samples: number[] = [];
  for (let k = 0; k < 2000; k++) {
    let s = 0;
    for (let i = 0; i < values.length; i++) s += values[Math.floor(rng() * values.length)];
    samples.push(s / values.length);
  }
  return { wer, lo: quantile(samples, 0.025), hi: quantile(samples, 0.975) };
}
function one(file: string, condition?: string, seed = 1): Point {
  const rows = load(file).filter((r) => !condition || r.condition === condition);
  const by = new Map<string, number>();
  for (const r of rows) {
    const w = wordErrorRate(r.reference, r.hypothesis);
    by.set(clipKey(r), w.words ? w.errors / w.words : 0);
  }
  return { x: 0, ...bootstrap(by, seed) };
}
function many(files: string[], condition: string, seed = 1): Point {
  const perClip = new Map<string, number[]>();
  for (const file of files) {
    for (const r of load(file).filter((x) => x.condition === condition)) {
      const w = wordErrorRate(r.reference, r.hypothesis);
      const list = perClip.get(clipKey(r)) ?? [];
      list.push(w.words ? w.errors / w.words : 0);
      perClip.set(clipKey(r), list);
    }
  }
  const means = new Map([...perClip].map(([k, v]) => [k, v.reduce((s, x) => s + x, 0) / v.length]));
  return { x: 0, ...bootstrap(means, seed) };
}

const analog = [
  { ...one(files.analog0[2], "noise_0db", 11), x: 0 },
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

function svg(points: { x: number; wer: number; lo: number; hi: number }[], kind: "snr" | "bitrate"): string {
  const W = 620;
  const H = 360;
  const left = 62;
  const right = 20;
  const top = 24;
  const bottom = 54;
  const maxY = kind === "snr" ? 1 : 0.35;
  const xs = kind === "snr" ? [0, 5, 10, 20] : [6, 12, 24];
  const px = (x: number) => left + ((x - xs[0]) / (xs[xs.length - 1] - xs[0])) * (W - left - right);
  const py = (y: number) => H - bottom - (y / maxY) * (H - top - bottom);
  const line = points.map((p, i) => `${i ? "L" : "M"} ${px(p.x).toFixed(1)} ${py(p.wer).toFixed(1)}`).join(" ");
  const bars = points
    .map((p) => `<line x1="${px(p.x).toFixed(1)}" y1="${py(p.lo).toFixed(1)}" x2="${px(p.x).toFixed(1)}" y2="${py(p.hi).toFixed(1)}" stroke="#234" stroke-width="1.5"/><line x1="${(px(p.x) - 4).toFixed(1)}" y1="${py(p.hi).toFixed(1)}" x2="${(px(p.x) + 4).toFixed(1)}" y2="${py(p.hi).toFixed(1)}" stroke="#234"/><line x1="${(px(p.x) - 4).toFixed(1)}" y1="${py(p.lo).toFixed(1)}" x2="${(px(p.x) + 4).toFixed(1)}" y2="${py(p.lo).toFixed(1)}" stroke="#234"/>`)
    .join("");
  const dots = points.map((p) => `<circle cx="${px(p.x).toFixed(1)}" cy="${py(p.wer).toFixed(1)}" r="4" fill="#234"/>`).join("");
  const xLabels = xs.map((x) => `<text x="${px(x).toFixed(1)}" y="${H - bottom + 20}" text-anchor="middle" font-size="12">${x}${kind === "snr" ? " dB" : " kbps"}</text>`).join("");
  const yTicks = kind === "snr" ? [0, 0.25, 0.5, 0.75, 1] : [0, 0.1, 0.2, 0.3];
  const yLabels = yTicks
    .map((y) => `<line x1="${left}" y1="${py(y).toFixed(1)}" x2="${W - right}" y2="${py(y).toFixed(1)}" stroke="#dde"/><text x="${left - 8}" y="${(py(y) + 4).toFixed(1)}" text-anchor="end" font-size="11">${Math.round(100 * y)}%</text>`)
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img">
<rect width="100%" height="100%" fill="#fff"/>
<text x="${left}" y="16" font-size="13" font-weight="bold">${kind === "snr" ? "WER by SNR, same 28 clips" : "WER by Opus bitrate, bandpass→Opus, no noise"}</text>
${yLabels}<line x1="${left}" y1="${top}" x2="${left}" y2="${H - bottom}" stroke="#234"/><line x1="${left}" y1="${H - bottom}" x2="${W - right}" y2="${H - bottom}" stroke="#234"/>
${bars}<path d="${line}" fill="none" stroke="#234" stroke-width="2"/>${dots}${xLabels}
</svg>`;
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
<text x="${left}" y="16" font-size="13" font-weight="bold">WER by SNR, same 28 clips, bootstrap by clip</text>
${yLabels}<line x1="${left}" y1="${top}" x2="${left}" y2="${H - bottom}" stroke="#234"/><line x1="${left}" y1="${H - bottom}" x2="${W - right}" y2="${H - bottom}" stroke="#234"/>
${series(a, "#234")}${series(d, "#b33")}
${xs.map((x) => `<text x="${px(x).toFixed(1)}" y="${H - bottom + 20}" text-anchor="middle" font-size="12">${x} dB</text>`).join("")}
<text x="${W - right - 150}" y="${top + 10}" font-size="12" fill="#234">analog</text><text x="${W - right - 70}" y="${top + 10}" font-size="12" fill="#b33">digital</text>
</svg>`;
}

mkdirSync(join(root, "evals/figures"), { recursive: true });
writeFileSync(join(root, "evals/figures/radio-wer-snr.svg"), svgSnr(analog, digital), "utf8");
const bitrate = ["bp_opus_6k", "bp_opus_12k", "bp_opus_24k"].map((condition, i) => ({
  ...one(files.bitrate, condition, 31 + i),
  x: [6, 12, 24][i],
}));
writeFileSync(join(root, "evals/figures/radio-wer-bitrate.svg"), svg(bitrate, "bitrate"), "utf8");
console.log("wrote 2 SVGs");
