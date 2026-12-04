import { describe, expect, it } from "vitest";
import { parseWav } from "../lib/audio/levels";
import {
  activeRms,
  addFilteredNoiseAtSnr,
  NOISE_MIX_GAIN,
  addNoiseAtSnr,
  applyClip,
  applyDropouts,
  bandpassPcm,
  DEFAULT_SEED,
  degradationSeed,
  DEGRADATIONS,
  dropoutCuts,
  ffmpegBandpass,
  ffmpegOpusEncode,
  ffmpegResample8k,
  isNoiseFile,
  isDegradation,
  NOISE_SETS,
  pickNoiseFile,
  profileConditions,
  PROFILE_CONDITIONS,
  rms,
  rngFrom,
  seedFrom,
  writeWav16,
} from "../lib/evals/degradation";

const RATE = 16000;

function speech(seconds = 1): Float32Array {
  const out = new Float32Array(Math.round(RATE * seconds));
  for (let i = 0; i < out.length; i++) out[i] = 0.1 * Math.sin((2 * Math.PI * 440 * i) / RATE);
  return out;
}

function noise(seconds = 1): Float32Array {
  const rng = rngFrom(7);
  const out = new Float32Array(Math.round(RATE * seconds));
  for (let i = 0; i < out.length; i++) out[i] = (rng() - 0.5) * 0.2;
  return out;
}

describe("WAV output", () => {
  it("writes 16-bit mono that parseWav reads back", () => {
    const pcm = { sampleRate: RATE, samples: speech(0.1) };
    const back = parseWav(writeWav16(pcm));
    expect(back.sampleRate).toBe(RATE);
    expect(back.samples.length).toBe(pcm.samples.length);
    for (let i = 0; i < 10; i++) expect(back.samples[i]).toBeCloseTo(pcm.samples[i], 3);
  });
});

describe("channel filter", () => {
  it("attenuates 100 Hz and 5 kHz by at least 20 dB and keeps 1 kHz", () => {
    const gain = (f: number) => {
      const pcm = { sampleRate: RATE, samples: new Float32Array(RATE).map((_, i) => 0.5 * Math.sin((2 * Math.PI * f * i) / RATE)) };
      const out = bandpassPcm(pcm);
      return 20 * Math.log10(rms(out.samples) / rms(pcm.samples));
    };
    expect(gain(100)).toBeLessThanOrEqual(-20);
    expect(gain(5000)).toBeLessThanOrEqual(-20);
    expect(Math.abs(gain(1000))).toBeLessThanOrEqual(1);
  });
});

describe("filtered-noise SNR", () => {
  it("hits the target after the channel filter", () => {
    const speechPcm = { sampleRate: RATE, samples: speech(0.5) };
    const noisePcm = { sampleRate: RATE, samples: noise(1) };
    const mixed = addFilteredNoiseAtSnr(speechPcm, noisePcm, 10, rngFrom(9));
    const filtered = bandpassPcm(speechPcm);
    const reference = new Float32Array(filtered.samples.length);
    for (let i = 0; i < reference.length; i++) reference[i] = filtered.samples[i] * NOISE_MIX_GAIN;
    const residual = new Float32Array(mixed.samples.length);
    for (let i = 0; i < residual.length; i++) residual[i] = mixed.samples[i] - reference[i];
    const snr = 20 * Math.log10(activeRms(reference, RATE) / rms(residual));
    expect(snr).toBeCloseTo(10, 1);
  });
});

