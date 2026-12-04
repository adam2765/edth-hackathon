/**
 * Audio degradations for the radio benchmark: telephone band, low-bitrate codec, additive noise,
 * clipping and dropouts. Pure helpers, in metres of samples; the CLI is scripts/degrade-audio.ts.
 *
 * The noise sets are not in the repo. Their names, sources and licences are here; the downloader
 * writes them under the git-ignored .data/noise/. Nothing here calls ffmpeg.
 */
import type { Pcm } from "../audio/levels";

export const SAMPLE_RATE = 16000;
export const DEFAULT_SEED = 20261128;

export const DEGRADATIONS = [
  "resample_8k",
  "bandpass_300_3400",
  "opus_6k",
  "noise_20db",
  "noise_10db",
  "noise_5db",
  "noise_0db",
  "clip",
  "dropout",
] as const;
export type Degradation = (typeof DEGRADATIONS)[number];
export type DegradationProfile = "analog" | "digital";

/** Analog has no codec; digital is the same chain plus Opus at 6 kbps. */
export const PROFILE_CONDITIONS: Record<DegradationProfile, Degradation[]> = {
  analog: ["bandpass_300_3400", "noise_20db", "noise_10db", "noise_5db", "noise_0db", "clip", "dropout"],
  digital: ["bandpass_300_3400", "noise_20db", "noise_10db", "noise_5db", "noise_0db", "clip", "dropout", "opus_6k"],
};

export function profileConditions(profile: DegradationProfile, requested: string[] = []): Degradation[] {
  const base = PROFILE_CONDITIONS[profile];
  if (!requested.length) return [...base];
  const wanted = new Set(requested);
  const out = base.filter((c) => wanted.has(c));
  // The 8 kHz resample is a diagnostic available to either profile when asked by name.
  if (wanted.has("resample_8k")) out.unshift("resample_8k");
  return out;
}

export function isDegradation(value: string): value is Degradation {
  return (DEGRADATIONS as readonly string[]).includes(value);
}

/** The noise the benchmark may use. The licences are quoted from each source. */
export interface NoiseSet {
  id: "esc50" | "musan" | "musan-hf" | "demand";
  name: string;
  what: string;
  source: string;
  licence: string;
  /** Whether the downloader takes it by default. */
  byDefault: boolean;
}

export const NOISE_SETS: NoiseSet[] = [
  {
    id: "esc50",
    name: "ESC-50",
    what: "2,000 five-second environmental recordings, 50 classes",
    source: "https://github.com/karoldvl/ESC-50",
    licence: "CC BY-NC 3.0 (non-commercial)",
    byDefault: true,
  },
  {
    id: "demand",
    name: "DEMAND",
    what: "16 kHz environmental scenes (street, park, office, metro and others)",
    source: "https://zenodo.org/records/1227121",
    licence: "CC BY-SA 3.0 per the dataset description; the Zenodo record metadata says CC BY 4.0",
    byDefault: true,
  },
  {
    id: "musan",
    name: "MUSAN noise",
    what: "The full MUSAN noise archive (free sound, technical and ambient recordings)",
    source: "https://www.openslr.org/17/",
    licence: "CC BY 4.0",
    byDefault: false,
  },
  {
    id: "musan-hf",
    name: "MUSAN noise (HF subset)",
    what: "The 774-file MUSAN noise subset used by the radio reports (free-sound and sound-bible), 584,547,646 bytes",
    source: "https://huggingface.co/datasets/FluidInference/musan",
    licence: "CC BY 4.0",
    byDefault: false,
  },
];

