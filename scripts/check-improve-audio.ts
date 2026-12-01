/**
 * Step 1a audio check: duration, active RMS, silence fraction, sample rate, by engine/voice.
 * No STT, no LLM. The report is JSON so the thresholds can be audited.
 *
 *   npx tsx scripts/check-improve-audio.ts
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseWav } from "../lib/audio/levels";
import { activeRms } from "../lib/evals/degradation";

interface SplitCase {
  id: string;
  split: string;
  kind: string;
  engine: string | null;
  voice: string | null;
  lang: string;
  area: string;
  text: string;
  audio: string | null;
}
const root = process.cwd();
const split = JSON.parse(readFileSync(join(root, "evals/improve-split.json"), "utf8")) as { cases: SplitCase[] };
const rows = split.cases
  .filter((c) => c.audio)
  .map((c) => {
    const pcm = parseWav(readFileSync(join(root, c.audio!)));
    const duration = pcm.samples.length / pcm.sampleRate;
    const active = activeRms(pcm.samples, pcm.sampleRate);
    const frame = Math.max(1, Math.round(pcm.sampleRate * 0.02));
    const levels: number[] = [];
    for (let i = 0; i + frame <= pcm.samples.length; i += frame) {
      let sum = 0;
      for (let k = 0; k < frame; k++) sum += pcm.samples[i + k] * pcm.samples[i + k];
      levels.push(Math.sqrt(sum / frame));
    }
    const silence = levels.length ? levels.filter((x) => x < 10 ** (-40 / 20)).length / levels.length : 1;
    const clipped = pcm.samples.filter((x) => Math.abs(x) >= 0.999).length / Math.max(1, pcm.samples.length);
    const words = String(c.text).trim().split(/\s+/).length;
    return {
      id: c.id,
      split: c.split,
      kind: c.kind,
      engine: c.engine,
      voice: c.voice,
      lang: c.lang,
      area: c.area,
      text: c.text,
      sample_rate: pcm.sampleRate,
      duration_s: Number(duration.toFixed(3)),
      active_rms_dbfs: Number((20 * Math.log10(Math.max(1e-9, active))).toFixed(1)),
      silence_fraction: Number(silence.toFixed(3)),
      clipped_fraction: Number(clipped.toFixed(5)),
      words,
      duration_per_word_s: Number((duration / Math.max(1, words)).toFixed(3)),
    };
  });

const expectedRate = (r: { engine: string | null }) => r.engine === "piper" ? 22050 : 16000;
const flags: string[] = [];
for (const r of rows) {
  if (!Number.isFinite(r.duration_s) || r.duration_s < 0.2) flags.push(`${r.id}: empty or under 0.2 s`);
  if (r.active_rms_dbfs < -50) flags.push(`${r.id}: active RMS ${r.active_rms_dbfs} dBFS`);
  if (r.active_rms_dbfs > -3) flags.push(`${r.id}: active RMS ${r.active_rms_dbfs} dBFS`);
  if (r.clipped_fraction > 0.01) flags.push(`${r.id}: clipped ${(100 * r.clipped_fraction).toFixed(1)}%`);
  if (r.sample_rate !== expectedRate(r)) flags.push(`${r.id}: sample rate ${r.sample_rate}, expected ${expectedRate(r)}`);
  if (r.duration_per_word_s < 0.12) flags.push(`${r.id}: ${r.duration_per_word_s} s/word (possible truncation)`);
  if (r.silence_fraction > 0.8) flags.push(`${r.id}: ${(100 * r.silence_fraction).toFixed(0)}% silence`);
}

const group = (key: string) => {
  const map = new Map<string, typeof rows>();
  for (const r of rows) {
    const k = String((r as unknown as Record<string, unknown>)[key] ?? "none");
    map.set(k, [...(map.get(k) ?? []), r]);
  }
  return [...map.entries()].map(([k, list]) => ({
    key: k,
    n: list.length,
    duration_min: Math.min(...list.map((r) => r.duration_s)),
    duration_median: list.map((r) => r.duration_s).sort((a, b) => a - b)[Math.floor(list.length / 2)],
    duration_max: Math.max(...list.map((r) => r.duration_s)),
    active_rms_min: Math.min(...list.map((r) => r.active_rms_dbfs)),
    active_rms_median: list.map((r) => r.active_rms_dbfs).sort((a, b) => a - b)[Math.floor(list.length / 2)],
    active_rms_max: Math.max(...list.map((r) => r.active_rms_dbfs)),
    silence_median: list.map((r) => r.silence_fraction).sort((a, b) => a - b)[Math.floor(list.length / 2)],
  }));
};

const out = {
  checked: rows.length,
  flags,
  by_engine: group("engine"),
  by_voice: group("voice"),
  clips: rows,
};
writeFileSync(join(root, "evals/improve-audio-qc.json"), JSON.stringify(out, null, 1) + "\n", "utf8");
console.log(JSON.stringify({ checked: out.checked, flags: out.flags.length, by_engine: out.by_engine, by_voice: out.by_voice }, null, 1));
