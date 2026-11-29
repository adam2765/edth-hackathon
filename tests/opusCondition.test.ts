import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { writeWav16 } from "../lib/evals/degradation";

const root = process.cwd();
const ffmpeg = spawnSync("ffmpeg", ["-version"], { encoding: "utf8" }).status === 0;
let dir = "";
const hash = (data: Buffer) => createHash("sha256").update(data).digest("hex");

afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

describe.skipIf(!ffmpeg)("isolated Opus condition", () => {
  it("encodes: the opus_6k file is not a copy of the clean input", async () => {
    dir = await mkdtemp(join(tmpdir(), "opus-condition-"));
    const clips = join(dir, "clips", "demo");
    await mkdir(clips, { recursive: true });
    const samples = new Float32Array(16_000 / 2);
    for (let i = 0; i < samples.length; i++) samples[i] = 0.1 * Math.sin((2 * Math.PI * 440 * i) / 16_000);
    await writeFile(join(clips, "v1-pcm.wav"), writeWav16({ sampleRate: 16_000, samples }));

    const run = spawnSync(
      process.execPath,
      [join(root, "node_modules", "tsx", "dist", "cli.mjs"), "scripts/degrade-audio.ts", "--clips", join(dir, "clips"), "--out", join(dir, "out"), "--profile", "digital", "--conditions", "opus_6k"],
      { cwd: root, encoding: "utf8" },
    );
    expect(run.status, run.stderr).toBe(0);
    const clean = await readFile(join(dir, "out", "digital", "clean", "demo", "v1.wav"));
    const opus = await readFile(join(dir, "out", "digital", "opus_6k", "demo", "v1.wav"));
    expect(hash(opus)).not.toBe(hash(clean));
    expect(opus.byteLength).not.toBe(clean.byteLength);
  });
});
