/**
 * Step 1b harness for the improvement corpus: DEV only by default.
 *
 *   npx tsx scripts/eval-improve.ts --dry-run
 *   npx tsx scripts/eval-improve.ts --start --yes
 *
 * Conditions: clean once, then noise_5db and noise_0db for every DEV seed in
 * evals/improve-split.json. Named cases and the four existing no-target clips are sent; the text
 * no-target and negative cases stay offline.
 *
 * The coordinator runs with STT_CACHE=1. The script predicts the cache hits from the same key the
 * server uses, and counts the cache files created during the run, so the provider calls are known.
 * It never reads or writes the TEST part.
 */
import { createHash } from "node:crypto";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { AREAS, speechHints, whisperPrompt, WHISPER_PROMPT_PLACES, type AreaId } from "../lib/geo/areas";
import { biasTerms, loadGazetteer } from "../lib/geo/gazetteer";
import { normText } from "../lib/evals/extraction";
import { parseWav } from "../lib/audio/levels";
import {
  addFilteredNoiseAtSnr,
  degradationSeed,
  ffmpegNoiseBed,
  isNoiseFile,
  pickNoiseFile,
  rngFrom,
  seedFrom,
  writeWav16,
} from "../lib/evals/degradation";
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
const splitName = opt("split") ?? "dev";
if (splitName !== "dev") throw new Error("this script only runs DEV; TEST is sealed");
const paceMs = Number(opt("pace") ?? 2100);
const force = flag("force");
const dry = flag("dry-run");
const limit = Number(opt("limit") ?? 0);
const seeds = (opt("seeds") ?? "20261128,20261129").split(",").filter(Boolean).map(Number);
const conditions = (opt("conditions") ?? "clean,noise_5db,noise_0db").split(",").filter(Boolean);
const onlyIds = new Set((opt("only") ?? "").split(",").filter(Boolean));
const resumeFile = opt("resume");
const intentsResume = opt("intents");
const prepMode = flag("prep");
const outDir = resolve(root, ".data/radio/improve");
const degradeRoot = join(outDir, "degraded", splitName);
const workDir = join(outDir, "work");
const noiseDir = resolve(root, opt("noise") ?? ".data/noise");
const resultsDir = join(root, "evals/results");

type Case = {
  id: string;
  split: string;
  kind: string;
  area: AreaId;
  lang: string;
  name_lang: string | null;
  text: string;
  target_feature: string | null;
  relation: string | null;
  expected: string;
  negative_type: string | null;
  source: string;
  engine: string | null;
  voice: string | null;
  audio: string | null;
  audio_sha256: string | null;
  case_id: string | null;
};

const splitDoc = JSON.parse(readFileSync(join(root, "evals/improve-split.json"), "utf8")) as { cases: Case[] };
const cases = splitDoc.cases.filter(
  (c) => c.split === "dev" && c.audio && (c.target_feature || c.kind === "existing-audio"),
);
if (!cases.length) throw new Error("no DEV audio cases in evals/improve-split.json");

interface ScenarioStep {
  id: string;
  lang: string;
  callsign: string;
  text: string;
  expect: Record<string, unknown>;
  choose?: string;
}
interface Scenario {
  id: string;
  area: AreaId;
  steps: ScenarioStep[];
}
const scenarioDoc = new Map<string, Scenario>();
for (const file of readdirSync(join(root, "scenarios")).filter((f) => f.endsWith(".json"))) {
  const sc = JSON.parse(readFileSync(join(root, "scenarios", file), "utf8")) as Scenario;
  scenarioDoc.set(sc.id, sc);
}

function scenarioFor(c: Case): { sc: Scenario; step: ScenarioStep } | null {
  const m = /^existing\/([^/]+)\/([^/]+)$/.exec(c.id);
  if (!m) return null;
  const sc = scenarioDoc.get(m[1]);
  const step = sc?.steps.find((s) => s.id === m[2]);
  return sc && step ? { sc, step } : null;
}

const rosterFor = (c: Case): { callsign: string; roster: string[] } => {
  const found = scenarioFor(c);
  if (found) return { callsign: found.step.callsign, roster: [...new Set(found.sc.steps.map((s) => s.callsign))] };
  return { callsign: "Alpha", roster: ["Alpha"] };
};

