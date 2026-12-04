/**
 * Degrade the scenario clips into the conditions of the radio benchmark.
 *
 *   npx tsx scripts/degrade-audio.ts                     all conditions, all clips
 *   npx tsx scripts/degrade-audio.ts --dry-run           print the plan, no ffmpeg
 *   npx tsx scripts/degrade-audio.ts --conditions noise_10db,opus_6k
 *   npx tsx scripts/degrade-audio.ts --clips transmitter/scenarios/audio --out .data/radio/degraded
 *
 * ffmpeg does the resampling, the passband and Opus; Node does the SNR mix, clipping and dropouts.
 * Noise is read from .data/noise (npm run noise:download). Nothing written here is committed:
 * .data/ is ignored, and no degraded audio belongs in the repo.
 */
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { parseWav, type Pcm } from "../lib/audio/levels";
import {
  addFilteredNoiseAtSnr,
  applyClip,
  applyDropouts,
  bandpassPcm,
  degradationSeed,
  ffmpegNoiseBed,
  ffmpegOpusDecode,
  ffmpegOpusEncode,
  ffmpegResample8k,
  isDegradation,
  isNoiseFile,
  pickNoiseFile,
  profileConditions,
  rngFrom,
  seedFrom,
  writeWav16,
  type DegradationProfile,
} from "../lib/evals/degradation";

const root = join(__dirname, "..");
const args = process.argv.slice(2);
const opt = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const flag = (name: string) => args.includes(`--${name}`);

const clipsDir = resolve(root, opt("clips") ?? "transmitter/scenarios/audio");
const outDir = resolve(root, opt("out") ?? ".data/radio/degraded");
const noiseDir = resolve(root, opt("noise") ?? ".data/noise");
const workDir = resolve(root, opt("work") ?? ".data/radio/work");
const seed = Number(opt("seed") ?? 20261128) >>> 0;
const dry = flag("dry-run");
const force = flag("force");
const only = (opt("conditions") ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
for (const condition of only) if (!isDegradation(condition)) throw new Error(`unknown condition ${condition}`);
const profileArg = opt("profile") ?? "both";
if (!["analog", "digital", "both"].includes(profileArg)) throw new Error("profile must be analog, digital or both");
const profiles: DegradationProfile[] = profileArg === "both" ? ["analog", "digital"] : [profileArg as DegradationProfile];

interface Clip {
  scenario: string;
  step: string;
  file: string;
}

function clips(): Clip[] {
  if (!existsSync(clipsDir)) throw new Error(`no clips folder: ${clipsDir}`);
  const out: Clip[] = [];
  for (const entry of readdirSync(clipsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const dir = join(clipsDir, entry.name);
    for (const file of readdirSync(dir)) {
      if (!file.endsWith("-pcm.wav")) continue;
      out.push({ scenario: entry.name, step: file.replace(/-pcm\.wav$/, ""), file: join(dir, file) });
    }
  }
  return out.sort((a, b) => a.scenario.localeCompare(b.scenario) || a.step.localeCompare(b.step));
}

function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(path));
    else if (entry.isFile()) out.push(path);
  }
  return out;
}

function ffmpeg(args: string[]): void {
  const p = spawnSync("ffmpeg", args, { encoding: "utf8" });
  if (p.error) throw new Error(`ffmpeg could not start: ${p.error.message}`);
  if (p.status !== 0) throw new Error(`ffmpeg failed (${p.status}): ${p.stderr.split("\n").slice(-3).join(" ")}`);
}

function outPath(profile: DegradationProfile, group: string, condition: string, clip: Clip): string {
  return join(outDir, profile, group, condition, clip.scenario, `${clip.step}.wav`);
}

function writePcm(path: string, pcm: Pcm): void {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, writeWav16(pcm));
}