/** A 32-bit hash, so the same seed and clip always pick the same noise and the same cut points. */
export function seedFrom(...parts: (string | number)[]): number {
  let h = 2166136261;
  const text = parts.join("\u0000");
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** The seed for one clip's noise or dropout: profile, condition and clip all take part. */
export function degradationSeed(seed: number, condition: string, scenario: string, step: string, kind: "noise" | "dropout"): number {
  return seedFrom("radio-degradation", seed, condition, scenario, step, kind);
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

export function rms(samples: Float32Array): number {
  if (!samples.length) return 0;
  let sum = 0;
  for (const x of samples) sum += x * x;
  return Math.sqrt(sum / samples.length);
}

/**
 * The speech level: the RMS of the 20 ms frames within 25 dB of the loudest one. A clip with
 * silence around the words does not get a lower signal level than the words themselves.
 */
export function activeRms(samples: Float32Array, rate: number): number {
  const frame = Math.max(1, Math.round(rate * 0.02));
  const levels: number[] = [];
  for (let i = 0; i + frame <= samples.length; i += frame) {
    let sum = 0;
    for (let k = 0; k < frame; k++) sum += samples[i + k] * samples[i + k];
    levels.push(Math.sqrt(sum / frame));
  }
  if (!levels.length) return rms(samples);
  const peak = Math.max(...levels);
  if (!(peak > 0)) return 0;
  const floor = peak * 10 ** (-25 / 20);
  let sum = 0;
  let count = 0;
  for (const level of levels) {
    if (level >= floor) {
      sum += level * level;
      count++;
    }
  }
  return Math.sqrt(sum / Math.max(1, count));
}

/** Mix noise at a signal-to-noise ratio, measured on the speech's active RMS. */
export function addNoiseAtSnr(speech: Pcm, noise: Pcm, snrDb: number, rng: () => number): Pcm {
  if (speech.sampleRate !== noise.sampleRate) throw new Error("speech and noise sample rates differ");
  const n = speech.samples.length;
  if (!n || !noise.samples.length) throw new Error("empty speech or noise");
  const offset = noise.samples.length > n ? Math.floor(rng() * (noise.samples.length - n)) : 0;
  const bed = new Float32Array(n);
  for (let i = 0; i < n; i++) bed[i] = noise.samples[(offset + i) % noise.samples.length];
  const speechLevel = activeRms(speech.samples, speech.sampleRate);
  const noiseLevel = rms(bed);
  if (!(speechLevel > 0)) throw new Error("speech is silent");
  if (!(noiseLevel > 0)) throw new Error("noise is silent");
  const gain = speechLevel / 10 ** (snrDb / 20) / noiseLevel;
  const out = new Float32Array(n);
  let peak = 0;
  for (let i = 0; i < n; i++) {
    out[i] = speech.samples[i] + bed[i] * gain;
    peak = Math.max(peak, Math.abs(out[i]));
  }
  if (peak > 0.99) {
    const scale = 0.99 / peak;
    for (let i = 0; i < n; i++) out[i] *= scale;
  }
  return { sampleRate: speech.sampleRate, samples: out };
}

/** Amplify then hard-clip, the overload of a radio set driven too hard. */
export function applyClip(pcm: Pcm, gainDb = 12): Pcm {
  const gain = 10 ** (gainDb / 20);
  const out = new Float32Array(pcm.samples.length);
  for (let i = 0; i < pcm.samples.length; i++) {
    const x = pcm.samples[i] * gain;
    out[i] = Math.max(-1, Math.min(1, x));
  }
  return { sampleRate: pcm.sampleRate, samples: out };
}

/**
 * Mix noise that has already gone through the channel: filter the speech and the noise with the
 * same 300-3400 Hz filter, scale the filtered noise on the filtered speech's active RMS, then add.
 * The target is therefore the SNR after the filter, not before it.
 */
export const NOISE_MIX_GAIN = 0.3;
export function addFilteredNoiseAtSnr(speech: Pcm, noise: Pcm, snrDb: number, rng: () => number, label = "noise"): Pcm {
  const speechF = bandpassPcm(speech);
  const noiseF = bandpassPcm(noise);
  if (speechF.sampleRate !== noiseF.sampleRate) throw new Error("speech and noise sample rates differ");
  const n = speechF.samples.length;
  if (!n || !noiseF.samples.length) throw new Error("empty speech or noise");
  const maxOffset = Math.max(0, noiseF.samples.length - n);
  const initial = maxOffset > 0 ? Math.floor(rng() * maxOffset) : 0;
  const windowAt = (offset: number): Float32Array => {
    const bed = new Float32Array(n);
    for (let i = 0; i < n; i++) bed[i] = noiseF.samples[(offset + i) % noiseF.samples.length];
    return bed;
  };
  let bed = windowAt(initial);
  let noiseLevel = rms(bed);
  // The same seed can land on a silent stretch of a real recording. Try a fixed set of other
  // windows; if one has sound, use the first one. A non-silent initial window is never changed.
  if (!(noiseLevel > 0) && maxOffset > 0) {
    const samples = 64;
    for (let k = 1; k <= samples; k++) {
      const candidate = windowAt(Math.floor((maxOffset * k) / samples));
      const level = rms(candidate);
      if (level > 0) {
        bed = candidate;
        noiseLevel = level;
        break;
      }
    }
  }
  const speechLevel = activeRms(speechF.samples, speechF.sampleRate);
  if (!(speechLevel > 0)) throw new Error("speech is silent after the filter");
  if (!(noiseLevel > 0)) throw new Error(`noise is silent in every sampled window (${n} samples from ${noiseF.samples.length}, ${label})`);
  const gain = speechLevel / 10 ** (snrDb / 20) / noiseLevel;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = NOISE_MIX_GAIN * (speechF.samples[i] + bed[i] * gain);
  return { sampleRate: speechF.sampleRate, samples: out };
}

export interface DropoutOptions {
  count?: number;
  minMs?: number;
  maxMs?: number;
}

export interface Cut {
  start: number;
  end: number;
}

/** The sample ranges a dropout removes; each is between minMs and maxMs long. */
export function dropoutCuts(sampleCount: number, rate: number, rng: () => number, o: DropoutOptions = {}): Cut[] {
  const count = Math.max(0, o.count ?? 2);
  const min = Math.max(1, Math.round((o.minMs ?? 50) * rate / 1000));
  const max = Math.max(min, Math.round((o.maxMs ?? 200) * rate / 1000));
  const cuts: Cut[] = [];
  for (let i = 0; i < count; i++) {
    const length = Math.max(1, Math.min(sampleCount, Math.round(min + rng() * (max - min))));
    const start = sampleCount > length ? Math.floor(rng() * (sampleCount - length)) : 0;
    cuts.push({ start, end: Math.min(sampleCount, start + length) });
  }
  return cuts;
}

/** Silence the ranges a dropout removes. */
export function applyDropouts(pcm: Pcm, rng: () => number, o: DropoutOptions = {}): Pcm {
  const out = { sampleRate: pcm.sampleRate, samples: new Float32Array(pcm.samples) };
  for (const cut of dropoutCuts(pcm.samples.length, pcm.sampleRate, rng, o)) {
    out.samples.fill(0, cut.start, cut.end);
  }
  return out;
}

/** A deterministic choice from a sorted list of noise files. */
export function pickNoiseFile(files: string[], seed: number, clipId: string): string {
  if (!files.length) throw new Error("no noise files");
  const sorted = [...files].sort();
  return sorted[seedFrom(seed, clipId) % sorted.length];
}

/**
 * Whether a file under the noise folder is usable noise. MUSAN keeps music and speech beside its
 * noise; only its noise folder is used.
 */
export function isNoiseFile(path: string): boolean {
  const p = ("/" + path.replace(/\\/g, "/")).replace(/\/+/g, "/").toLowerCase();
  if (!/\.(wav|flac|mp3|ogg)$/.test(p)) return false;
  if (p.includes("/musan/") && !p.includes("/musan/noise/")) return false;
  return true;
}

/** A 16-bit mono WAV, so the harness reads the same format for every condition. */
/** One second-order Butterworth section, direct form I. */
function biquad(samples: Float32Array, b0: number, b1: number, b2: number, a1: number, a2: number): Float32Array {
  const out = new Float32Array(samples.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < samples.length; i++) {
    const x = samples[i];
    const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    out[i] = y;
    x2 = x1; x1 = x; y2 = y1; y1 = y;
  }
  return out;
}

function highpass(samples: Float32Array, rate: number, cutoff: number): Float32Array {
  const w0 = (2 * Math.PI * cutoff) / rate;
  const cos = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * Math.SQRT1_2);
  const a0 = 1 + alpha;
  return biquad(samples, (1 + cos) / 2 / a0, -(1 + cos) / a0, (1 + cos) / 2 / a0, (-2 * cos) / a0, (1 - alpha) / a0);
}

function lowpass(samples: Float32Array, rate: number, cutoff: number): Float32Array {
  const w0 = (2 * Math.PI * cutoff) / rate;
  const cos = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * Math.SQRT1_2);
  const a0 = 1 + alpha;
  return biquad(samples, (1 - cos) / 2 / a0, (1 - cos) / a0, (1 - cos) / 2 / a0, (-2 * cos) / a0, (1 - alpha) / a0);
}