interface ExtractionCase {
  area: string;
  text: string;
  from?: { feature?: string };
}
const extractionCases = (JSON.parse(readFileSync(join(root, "evals/extraction.cases.json"), "utf8")) as { cases: ExtractionCase[] }).cases;
/** The start point the existing harness places the unit at, when the text has one. */
function lastPositionFor(c: Case): { lat: number; lon: number } | null {
  const e = extractionCases.find((x) => x.area === c.area && normText(x.text) === normText(c.text));
  const id = e?.from?.feature;
  if (!id) return null;
  const crossing = /^crossing\/(-?[\d.]+),(-?[\d.]+)$/.exec(id);
  if (crossing) return { lat: Number(crossing[1]), lon: Number(crossing[2]) };
  const f = loadGazetteer(c.area).find((x) => x.id === id);
  return f ? { lat: f.lat, lon: f.lon } : null;
}

/** Steps before a stateful scenario's target, as the old harness replays them. */
function prepSteps(c: Case): ScenarioStep[] {
  const found = scenarioFor(c);
  if (!found) return [];
  const stateful = found.sc.steps.some((s) => s.expect?.track != null || /\btrack\s+\d+\b/i.test(s.text));
  if (!stateful) return [];
  const index = found.sc.steps.findIndex((s) => s.id === found.step.id);
  return index > 0 ? found.sc.steps.slice(0, index) : [];
}
function stepCase(c: Case, step: ScenarioStep): Case {
  return { ...c, id: `existing/${scenarioFor(c)!.sc.id}/${step.id}`, text: step.text, lang: step.lang };
}
function cleanAudio(scenario: string, step: string): string {
  return join(root, `.data/radio/degraded/analog/clean/${scenario}/${step}.wav`);
}

// ---------------------------------------------------------------- degradation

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

const noiseFiles = walk(noiseDir).filter(isNoiseFile).sort();
if (!noiseFiles.length) throw new Error(`no noise files under ${noiseDir}; run npm run noise:download`);
const bedCache = new Map<string, ReturnType<typeof parseWav>>();
function bed(file: string) {
  const cached = bedCache.get(file);
  if (cached) return cached;
  const hash = seedFrom(relative(noiseDir, file)) >>> 0;
  const wav = join(workDir, "noise", `${hash}.wav`);
  if (!existsSync(wav) || force) {
    mkdirSync(join(wav, ".."), { recursive: true });
    const run = spawnSync("ffmpeg", ffmpegNoiseBed(file, wav), { encoding: "utf8" });
    if (run.status !== 0) throw new Error(`ffmpeg failed for ${file}: ${run.stderr?.split("\n").slice(-2).join(" ")}`);
  }
  const pcm = parseWav(readFileSync(wav));
  bedCache.set(file, pcm);
  return pcm;
}

const safeId = (id: string) => id.replace(/[^A-Za-z0-9._-]+/g, "_");
function degradeTarget(c: Case, seed: number, condition: string): string {
  return join(degradeRoot, String(seed), condition, `${safeId(c.id)}.wav`);
}
function degradeIds(c: Case): { scenario: string; step: string } {
  const found = scenarioFor(c);
  return found ? { scenario: found.sc.id, step: found.step.id } : { scenario: c.id, step: "clip" };
}

/** The chain is 16 kHz PCM. Piper wrote 22.05 kHz, so those clips are resampled once. */
function pcm16(c: Case): string {
  const src = join(root, c.audio!);
  if (parseWav(readFileSync(src)).sampleRate === 16000) return src;
  const out = join(outDir, "pcm16", `${safeId(c.id)}.wav`);
  if (!existsSync(out) || force) {
    mkdirSync(join(out, ".."), { recursive: true });
    const run = spawnSync("ffmpeg", ["-y", "-i", src, "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", out], { encoding: "utf8" });
    if (run.status !== 0) throw new Error(`ffmpeg resample failed for ${c.id}: ${run.stderr?.split("\n").slice(-2).join(" ")}`);
  }
  return out;
}

