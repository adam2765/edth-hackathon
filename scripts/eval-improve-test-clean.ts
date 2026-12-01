/**
 * Step 1b(b1): TEST clean only. 72 generated named clips, no noise, no draw.
 *
 *   npx tsx scripts/eval-improve-test-clean.ts --start --yes
 *
 * The per-clip rows, transcripts and intents go to a sealed file under evals/ and are never read
 * back here. The script prints only aggregated counts by language and by voice, plus the sealed
 * file's SHA-256. No TEST noise condition is generated or sent.
 */
import { createHash } from "node:crypto";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseWav } from "../lib/audio/levels";
import { FileSttCache } from "../lib/providers/sttCache";

const root = join(__dirname, "..");
if (existsSync(join(root, ".env.local"))) process.loadEnvFile(join(root, ".env.local"));
const commit = spawnSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).stdout?.trim() || null;

const args = process.argv.slice(2);
const opt = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const flag = (name: string) => args.includes(`--${name}`);
const base = opt("base") ?? "http://localhost:3117";
const paceMs = Number(opt("pace") ?? 2100);
const dry = flag("dry-run");
const outDir = resolve(root, ".data/radio/improve");
const resultsDir = join(root, "evals/results");

type Case = {
  id: string;
  split: string;
  kind: string;
  area: string;
  lang: string;
  text: string;
  target_feature: string;
  voice: string | null;
  engine: string | null;
  audio: string;
};

const split = JSON.parse(readFileSync(join(root, "evals/improve-split.json"), "utf8")) as { cases: Case[] };
const cases = split.cases.filter((c) => c.split === "test" && c.kind === "generated-named" && c.target_feature && c.audio);
if (cases.length !== 72) throw new Error(`expected 72 TEST named clips, got ${cases.length}`);
if (existsSync(join(root, "evals")) && readdirSync(join(root, "evals")).some((f) => /^improve-test-sealed-clean-.*\.json$/.test(f))) {
  throw new Error("a TEST clean sealed file already exists; refusing to run TEST twice");
}

const safeId = (id: string) => id.replace(/[^A-Za-z0-9._-]+/g, "_");
function pcm16(c: Case): string {
  if (parseWav(readFileSync(join(root, c.audio))).sampleRate === 16000) return join(root, c.audio);
  const out = join(outDir, "pcm16", `${safeId(c.id)}.wav`);
  if (!existsSync(out)) {
    mkdirSync(join(out, ".."), { recursive: true });
    const run = spawnSync("ffmpeg", ["-y", "-i", join(root, c.audio), "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", out], { encoding: "utf8" });
    if (run.status !== 0) throw new Error(`ffmpeg resample failed for ${c.id}: ${run.stderr?.split("\n").slice(-2).join(" ")}`);
  }
  return out;
}
const plans = cases.map((c) => ({ c, file: pcm16(c) }));
if (dry) {
  console.log(JSON.stringify({ split: "test", condition: "clean", cases: plans.length, sends: plans.length, estimated_pacing_s: Math.ceil((plans.length * paceMs) / 1000) }, null, 1));
  process.exit(0);
}
if (!flag("yes")) throw new Error(`${plans.length} TEST calls planned; re-run with --yes`);

let coordinator: ChildProcess | null = null;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
async function up(): Promise<boolean> {
  try {
    const res = await fetch(`${base}/api/sessions`, { signal: AbortSignal.timeout(1500) });
    return res.ok;
  } catch {
    return false;
  }
}
function stopChild(child: ChildProcess): void {
  if (child.exitCode != null) return;
  if (process.platform === "win32" && child.pid) spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
  else child.kill("SIGTERM");
}
process.on("exit", () => { if (coordinator) stopChild(coordinator); });
async function startCoordinator(): Promise<ChildProcess> {
  if (await up()) throw new Error(`a coordinator already answers at ${base}; stop it before --start`);
  const port = new URL(base).port || "3117";
  const child = spawn("npm", ["run", "dev", "--", "-p", port], { cwd: root, env: { ...process.env, STT_CACHE: "1" }, stdio: "inherit", shell: process.platform === "win32" });
  for (let i = 0; i < 240; i++) {
    if (await up()) return child;
    if (child.exitCode != null) throw new Error(`the coordinator stopped while starting (${child.exitCode})`);
    await sleep(500);
  }
  stopChild(child);
  throw new Error(`the coordinator did not answer at ${base} after 120 s`);
}