describe("signal-to-noise mix", () => {
  it("puts the noise at the requested level on the speech's active RMS", () => {
    const s = { sampleRate: RATE, samples: speech() };
    const n = { sampleRate: RATE, samples: noise() };
    const mixed = addNoiseAtSnr(s, n, 10, rngFrom(3));
    const residual = new Float32Array(mixed.samples.length);
    for (let i = 0; i < residual.length; i++) residual[i] = mixed.samples[i] - s.samples[i];
    const expected = activeRms(s.samples, RATE) / 10 ** (10 / 20);
    expect(rms(residual) / expected).toBeCloseTo(1, 2);
  });

  it("is deterministic for the same seed", () => {
    const s = { sampleRate: RATE, samples: speech(0.2) };
    const n = { sampleRate: RATE, samples: noise(0.5) };
    const a = addNoiseAtSnr(s, n, 5, rngFrom(42));
    const b = addNoiseAtSnr(s, n, 5, rngFrom(42));
    expect(Array.from(a.samples)).toEqual(Array.from(b.samples));
    const c = addNoiseAtSnr(s, n, 5, rngFrom(43));
    expect(Array.from(a.samples)).not.toEqual(Array.from(c.samples));
  });
});

describe("deterministic regeneration", () => {
  it("gives the same noise to both profiles and a different one to another condition", () => {
    const speechPcm = { sampleRate: RATE, samples: speech(0.4) };
    const noisePcm = { sampleRate: RATE, samples: noise(0.8) };
    const seed = degradationSeed(DEFAULT_SEED, "noise_5db", "vincennes-demo", "v1", "noise");
    const analog = addFilteredNoiseAtSnr(speechPcm, noisePcm, 5, rngFrom(seed));
    const digital = addFilteredNoiseAtSnr(speechPcm, noisePcm, 5, rngFrom(seed));
    expect(Array.from(analog.samples)).toEqual(Array.from(digital.samples));
    const other = degradationSeed(DEFAULT_SEED, "noise_0db", "vincennes-demo", "v1", "noise");
    const changed = addFilteredNoiseAtSnr(speechPcm, noisePcm, 5, rngFrom(other));
    expect(Array.from(analog.samples)).not.toEqual(Array.from(changed.samples));
  });

  it("gives the same dropout samples for the same seed", () => {
    const pcm = { sampleRate: RATE, samples: speech(0.5) };
    const seed = degradationSeed(DEFAULT_SEED, "dropout", "vincennes-demo", "v1", "dropout");
    const a = applyDropouts(pcm, rngFrom(seed));
    const b = applyDropouts(pcm, rngFrom(seed));
    expect(Array.from(a.samples)).toEqual(Array.from(b.samples));
  });
});

describe("clipping and dropouts", () => {
  it("clips a hot signal and leaves a quiet one alone", () => {
    const pcm = { sampleRate: RATE, samples: new Float32Array([0.5, -0.5, 0.01, -0.01]) };
    const out = applyClip(pcm, 12);
    expect(out.samples[0]).toBe(1);
    expect(out.samples[1]).toBe(-1);
    expect(out.samples[2]).toBeCloseTo(0.01 * 10 ** (12 / 20), 6);
  });

  it("cuts 50 to 200 ms ranges and silences exactly them", () => {
    const pcm = { sampleRate: RATE, samples: new Float32Array(RATE).fill(1) };
    const cuts = dropoutCuts(pcm.samples.length, RATE, rngFrom(5), { count: 2 });
    expect(cuts).toHaveLength(2);
    for (const cut of cuts) {
      const ms = ((cut.end - cut.start) / RATE) * 1000;
      expect(ms).toBeGreaterThanOrEqual(49);
      expect(ms).toBeLessThanOrEqual(201);
    }
    const out = applyDropouts(pcm, rngFrom(5), { count: 2 });
    for (const cut of cuts) {
      expect(out.samples[cut.start]).toBe(0);
      expect(out.samples[cut.end - 1]).toBe(0);
    }
    expect(out.samples[0]).toBe(1);
  });
});