let degraded = 0;
for (const c of cases) {
  if (!c.audio) continue;
  for (const seed of seeds) {
    for (const condition of conditions.filter((x) => x.startsWith("noise_"))) {
      const target = degradeTarget(c, seed, condition);
      if (existsSync(target) && !force) continue;
      const { scenario, step } = degradeIds(c);
      const speech = parseWav(readFileSync(pcm16(c)));
      const file = pickNoiseFile(noiseFiles, seed, `${condition}/${scenario}/${step}`);
      const snr = Number(condition.replace("noise_", "").replace("db", ""));
      const pcm = addFilteredNoiseAtSnr(speech, bed(file), snr, rngFrom(degradationSeed(seed, condition, scenario, step, "noise")));
      mkdirSync(join(target, ".."), { recursive: true });
      writeFileSync(target, writeWav16(pcm));
      degraded++;
    }
  }
}

// ---------------------------------------------------------------- plan

interface Plan {
  c: Case;
  condition: string;
  seed: number | null;
  file: string;
}

const plans: Plan[] = [];
for (const c of cases) {
  const clean = pcm16(c);
  if (conditions.includes("clean")) plans.push({ c, condition: "clean", seed: null, file: clean });
  for (const seed of seeds) {
    for (const condition of conditions.filter((x) => x.startsWith("noise_"))) {
      plans.push({ c, condition, seed, file: degradeTarget(c, seed, condition) });
    }
  }
}
if (limit > 0) plans.length = Math.min(plans.length, limit);
const runCases = cases.filter((c) => !onlyIds.size || onlyIds.has(c.id));
const runPlans = plans.filter((p) => runCases.includes(p.c));

// ---------------------------------------------------------------- cache prediction

function sttCacheModel(): string {
  return process.env.PROVIDER_MODE === "local"
    ? "whisper-server"
    : `mistral:${process.env.MISTRAL_STT_MODEL || "voxtral-mini-transcribe-3"}`;
}
const areaBias = new Map<AreaId, string[]>();
function biasFor(area: AreaId): string[] {
  let bias = areaBias.get(area);
  if (!bias) {
    const words = AREAS[area].speechWords;
    bias = [...words, ...biasTerms(loadGazetteer(area), 100 - words.length)];
    areaBias.set(area, bias);
  }
  return bias;
}
const promptCache = new Map<string, string | null>();
function promptFor(area: AreaId, roster: string[]): string | null {
  const key = `${area}:${roster.join(",")}`;
  if (promptCache.has(key)) return promptCache.get(key)!;
  const prompt = whisperPrompt(roster, biasTerms(loadGazetteer(area), WHISPER_PROMPT_PLACES));
  promptCache.set(key, prompt);
  return prompt;
}
const cache = new FileSttCache(join(root, ".data/stt-cache"));
function keyFor(p: Plan): string {
  const { roster } = rosterFor(p.c);
  const hints = [...roster, ...speechHints(AREAS[p.c.area], biasFor(p.c.area), p.c.lang as "en" | "fr" | "uk")].slice(0, 100);
  return cache.key(sttCacheModel(), readFileSync(p.file), hints, {
    language: p.c.lang,
    prompt: promptFor(p.c.area, roster),
  });
}
const cacheHits = runPlans.filter((p) => existsSync(join(cache.dir, `${keyFor(p)}.json`))).length;
const expectedProviderCalls = runPlans.length - cacheHits;
if (dry) {
  const named = cases.filter((c) => c.target_feature).length;
  console.log(JSON.stringify({
    split: splitName,
    cases: cases.length,
    named_cases: named,
    no_target_existing: cases.length - named,
    only: [...onlyIds],
    sends: runPlans.length,
    degraded_written: degraded,
    expected_cache_hits: cacheHits,
    expected_provider_calls: expectedProviderCalls,
    estimated_pacing_s: Math.ceil((runPlans.length * paceMs) / 1000),
  }, null, 1));
  process.exit(0);
}
if (!flag("yes") && runPlans.length > 300) throw new Error(`${runPlans.length} sends planned; re-run with --yes`);
if (conditions.some((c) => c !== "clean" && !c.startsWith("noise_"))) throw new Error("only clean and noise_* conditions are supported");