/**
 * 300-3400 Hz telephone band, 7 cascaded second-order Butterworth sections each side (14th
 * order). A fourth-order Butterworth is only -6.7 dB at 5 kHz with a 3.4 kHz corner; the
 * benchmark's test asks for at least -20 dB, so the cascade is steeper.
 */
export const BANDPASS_STAGES = 7;
export function bandpassPcm(pcm: Pcm): Pcm {
  let samples: Float32Array = pcm.samples.slice();
  for (let i = 0; i < BANDPASS_STAGES; i++) samples = highpass(samples, pcm.sampleRate, 300);
  for (let i = 0; i < BANDPASS_STAGES; i++) samples = lowpass(samples, pcm.sampleRate, 3400);
  return { sampleRate: pcm.sampleRate, samples };
}

export function writeWav16(pcm: Pcm): Uint8Array {
  const n = pcm.samples.length;
  const data = new Uint8Array(44 + n * 2);
  const view = new DataView(data.buffer);
  const tag = (at: number, s: string) => {
    for (let i = 0; i < s.length; i++) data[at + i] = s.charCodeAt(i);
  };
  tag(0, "RIFF");
  view.setUint32(4, 36 + n * 2, true);
  tag(8, "WAVE");
  tag(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, pcm.sampleRate, true);
  view.setUint32(28, pcm.sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  tag(36, "data");
  view.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) {
    const x = Math.max(-1, Math.min(1, pcm.samples[i]));
    view.setInt16(44 + i * 2, Math.round(x * 32767), true);
  }
  return data;
}