describe("noise catalogue and choice", () => {
  it("names a source and a licence for each set", () => {
    expect(NOISE_SETS).toHaveLength(4);
    const hf = NOISE_SETS.find((set) => set.id === "musan-hf");
    expect(hf?.source).toBe("https://huggingface.co/datasets/FluidInference/musan");
    expect(hf?.what).toContain("774");
    for (const set of NOISE_SETS) {
      expect(set.source).toMatch(/^https:\/\//);
      expect(set.licence.length).toBeGreaterThan(3);
    }
  });

  it("picks the same file for the same seed and clip", () => {
    const files = ["b.wav", "a.wav", "c.wav"];
    expect(pickNoiseFile(files, DEFAULT_SEED, "vincennes-demo/v1")).toBe(pickNoiseFile(files, DEFAULT_SEED, "vincennes-demo/v1"));
    expect(files).toContain(pickNoiseFile(files, DEFAULT_SEED, "kyiv-demo/k1"));
  });

  it("does not treat MUSAN music or speech as noise", () => {
    expect(isNoiseFile("musan/noise/free-sound/a.wav")).toBe(true);
    expect(isNoiseFile("musan/music/a.wav")).toBe(false);
    expect(isNoiseFile("esc50/audio/a.wav")).toBe(true);
    expect(isNoiseFile("notes.txt")).toBe(false);
  });
});

describe("profiles", () => {
  it("keeps the codec out of analog and in digital", () => {
    expect(PROFILE_CONDITIONS.analog).not.toContain("opus_6k");
    expect(PROFILE_CONDITIONS.digital).toContain("opus_6k");
    expect(PROFILE_CONDITIONS.analog).toContain("bandpass_300_3400");
    expect(PROFILE_CONDITIONS.analog).toContain("noise_0db");
    expect(PROFILE_CONDITIONS.digital).toEqual(expect.arrayContaining(PROFILE_CONDITIONS.analog));
  });

  it("filters a requested condition within a profile", () => {
    expect(profileConditions("analog", ["opus_6k"])).toEqual([]);
    expect(profileConditions("digital", ["opus_6k"])).toEqual(["opus_6k"]);
    expect(profileConditions("analog", ["noise_10db", "clip"])).toEqual(["noise_10db", "clip"]);
  });
});

describe("conditions", () => {
  it("lists every condition once", () => {
    expect(new Set(DEGRADATIONS).size).toBe(DEGRADATIONS.length);
    expect(isDegradation("opus_6k")).toBe(true);
    expect(isDegradation("nope")).toBe(false);
  });

  it("builds the ffmpeg arguments the benchmark promises", () => {
    expect(ffmpegResample8k("a.wav", "b.wav")).toContain("8000");
    expect(ffmpegBandpass("a.wav", "b.wav").join(" ")).toContain("highpass=f=300");
    expect(ffmpegBandpass("a.wav", "b.wav").join(" ")).toContain("lowpass=f=3400");
    expect(ffmpegOpusEncode("a.wav", "b.opus")).toContain("6k");
    expect(ffmpegOpusEncode("a.wav", "b.opus")).toContain("libopus");
  });

  it("hashes seeds reproducibly", () => {
    expect(seedFrom("a", 1)).toBe(seedFrom("a", 1));
    expect(seedFrom("a", 1)).not.toBe(seedFrom("a", 2));
  });
});

describe("silent noise windows", () => {
  it("moves to a deterministic non-silent window", () => {
    const speechPcm = { sampleRate: RATE, samples: speech(0.5) };
    const samples = new Float32Array(RATE * 3);
    samples.set(noise(1.5), RATE);
    const noisePcm = { sampleRate: RATE, samples };
    const a = addFilteredNoiseAtSnr(speechPcm, noisePcm, 10, () => 0, "test");
    const b = addFilteredNoiseAtSnr(speechPcm, noisePcm, 10, () => 0, "test");
    expect(Array.from(a.samples)).toEqual(Array.from(b.samples));
    const filtered = bandpassPcm(speechPcm);
    const residual = new Float32Array(a.samples.length);
    for (let i = 0; i < residual.length; i++) residual[i] = a.samples[i] - filtered.samples[i] * NOISE_MIX_GAIN;
    expect(rms(residual)).toBeGreaterThan(0);
  });

  it("throws a clear error when every window is silent", () => {
    const speechPcm = { sampleRate: RATE, samples: speech(0.5) };
    const silent = { sampleRate: RATE, samples: new Float32Array(RATE) };
    expect(() => addFilteredNoiseAtSnr(speechPcm, silent, 10, () => 0, "test")).toThrow(/noise is silent in every sampled window/);
  });
});
