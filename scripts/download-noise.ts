/**
 * Download the open-licensed noise sets for the radio benchmark into .data/noise.
 *
 *   npx tsx scripts/download-noise.ts                 ESC-50 and four DEMAND scenes
 *   npx tsx scripts/download-noise.ts --list          names, sizes and licences only
 *   npx tsx scripts/download-noise.ts --sets esc50,demand,musan --yes
 *   npx tsx scripts/download-noise.ts --sets musan-hf --out .data/noise-musan --yes   # 774-file subset used by the reports
 *   npx tsx scripts/download-noise.ts --demand-scenes STRAFFIC,NPARK
 *
 * Nothing downloaded here is committed: .data/ is ignored. MUSAN is 11 GB and is not in the
 * default set; --yes is required for it.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { NOISE_SETS } from "../lib/evals/degradation";

const root = join(__dirname, "..");
const args = process.argv.slice(2);
const opt = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const flag = (name: string) => args.includes(`--${name}`);
const out = resolve(root, opt("out") ?? ".data/noise");
const sets = (opt("sets") ?? "esc50,demand").split(",").map((s) => s.trim()).filter(Boolean);
const scenes = (opt("demand-scenes") ?? "STRAFFIC,NPARK,OOFFICE,TMETRO").split(",").map((s) => s.trim()).filter(Boolean);
const keep = flag("keep-archives");

const ESC50 = "https://github.com/karoldvl/ESC-50/archive/refs/heads/master.zip";
const MUSAN = "https://www.openslr.org/resources/17/musan.tar.gz";
const DEMAND = (scene: string) => `https://zenodo.org/api/records/1227121/files/${scene}_16k.zip/content`;

function tool(name: string, args: string[]): void {
  const p = spawnSync(name, args, { stdio: "inherit" });
  if (p.error) throw new Error(`${name} could not start: ${p.error.message}`);
  if (p.status !== 0) throw new Error(`${name} failed (${p.status})`);
}

function download(url: string, file: string): void {
  if (existsSync(file) && !flag("force")) {
    console.log(`have    ${file}`);
    return;
  }
  console.log(`fetch   ${url}`);
  tool("curl", ["-L", "--fail", "--retry", "3", "-o", file, url]);
}

function extract(archive: string, dest: string): void {
  mkdirSync(dest, { recursive: true });
  tool("tar", ["-xf", archive, "-C", dest]);
  if (!keep) rmSync(archive, { force: true });
}

function main(): void {
  if (flag("list")) {
    for (const set of NOISE_SETS) {
      console.log(`${set.id.padEnd(7)} ${set.name.padEnd(12)} ${set.what}\n        ${set.source}\n        ${set.licence}${set.byDefault ? " (default)" : ""}`);
    }
    console.log(`\nDEMAND scenes: ${scenes.join(", ")}`);
    return;
  }
  const check = spawnSync("curl", ["--version"], { encoding: "utf8" });
  if (check.error || check.status !== 0) throw new Error("curl is not installed or not on PATH");
  mkdirSync(out, { recursive: true });
  for (const set of sets) {
    if (!NOISE_SETS.some((s) => s.id === set)) throw new Error(`unknown set ${set}`);
    if (set === "esc50") {
      const work = join(out, ".downloads");
      mkdirSync(work, { recursive: true });
      const archive = join(work, "ESC-50-master.zip");
      download(ESC50, archive);
      extract(archive, join(out, "esc50"));
    } else if (set === "demand") {
      const work = join(out, ".downloads");
      mkdirSync(work, { recursive: true });
      for (const scene of scenes) {
        const archive = join(work, `${scene}_16k.zip`);
        download(DEMAND(scene), archive);
        extract(archive, join(out, "demand"));
      }
    } else if (set === "musan") {
      if (!flag("yes")) throw new Error("MUSAN is about 11 GB; add --yes to download it");
      const work = join(out, ".downloads");
      mkdirSync(work, { recursive: true });
      const archive = join(work, "musan.tar.gz");
      download(MUSAN, archive);
      extract(archive, join(out, "musan"));
    } else if (set === "musan-hf") {
      if (!flag("yes")) throw new Error("the MUSAN HF noise subset is about 585 MB; add --yes to download it");
      const api = "https://huggingface.co/api/datasets/FluidInference/musan/tree/main/noise?recursive=true";
      const listing = spawnSync("curl", ["-sS", "--fail", api], { encoding: "utf8" });
      if (listing.error || listing.status !== 0) throw new Error(`could not list the MUSAN HF dataset: ${listing.stderr || listing.error}`);
      const entries = JSON.parse(listing.stdout) as { path: string; type: string }[];
      const files = entries.filter((e) => e.type === "file" && /\.wav$/i.test(e.path));
      if (files.length !== 774) throw new Error(`expected 774 MUSAN noise files, got ${files.length}`);
      for (const e of files) {
        const dest = join(out, "musan", e.path);
        mkdirSync(join(dest, ".."), { recursive: true });
        download(`https://huggingface.co/datasets/FluidInference/musan/resolve/main/${e.path}`, dest);
      }
    }
  }
  const count = countAudio(out);
  console.log(`\n${count} audio files under ${out}`);
  for (const set of NOISE_SETS.filter((s) => sets.includes(s.id))) console.log(`  ${set.name}: ${set.licence} — ${set.source}`);
}

function countAudio(dir: string): number {
  if (!existsSync(dir)) return 0;
  let n = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) n += countAudio(path);
    else if (entry.isFile() && /\.(wav|flac|mp3|ogg)$/i.test(entry.name)) n++;
  }
  return n;
}

try {
  main();
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}