async function post(path: string, body: unknown): Promise<{ status: number; data: Record<string, unknown> }> {
  const res = await fetch(base + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { status: res.status, data: (await res.json().catch(() => ({}))) as Record<string, unknown> };
}

interface Row {
  case_id: string;
  lang: string;
  voice: string;
  area: string;
  text: string;
  target_feature: string;
  audio: string;
  transcript: string;
  intent: unknown;
  status: string | null;
  feature_id: string | null;
  heading_to: string | null;
  candidates: string[];
  grade: "correct" | "false_placement" | "question" | "unresolved" | "empty_transcript" | "error";
  error: string | null;
}
interface Reply {
  error?: string;
  transcript?: string;
  intent?: unknown;
  resolution?: {
    status?: string | null;
    evidence?: { feature_id?: string };
    heading_to?: { id: string };
    candidates?: { id: string }[];
  };
}
function grade(target: string, got: { status: string | null; feature_id: string | null; heading_to: string | null }, transcript: string): Row["grade"] {
  if (got.status == null) return "error";
  if (got.status === "resolved") return got.feature_id === target || got.heading_to === target ? "correct" : "false_placement";
  if (!transcript.trim()) return "empty_transcript";
  return got.status === "ambiguous" ? "question" : "unresolved";
}

async function main(): Promise<void> {
  if (flag("start")) coordinator = await startCoordinator();
  try {
    const res = await fetch(`${base}/api/sessions`, { signal: AbortSignal.timeout(3000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
  } catch (err) {
    throw new Error(`no coordinator at ${base} (${err instanceof Error ? err.message : err})`);
  }
  if (process.env.PROVIDER_MODE !== "local" && !process.env.MISTRAL_API_KEY) throw new Error("no MISTRAL_API_KEY and PROVIDER_MODE is not local");

  const cache = new FileSttCache(join(root, ".data/stt-cache"));
  const beforeCache = new Set(existsSync(cache.dir) ? readdirSync(cache.dir).filter((f) => f.endsWith(".json")) : []);
  const rows: Row[] = [];
  let openedMissions = 0;
  for (const { c, file } of plans) {
    const opened = await post("/api/sessions", { area: c.area, name: `Improve TEST clean ${c.id}`, roster: ["Alpha"] });
    const code = (opened.data.mission as { code?: string } | undefined)?.code;
    if (!code) {
      rows.push({ case_id: c.id, lang: c.lang, voice: c.voice ?? "none", area: c.area, text: c.text, target_feature: c.target_feature, audio: relative(root, file), transcript: "", intent: null, status: null, feature_id: null, heading_to: null, candidates: [], grade: "error", error: "mission not opened" });
      continue;
    }
    openedMissions++;
    await sleep(paceMs);
    const form = new FormData();
    form.set("session", code);
    form.set("area", c.area);
    form.set("language", c.lang);
    form.set("callsign", "Alpha");
    form.set("seq", "1");
    form.set("clientTs", String(Date.now()));
    form.set("audio", new Blob([readFileSync(file)], { type: "audio/wav" }), "clip.wav");
    let reply: Reply = {};
    try {
      const res = await fetch(`${base}/api/report`, { method: "POST", body: form });
      reply = (await res.json().catch(() => ({}))) as Reply;
    } catch (err) {
      reply = { error: err instanceof Error ? err.message : String(err) };
    }
    const r = reply.resolution ?? {};
    const status = r.status ?? null;
    const feature = r.evidence?.feature_id ?? null;
    const heading = r.heading_to?.id ?? null;
    const transcript = typeof reply.transcript === "string" ? reply.transcript : "";
    rows.push({
      case_id: c.id,
      lang: c.lang,
      voice: c.voice ?? "none",
      area: c.area,
      text: c.text,
      target_feature: c.target_feature,
      audio: relative(root, file),
      transcript,
      intent: reply.intent ?? null,
      status,
      feature_id: feature,
      heading_to: heading,
      candidates: (r.candidates ?? []).map((x: { id: string }) => x.id),
      grade: grade(c.target_feature, { status, feature_id: feature, heading_to: heading }, transcript),
      error: reply.error ?? null,
    });
    await fetch(`${base}/api/sessions/${code}`, { method: "DELETE" }).catch(() => undefined);
    if (rows.length % 20 === 0) console.log(`${rows.length}/${plans.length} TEST clean sent`);
  }
  const afterCache = existsSync(cache.dir) ? readdirSync(cache.dir).filter((f) => f.endsWith(".json")) : [];
  const providerCalls = afterCache.filter((f) => !beforeCache.has(f)).length;

  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
  const sealed = {
    at: new Date().toISOString(),
    split: "test",
    condition: "clean",
    commit,
    baseline: "evals/results/radio-analog-2026-11-28-22-06-37.jsonl",
    n: rows.length,
    rows,
  };
  const sealedText = JSON.stringify(sealed, null, 1) + "\n";
  const sealedFile = join(root, `evals/improve-test-sealed-clean-${stamp}.json`);
  writeFileSync(sealedFile, sealedText);
  const sealedHash = createHash("sha256").update(sealedText).digest("hex");

  const tally = (list: Row[]) => {
    const correct = list.filter((r) => r.grade === "correct").length;
    const falsePlacement = list.filter((r) => r.grade === "false_placement").length;
    const questions = list.filter((r) => r.grade === "question").length;
    const unresolved = list.filter((r) => r.grade === "unresolved").length;
    const empty = list.filter((r) => r.grade === "empty_transcript").length;
    const errors = list.filter((r) => r.grade === "error").length;
    return { n: list.length, correct, rate: list.length ? correct / list.length : 0, false_placement: falsePlacement, questions, unresolved, empty_transcript: empty, errors };
  };
  const group = (key: "lang" | "voice") => {
    const map = new Map<string, Row[]>();
    for (const r of rows) map.set(r[key], [...(map.get(r[key]) ?? []), r]);
    return [...map.entries()].map(([k, list]) => ({ key: k, ...tally(list) }));
  };
  const aggregates = {
    at: new Date().toISOString(),
    split: "test",
    condition: "clean",
    commit,
    sealed: { file: relative(root, sealedFile), sha256: sealedHash },
    counts: tally(rows),
    by_language: group("lang"),
    by_voice: group("voice"),
    stt: { provider_calls: providerCalls, cache_hits: rows.length - providerCalls, opens: openedMissions },
  };
  const aggregatesFile = join(resultsDir, `improve-test-clean-aggregates-${stamp}.json`);
  writeFileSync(aggregatesFile, JSON.stringify(aggregates, null, 1) + "\n");
  console.log(JSON.stringify(aggregates, null, 1));
  console.log(`Saved aggregates ${relative(root, aggregatesFile)}; sealed rows ${relative(root, sealedFile)} (not read).`);
  if (coordinator) {
    stopChild(coordinator);
    coordinator = null;
  }
}

const isMain = process.argv[1] != null && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