/** ffmpeg arguments: resample to 8 kHz, mono, 16-bit. */
export function ffmpegResample8k(input: string, output: string): string[] {
  return ["-y", "-i", input, "-ac", "1", "-ar", "8000", "-c:a", "pcm_s16le", output];
}

/** ffmpeg arguments: a 300-3400 Hz telephone passband. */
export function ffmpegBandpass(input: string, output: string): string[] {
  return ["-y", "-i", input, "-af", "highpass=f=300:poles=2,lowpass=f=3400:poles=2", "-ac", "1", "-c:a", "pcm_s16le", output];
}

/** ffmpeg arguments: Opus at 6 kbps, then decoded back to WAV. */
export function ffmpegOpusEncode(input: string, output: string): string[] {
  return ["-y", "-i", input, "-ac", "1", "-ar", "8000", "-c:a", "libopus", "-b:a", "6k", "-vbr", "off", "-application", "voip", output];
}

export function ffmpegOpusDecode(input: string, output: string): string[] {
  return ["-y", "-i", input, "-ac", "1", "-ar", "8000", "-c:a", "pcm_s16le", output];
}

/** ffmpeg arguments: a 12-second mono bed from a noise file. */
export function ffmpegNoiseBed(input: string, output: string): string[] {
  return ["-y", "-i", input, "-t", "12", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", output];
}