// ---------------------------------------------------------------- coordinator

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
  const child = spawn("npm", ["run", "dev", "--", "-p", port], {
    cwd: root,
    env: { ...process.env, STT_CACHE: "1" },
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  for (let i = 0; i < 240; i++) {
    if (await up()) return child;
    if (child.exitCode != null) throw new Error(`the coordinator stopped while starting (${child.exitCode})`);
    await sleep(500);
  }
  stopChild(child);
  throw new Error(`the coordinator did not answer at ${base} after 120 s`);
}

async function post(path: string, body: unknown): Promise<{ status: number; data: Record<string, unknown> }> {
  const res = await fetch(base + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  return { status: res.status, data: (await res.json().catch(() => ({}))) as Record<string, unknown> };
}

interface Intent {
  relation?: string | null;
  distance_m?: number | null;
  direction?: string | null;
  confidence?: number;
}
interface Reply {
  error?: string;
  report_id?: string;
  transcript?: string;
  language?: string | null;
  intent?: Intent | null;
  resolution?: {
    status?: "resolved" | "ambiguous" | "unresolved";
    pin?: { lat: number; lon: number };
    heading_to?: { id: string; lat: number; lon: number };
    track?: { placement?: { pin?: { lat: number; lon: number } } };
    evidence?: { feature_id?: string };
    candidates?: { id: string }[];
    question?: string | null;
  };
  held?: { reason: string; question?: string | null } | null;
}

async function sendReport(code: string, area: AreaId, lang: string, callsign: string, seq: number, file: string): Promise<Reply> {
  const form = new FormData();
  form.set("session", code);
  form.set("area", area);
  form.set("language", lang);
  form.set("callsign", callsign);
  form.set("seq", String(seq));
  form.set("clientTs", String(Date.now()));
  form.set("audio", new Blob([readFileSync(file)], { type: "audio/wav" }), "clip.wav");
  const res = await fetch(`${base}/api/report`, { method: "POST", body: form, signal: AbortSignal.timeout(90_000) });
  if (res.status === 429) {
    await sleep(60_000);
    const retry = await fetch(`${base}/api/report`, { method: "POST", body: form, signal: AbortSignal.timeout(90_000) });
    const data = (await retry.json().catch(() => ({}))) as Reply;
    return retry.ok ? data : { ...data, error: data.error ?? `HTTP ${retry.status}` };
  }
  const data = (await res.json().catch(() => ({}))) as Reply;
  return res.ok ? data : { ...data, error: data.error ?? `HTTP ${res.status}` };
}

// ---------------------------------------------------------------- scoring

const featureName = new Map<string, string>();
for (const area of Object.keys(AREAS) as AreaId[]) {
  for (const f of loadGazetteer(area)) featureName.set(f.id, f.name);
}

function expectedOf(c: Case) {
  if (c.expected === "ambiguous") {
    return { status: "ambiguous" as const, choices: c.target_feature ? [c.target_feature] : [], feature_id: null, heading_to: null, relation: null, distance_m: null, direction: null, point: null };
  }
  if (c.expected === "unresolved") {
    return { status: "unresolved" as const, choices: [], feature_id: null, heading_to: null, relation: null, distance_m: null, direction: null, point: null };
  }
  return { status: "resolved" as const, choices: [], feature_id: c.target_feature, heading_to: null, relation: null, distance_m: null, direction: null, point: null };
}

interface Got {
  status: string | null;
  candidates: string[];
  feature_id: string | null;
  heading_to: string | null;
}
function grade(c: Case, got: Got, transcript: string): "correct" | "false_placement" | "question" | "unresolved" | "empty_transcript" | "error" {
  const expected = expectedOf(c);
  if (got.status == null) return "error";
  if (got.status !== "resolved" && !transcript.trim()) return "empty_transcript";
  if (expected.status === "ambiguous") {
    if (got.status === "ambiguous" && (!expected.choices.length || expected.choices.some((id: string) => (got.candidates ?? []).includes(id)))) return "correct";
    return got.status === "resolved" ? "false_placement" : "question";
  }
  if (expected.status === "unresolved") {
    if (got.status === "unresolved") return "correct";
    return got.status === "resolved" ? "false_placement" : "question";
  }
  if (got.status === "resolved") {
    if (c.target_feature == null) return "correct";
    return got.feature_id === c.target_feature || got.heading_to === c.target_feature ? "correct" : "false_placement";
  }
  return got.status === "ambiguous" ? "question" : "unresolved";
}

interface Row {
  id: string;
  case_id: string;
  kind: string;
  area: string;
  lang: string;
  voice: string;
  engine: string;
  target_feature: string | null;
  expected_name: string | null;
  text: string;
  condition: string;
  seed: number | null;
  draw: string;
  audio: string;
  audio_sha256: string;
  transcript: string;
  intent: Intent | null;
  got_status: string | null;
  got_feature: string | null;
  got_heading: string | null;
  got_candidates: string[];
  got_point: { lat: number; lon: number } | null;
  grade: string;
  error: string | null;
}

async function main(): Promise<void> {
  if (flag("start")) coordinator = await startCoordinator();
  try {
    const res = await fetch(`${base}/api/sessions`, { signal: AbortSignal.timeout(3000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
  } catch (err) {
    throw new Error(`no coordinator at ${base} (${err instanceof Error ? err.message : err})`);
  }
  if (process.env.PROVIDER_MODE !== "local" && !process.env.MISTRAL_API_KEY) {
    throw new Error("no MISTRAL_API_KEY and PROVIDER_MODE is not local");
  }

  const beforeCache = new Set(existsSync(cache.dir) ? readdirSync(cache.dir).filter((f) => f.endsWith(".json")) : []);
  let rows: Row[] = [];
  if (resumeFile) {
    rows = readFileSync(resolve(root, resumeFile), "utf8")
      .trim()
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => JSON.parse(line) as Row);
  }
  if (resumeFile) rows = rows.filter((r) => !runCases.some((c) => c.id === r.case_id));

  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
  const intentsFile = join(resultsDir, `improve-intents-dev-${stamp}.jsonl`);
  const resultsFile = join(resultsDir, `improve-dev-${stamp}.jsonl`);
  mkdirSync(resultsDir, { recursive: true });
  const newIntentLines: string[] = [];
  const intentsKeep = intentsResume
    ? readFileSync(resolve(root, intentsResume), "utf8").trim().split(/\r?\n/).filter(Boolean).filter((line) => {
        const d = JSON.parse(line) as { case_id?: string };
        return !runCases.some((c) => c.id === d.case_id);
      })
    : [];
  const writeCheckpoint = () => {
    writeFileSync(resultsFile, rows.map((r) => JSON.stringify(r)).join("\n") + (rows.length ? "\n" : ""));
    writeFileSync(intentsFile, [...intentsKeep, ...newIntentLines].join("\n") + (intentsKeep.length + newIntentLines.length ? "\n" : ""));
  };
  writeCheckpoint();

  const openMission = async (c: Case): Promise<string | null> => {
    const { roster } = rosterFor(c);
    const opened = await post("/api/sessions", { area: c.area, name: `Improve ${c.id}`, roster });
    const code = (opened.data.mission as { code?: string } | undefined)?.code;
    if (!code) console.error(`skip ${c.id}: could not open a mission`);
    return code ?? null;
  };
  const placeUnit = async (code: string, c: Case, callsign: string): Promise<void> => {
    const from = lastPositionFor(c);
    if (!from) return;
    const placed = await post(`/api/sessions/${code}/units/position`, { callsign, lat: from.lat, lon: from.lon, radius_m: 40 });
    if (placed.status >= 300) console.error(`${c.id}: placing the unit failed (${placed.status})`);
  };
  const replayPrep = async (code: string, c: Case, step: ScenarioStep, seq: number): Promise<void> => {
    const found = scenarioFor(c)!;
    await placeUnit(code, stepCase(c, step), step.callsign);
    await sleep(paceMs);
    let reply: Reply = {};
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        reply = await sendReport(code, c.area, step.lang, step.callsign, seq, cleanAudio(found.sc.id, step.id));
      } catch (err) {
        reply = { error: err instanceof Error ? err.message : String(err) };
      }
      if (!reply.error) break;
      if (attempt === 0) {
        console.error(`${c.id}/${step.id}: ${reply.error}; retrying in 5 s`);
        await sleep(5_000);
      }
    }
    if (reply.error) throw new Error(`${c.id}/${step.id}: ${reply.error}`);
    if (step.choose && reply.resolution?.status === "ambiguous" && reply.report_id) {
      const answer = await post("/api/answer", { session: code, report: reply.report_id, choice: step.choose, by: "CP" });
      if (answer.status >= 300) throw new Error(`${c.id}/${step.id}: answer failed (${answer.status})`);
    }
  };
  const sendTarget = async (code: string, c: Case, p: Plan, seq: number): Promise<Row> => {
    const { callsign } = rosterFor(c);
    await sleep(paceMs);
    let reply: Reply = {};
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        reply = await sendReport(code, c.area, c.lang, callsign, seq, p.file);
      } catch (err) {
        reply = { error: err instanceof Error ? err.message : String(err) };
      }
      if (!reply.error) break;
      if (attempt === 0) {
        console.error(`${c.id}/${p.condition}/${p.seed ?? "clean"}: ${reply.error}; retrying in 5 s`);
        await sleep(5_000);
      }
    }
    const r = reply.resolution ?? {};
    const gotPoint = r.track?.placement?.pin ?? r.pin ?? (r.heading_to ? { lat: r.heading_to.lat, lon: r.heading_to.lon } : null);
    const got = {
      status: r.status ?? null,
      candidates: (r.candidates ?? []).map((x) => x.id),
      feature_id: r.evidence?.feature_id ?? null,
      heading_to: r.heading_to?.id ?? null,
      point: gotPoint,
    };
    const row: Row = {
      id: `${p.c.id}/${p.condition}/${p.seed ?? "clean"}`,
      case_id: c.id,
      kind: c.kind,
      area: c.area,
      lang: c.lang,
      voice: c.voice ?? "none",
      engine: c.engine ?? "none",
      target_feature: c.target_feature,
      expected_name: c.target_feature ? featureName.get(c.target_feature) ?? null : null,
      text: c.text,
      condition: p.condition,
      seed: p.seed,
      draw: `${p.condition}${p.seed ? `@${p.seed}` : ""}`,
      audio: relative(root, p.file),
      audio_sha256: createHash("sha256").update(readFileSync(p.file)).digest("hex"),
      transcript: reply.transcript ?? "",
      intent: reply.intent ?? null,
      got_status: got.status,
      got_feature: got.feature_id,
      got_heading: got.heading_to,
      got_candidates: got.candidates,
      got_point: got.point,
      grade: grade(c, got, reply.transcript ?? ""),
      error: reply.error ?? null,
    };
    newIntentLines.push(JSON.stringify({
      at: new Date().toISOString(),
      split: "dev",
      case_id: c.id,
      condition: p.condition,
      seed: p.seed,
      audio: row.audio,
      transcript: row.transcript,
      language: reply.language ?? null,
      intent: row.intent,
      resolution: { status: got.status, feature_id: got.feature_id, heading_to: got.heading_to, candidates: got.candidates },
      expected: expectedOf(c),
      stt_model: sttCacheModel(),
      commit,
    }));
    if (row.error) console.error(`${row.id}: ${row.error}`);
    return row;
  };

  let done = 0;
  for (const c of runCases) {
    const list = runPlans.filter((p) => p.c === c);
    if (!list.length) continue;
    const prep = prepMode ? prepSteps(c) : [];
    if (!prep.length) {
      const code = await openMission(c);
      if (!code) continue;
      await placeUnit(code, c, rosterFor(c).callsign);
      let seq = 0;
      for (const p of list) {
        rows.push(await sendTarget(code, c, p, ++seq));
        done++;
        writeCheckpoint();
      }
      await fetch(`${base}/api/sessions/${code}`, { method: "DELETE" }).catch(() => undefined);
      if (done % 40 === 0) console.log(`${done}/${runPlans.length} sent`);
      continue;
    }
    for (const p of list) {
      const code = await openMission(c);
      if (!code) continue;
      let seq = 0;
      try {
        for (const step of prep) await replayPrep(code, c, step, ++seq);
        await placeUnit(code, c, rosterFor(c).callsign);
        rows.push(await sendTarget(code, c, p, ++seq));
        done++;
        writeCheckpoint();
      } catch (err) {
        console.error(`${c.id}/${p.condition}/${p.seed ?? "clean"}: ${err instanceof Error ? err.message : String(err)}`);
      }
      await fetch(`${base}/api/sessions/${code}`, { method: "DELETE" }).catch(() => undefined);
      if (done % 40 === 0) console.log(`${done}/${runPlans.length} sent`);
    }
  }

  writeCheckpoint();

  const afterCache = existsSync(cache.dir) ? readdirSync(cache.dir).filter((f) => f.endsWith(".json")) : [];
  const newCacheFiles = afterCache.filter((f) => !beforeCache.has(f));
  const actualProviderCalls = newCacheFiles.length;

  const group = (key: string, filter: (r: Row) => boolean) => {
    const map = new Map<string, Row[]>();
    for (const r of rows.filter(filter)) {
      const k = String((r as unknown as Record<string, unknown>)[key] ?? "none");
      map.set(k, [...(map.get(k) ?? []), r]);
    }
    return [...map.entries()].map(([k, list]) => tally(k, list));
  };
  const tally = (key: string, list: Row[]) => {
    const correct = list.filter((r) => r.grade === "correct").length;
    const falsePlacement = list.filter((r) => r.grade === "false_placement").length;
    const questions = list.filter((r) => r.grade === "question").length;
    const emptyTranscript = list.filter((r) => r.grade === "empty_transcript").length;
    const errors = list.filter((r) => r.grade === "error").length;
    return { key, n: list.length, correct, rate: list.length ? correct / list.length : 0, false_placement: falsePlacement, questions, empty_transcript: emptyTranscript, errors };
  };
  const namedRows = rows.filter((r) => r.target_feature != null);
  const byCondition = group("condition", (r) => r.target_feature != null);
  const byDraw = group("draw", (r) => r.target_feature != null);
  const cleanNamed = namedRows.filter((r) => r.condition === "clean");
  const cleanFailures = cleanNamed.filter((r) => r.grade !== "correct").map((r) => ({
    case_id: r.case_id,
    lang: r.lang,
    voice: r.voice,
    area: r.area,
    target: r.expected_name,
    target_id: r.target_feature,
    text: r.text,
    grade: r.grade,
    got_status: r.got_status,
    got_feature: r.got_feature ? featureName.get(r.got_feature) ?? r.got_feature : null,
    got_heading: r.got_heading ? featureName.get(r.got_heading) ?? r.got_heading : null,
    got_candidates: r.got_candidates,
    transcript: r.transcript,
  }));
  const noTarget = rows.filter((r) => r.target_feature == null);
  const summary = {
    at: new Date().toISOString(),
    split: "dev",
    commit,
    conditions: [...new Set(runPlans.map((p) => `${p.condition}${p.seed ? `@${p.seed}` : ""}`))],
    seeds,
    counts: {
      cases: cases.length,
      named_cases: cases.filter((c) => c.target_feature).length,
      no_target_existing: cases.filter((c) => !c.target_feature).length,
      total_rows: rows.length,
      run_sends: runPlans.length,
      run_sent: done,
      run_cache_hits: runPlans.length - actualProviderCalls,
      run_provider_calls: actualProviderCalls,
      cache_hits_predicted: cacheHits,
      provider_calls_planned: expectedProviderCalls,
      resumed: Boolean(resumeFile),
    },
    named: {
      global: namedRows.length ? tally("all", namedRows) : null,
      clean: cleanNamed.length ? tally("clean", cleanNamed) : null,
      by_condition: byCondition,
      by_draw: byDraw,
      clean_by_language: group("lang", (r) => r.target_feature != null && r.condition === "clean"),
      clean_by_voice: group("voice", (r) => r.target_feature != null && r.condition === "clean"),
      clean_failure_counts: {
        by_language: group("lang", (r) => r.target_feature != null && r.condition === "clean" && r.grade !== "correct"),
        by_voice: group("voice", (r) => r.target_feature != null && r.condition === "clean" && r.grade !== "correct"),
      },
      clean_failures: cleanFailures,
      noise_by_language: group("lang", (r) => r.target_feature != null && r.condition !== "clean"),
      noise_by_voice: group("voice", (r) => r.target_feature != null && r.condition !== "clean"),
    },
    no_target_existing: {
      global: noTarget.length ? tally("all", noTarget) : null,
      by_condition: group("condition", (r) => r.target_feature == null),
    },
    files: { results: relative(root, resultsFile), intents: relative(root, intentsFile) },
  };
  writeFileSync(resultsFile.replace(/\.jsonl$/, "-summary.json"), JSON.stringify(summary, null, 1) + "\n");
  console.log(JSON.stringify(summary, null, 1));
  console.log(`Saved ${relative(root, resultsFile)}`);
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