function main(): void {
  const list = clips();
  if (!list.length) throw new Error(`no <step>-pcm.wav in ${clipsDir}`);
  if (!dry) {
    const check = spawnSync("ffmpeg", ["-version"], { encoding: "utf8" });
    if (check.error || check.status !== 0) {
      throw new Error("ffmpeg is not installed or not on PATH; install it before running the degradations (the README of the benchmark has the commands)");
    }
  }
  const noiseFiles = walk(noiseDir).filter(isNoiseFile).sort();
  const needsNoise = profiles.some((p) => profileConditions(p, only).some((c) => c.startsWith("noise_")));
  if (needsNoise && !noiseFiles.length && !dry) {
    throw new Error(`no noise files under ${noiseDir}; run npm run noise:download or pass --noise <folder>`);
  }

  const bedCache = new Map<string, Pcm>();
  const bed = (file: string): Pcm => {
    const cached = bedCache.get(file);
    if (cached) return cached;
    const hash = seedFrom(relative(noiseDir, file)) >>> 0;
    const wav = join(workDir, "noise", `${hash}.wav`);
    if (!existsSync(wav) || force) {
      mkdirSync(join(wav, ".."), { recursive: true });
      ffmpeg(ffmpegNoiseBed(file, wav));
    }
    const pcm = parseWav(readFileSync(wav));
    bedCache.set(file, pcm);
    return pcm;
  };

  let written = 0;
  let skipped = 0;
  let totalConditions = 0;
  const manifest: { profile: string; condition: string; scenario: string; step: string; file: string; noise: string | null }[] = [];
  for (const profile of profiles) {
    const chosen = profileConditions(profile, only);
    totalConditions += chosen.length;
    for (const clip of list) {
      const clean = outPath(profile, "", "clean", clip);
      if (dry) {
        console.log(`clean  ${relative(root, clean)}`);
      } else if (!existsSync(clean) || force) {
        mkdirSync(join(clean, ".."), { recursive: true });
        copyFileSync(clip.file, clean);
        written++;
      }
      if (!dry) manifest.push({ profile, condition: "clean", scenario: clip.scenario, step: clip.step, file: relative(outDir, clean), noise: null });
      const speech = dry ? null : parseWav(readFileSync(clip.file));
      for (const condition of chosen) {
        const isolatedOpus = profile === "digital" && condition === "opus_6k";
        const group = profile === "digital" && !isolatedOpus ? "with_opus6k" : "";
        const target = outPath(profile, group, condition, clip);
        if (!dry && existsSync(target) && !force) continue;
        if (dry) {
          console.log(`${profile}/${group ? `${group}/` : ""}${condition}  ${relative(root, target)}`);
          continue;
        }
        mkdirSync(join(target, ".."), { recursive: true });
        if (condition === "resample_8k") {
          ffmpeg(ffmpegResample8k(clip.file, target));
          manifest.push({ profile, condition, scenario: clip.scenario, step: clip.step, file: relative(outDir, target), noise: null });
          written++;
          continue;
        }
        let processed = speech!;
        let noiseFile: string | null = null;
        if (condition.startsWith("noise_")) {
          const snr = Number(condition.replace("noise_", "").replace("db", ""));
          noiseFile = pickNoiseFile(noiseFiles, seed, `${condition}/${clip.scenario}/${clip.step}`);
          const rng = rngFrom(degradationSeed(seed, condition, clip.scenario, clip.step, "noise"));
          try {
            processed = addFilteredNoiseAtSnr(speech!, bed(noiseFile), snr, rng, `${condition}/${clip.scenario}/${clip.step} noise=${noiseFile}`);
          } catch (err) {
            console.error(`skip ${profile}/${condition}/${clip.scenario}/${clip.step}: ${err instanceof Error ? err.message : err}`);
            skipped++;
            continue;
          }
        } else if (condition === "clip") {
          processed = applyClip(speech!);
        } else if (condition === "dropout") {
          processed = applyDropouts(speech!, rngFrom(degradationSeed(seed, condition, clip.scenario, clip.step, "dropout")));
        }
        // Noise is already a filtered-speech + filtered-noise mix; the other effects take the filter here.
        if (!isolatedOpus && !condition.startsWith("noise_")) processed = bandpassPcm(processed);
        if (profile === "digital") {
          const temp = join(workDir, "opus", profile, condition, clip.scenario, `${clip.step}.wav`);
          const opus = join(workDir, "opus", profile, condition, clip.scenario, `${clip.step}.opus`);
          mkdirSync(join(temp, ".."), { recursive: true });
          writePcm(temp, processed);
          ffmpeg(ffmpegOpusEncode(temp, opus));
          ffmpeg(ffmpegOpusDecode(opus, target));
        } else {
          writePcm(target, processed);
        }
        manifest.push({ profile, condition, scenario: clip.scenario, step: clip.step, file: relative(outDir, target), noise: noiseFile ? relative(noiseDir, noiseFile) : null });
        written++;
      }
    }
  }
  if (!dry) {
    mkdirSync(join(outDir, ".."), { recursive: true });
    writeFileSync(join(outDir, "manifest.json"), JSON.stringify(manifest, null, 1) + "\n");
  }
  console.log(`${dry ? "dry run: " : ""}${list.length} clips x ${profiles.join("+")}, ${totalConditions} conditions, ${written} files written to ${relative(root, outDir)}${skipped ? `, ${skipped} skipped` : ""}`);
}

try {
  main();
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}
