/**
 * Radio benchmark harness: sends each degraded clip through the coordinator and scores the reply.
 *
 *   npx tsx scripts/eval-radio.ts --dry-run          plan, calls and time, no network
 *   npx tsx scripts/eval-radio.ts --start --profile analog
 *   npx tsx scripts/eval-radio.ts --base http://localhost:3117 --yes
 *
 * `--start` starts the coordinator with STT_CACHE=1; otherwise the coordinator must already run.
 *
 * It needs degraded clips (npm run degrade:audio, which needs ffmpeg), a running coordinator and
 * speech-to-text (MISTRAL_API_KEY, or PROVIDER_MODE=local with whisper-server). Every one of those
 * is checked before a call; the script stops with a message instead of inventing a result.
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { AREAS, speechHints, whisperPrompt, WHISPER_PROMPT_PLACES, type AreaId } from "../lib/geo/areas";
import { biasTerms, loadGazetteer } from "../lib/geo/gazetteer";
import type { LatLon } from "../lib/geo/geo";
import { normText } from "../lib/evals/extraction";
import { outcomeCorrect, riskCoverage, summarise, type RadioRecord } from "../lib/evals/radio";
import { buildReport, clipKey } from "../lib/evals/radioReport";
import { FileSttCache } from "../lib/providers/sttCache";

const root = join(__dirname, "..");
if (existsSync(join(root, ".env.local"))) process.loadEnvFile(join(root, ".env.local"));

const args = process.argv.slice(2);
const opt = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const flag = (name: string) => args.includes(`--${name}`);

const base = opt("base") ?? "http://localhost:3117";
const profileArg = opt("profile") ?? "both";
if (!["analog", "digital", "both"].includes(profileArg)) throw new Error("profile must be analog, digital or both");
const profiles = profileArg === "both" ? ["analog", "digital"] : [profileArg];
const conditionFilter = new Set((opt("condition") ?? "").split(",").filter(Boolean));
const onlyClips = new Set((opt("only") ?? "").split(",").filter(Boolean));
const baselineArg = opt("baseline");
const label = opt("label");
const limit = Number(opt("limit") ?? 0);
/** The report endpoint allows 30 a minute per address; 2.1 s between posts stays under it. */
const paceMs = Number(opt("pace") ?? 2100);
const degraded = resolve(root, opt("degraded") ?? ".data/radio/degraded");

interface Plan {
  profile: string;
  condition: string;
  scenario: string;
  step: string;
  file: string;
}

function plans(): Plan[] {
  const out: Plan[] = [];
  const add = (profile: string, group: string, condition: string, dir: string, label: string) => {
    if (condition === "clean" && !conditionFilter.has("clean")) return;
    if (conditionFilter.size && !conditionFilter.has(condition) && !conditionFilter.has(label)) return;
    for (const scenarioDir of readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory())) {
      for (const stepFile of readdirSync(join(dir, scenarioDir.name)).filter((f) => f.endsWith(".wav"))) {
        const clipKey = `${scenarioDir.name}/${stepFile.replace(/\.wav$/, "")}`;
        if (onlyClips.size && !onlyClips.has(clipKey)) continue;
        out.push({
          profile,
          condition: label,
          scenario: scenarioDir.name,
          step: stepFile.replace(/\.wav$/, ""),
          file: join(dir, scenarioDir.name, stepFile),
        });
      }
    }
  };
  for (const profile of profiles) {
    const base = join(degraded, profile);
    if (!existsSync(base)) continue;
    if (profile === "analog") {
      for (const dir of readdirSync(base, { withFileTypes: true }).filter((e) => e.isDirectory())) {
        add(profile, "", dir.name, join(base, dir.name), dir.name);
      }
    } else {
      const withOpus = join(base, "with_opus6k");
      if (existsSync(withOpus)) {
        for (const dir of readdirSync(withOpus, { withFileTypes: true }).filter((e) => e.isDirectory())) {
          add(profile, "with_opus6k", dir.name, join(withOpus, dir.name), `with_opus6k/${dir.name}`);
        }
      }
      const isolated = join(base, "opus_6k");
      if (existsSync(isolated)) add(profile, "", "opus_6k", isolated, "opus_6k");
    }
  }
  return out.sort((a, b) => a.profile.localeCompare(b.profile) || a.condition.localeCompare(b.condition) || a.scenario.localeCompare(b.scenario) || a.step.localeCompare(b.step));
}

interface Step {
  id: string;
  lang: string;
  callsign: string;
  text: string;
  expect: { status: string; feature_id?: string; heading_to?: string; track?: { n?: number } | null };
  choose?: string;
}
interface Scenario {
  id: string;
  area: AreaId;
  steps: Step[];
}
interface Case {
  id: string;
  area: AreaId;
  text: string;
  expect: Record<string, unknown>;
  outcome?: { feature_id?: string | string[]; heading_to?: string | string[] };
  /** The observer's position the expected outcome was derived from, as in lib/evals/resolve.ts. */
  from?: { feature?: string; street?: string; heading_deg?: number };
}

function scenarios(): Map<string, Scenario> {
  const dir = join(root, "scenarios");
  const out = new Map<string, Scenario>();
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".json"))) {
    const sc = JSON.parse(readFileSync(join(dir, file), "utf8")) as Scenario;
    out.set(sc.id, sc);
  }
  return out;
}

function cases(): Map<string, Case> {
  const doc = JSON.parse(readFileSync(join(root, "evals/extraction.cases.json"), "utf8")) as { cases: Case[] };
  const out = new Map<string, Case>();
  for (const c of doc.cases) out.set(`${c.area}:${normText(c.text)}`, c);
  return out;
}

function pointOf(area: AreaId, id: string | null | undefined): LatLon | null {
  if (!id) return null;
  const f = loadGazetteer(area).find((x) => x.id === id);
  return f ? { lat: f.lat, lon: f.lon } : null;
}

/** The case's start as a point, as lastPositionFor() in lib/evals/resolve.ts does it. */
export function lastPositionOf(area: AreaId, c: Case): { lat: number; lon: number } | null {
  const id = c.from?.feature;
  if (!id) return null;
  const crossing = /^crossing\/(-?[\d.]+),(-?[\d.]+)$/.exec(id);
  if (crossing) return { lat: Number(crossing[1]), lon: Number(crossing[2]) };
  const f = loadGazetteer(area).find((x) => x.id === id);
  if (!f) throw new Error(`${c.id}: from.feature ${id} is not in the ${area} gazetteer`);
  return { lat: f.lat, lon: f.lon };
}

/** A scenario whose steps carry state a single `from` cannot: tracks made by earlier steps. */
export function stateful(sc: Scenario): boolean {
  return sc.steps.some((s) => s.expect.track != null || /\btrack\s+\d+\b/i.test(s.text));
}

/** The clean audio of a step, in the same profile: preparation for a stateful scenario. */
function cleanAudio(profile: string, scenario: string, step: string): string {
  return join(degraded, profile, "clean", scenario, `${step}.wav`);
}

function prepSteps(sc: Scenario, step: Step): Step[] {
  const index = sc.steps.findIndex((s) => s.id === step.id);
  return stateful(sc) ? sc.steps.slice(0, index) : [];
}

function loadBaseline(): RadioRecord[] | undefined {
  if (!baselineArg) return undefined;
  return readFileSync(resolve(root, baselineArg), "utf8")
    .trim()
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(line) as RadioRecord);
}

/** The clips the clean baseline says are correct; a degraded group scores only these. */
function cleanCorrectClips(baseline: RadioRecord[] | undefined): Set<string> | null {
  const clean = (baseline ?? []).filter((r) => r.condition === "clean");
  if (!clean.length) return null;
  return new Set(clean.filter(outcomeCorrect).map(clipKey));
}

const cache = new FileSttCache();
const biasByArea = new Map<AreaId, string[]>();
const promptByArea = new Map<AreaId, string | null>();

function hintsFor(area: AreaId, lang: string): string[] {
  let bias = biasByArea.get(area);
  if (!bias) {
    const words = AREAS[area].speechWords;
    bias = [...words, ...biasTerms(loadGazetteer(area), 100 - words.length)];
    biasByArea.set(area, bias);
  }
  return speechHints(AREAS[area], bias, lang as "en" | "fr" | "uk");
}

function promptFor(area: AreaId): string | null {
  let prompt = promptByArea.get(area);
  if (prompt === undefined) {
    prompt = whisperPrompt([], biasTerms(loadGazetteer(area), WHISPER_PROMPT_PLACES));
    promptByArea.set(area, prompt);
  }
  return prompt;
}

function sttCacheModel(): string {
  return process.env.PROVIDER_MODE === "local" ? "whisper-server" : `mistral:${process.env.MISTRAL_STT_MODEL || "voxtral-mini-transcribe-3"}`;
}

function cacheKeyFor(area: AreaId, step: Step, file: string): string {
  return cache.key(sttCacheModel(), readFileSync(file), hintsFor(area, step.lang), {
    language: step.lang,
    prompt: promptFor(area),
  });
}

function one(value: string | string[] | undefined): string | null {
  if (value == null) return null;
  return Array.isArray(value) ? (value[0] ?? null) : value;
}

function expectedFor(step: Step, sc: Scenario, c: Case | undefined): RadioRecord["expected"] {
  const status = step.expect.status as "resolved" | "ambiguous" | "unresolved";
  const resolved = status === "resolved";
  const feature = resolved ? (one(c?.outcome?.feature_id) ?? step.expect.feature_id ?? null) : null;
  const heading = resolved ? (one(c?.outcome?.heading_to) ?? step.expect.heading_to ?? null) : null;
  const point = resolved ? (pointOf(sc.area, feature) ?? pointOf(sc.area, heading)) : null;
  const e = c?.expect ?? {};
  return {
    status,
    choices: status === "ambiguous" && step.choose ? [step.choose] : [],
    feature_id: feature,
    heading_to: heading,
    relation: resolved && typeof e.relation === "string" ? e.relation : null,
    distance_m: resolved && typeof e.distance_m === "number" ? e.distance_m : null,
    direction: resolved && typeof e.direction === "string" ? e.direction : null,
    point,
  };
}

export interface Reply {
  error?: string;
  report_id?: string;
  transcript?: string;
  intent?: { relation?: string | null; distance_m?: number | null; direction?: string | null; confidence?: number } | null;
  resolution?: {
    status?: "resolved" | "ambiguous" | "unresolved";
    pin?: LatLon;
    heading_to?: { id: string; lat: number; lon: number };
    track?: { placement?: { pin?: LatLon } };
    evidence?: { feature_id?: string };
    candidates?: { id: string }[];
    question?: string | null;
  };
  held?: { reason: string; question?: string | null } | null;
}

async function post(path: string, body: unknown): Promise<{ status: number; data: Record<string, unknown> }> {
  const res = await fetch(base + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { status: res.status, data: (await res.json().catch(() => ({}))) as Record<string, unknown> };
}

/** The form the transmitter sends for a scenario step: session, call sign, seq and audio. */
export async function sendReport(
  baseUrl: string,
  input: { session: string; area: string; language: string; callsign: string; seq: number; audio: Blob },
): Promise<Reply> {
  const form = new FormData();
  form.set("session", input.session);
  form.set("area", input.area);
  form.set("language", input.language);
  form.set("callsign", input.callsign);
  form.set("seq", String(input.seq));
  form.set("clientTs", String(Date.now()));
  form.set("audio", input.audio, "clip.wav");
  const res = await fetch(`${baseUrl}/api/report`, { method: "POST", body: form });
  return (await res.json().catch(() => ({}))) as Reply;
}

/** Places the step's unit at the extraction case's `from`, as the command post does [243]. */
async function placeUnit(code: string, area: AreaId, step: Step, c: Case | undefined): Promise<void> {
  const from = c ? lastPositionOf(area, c) : null;
  if (!from) return;
  const placed = await post(`/api/sessions/${code}/units/position`, {
    callsign: step.callsign,
    lat: from.lat,
    lon: from.lon,
    radius_m: 40,
  });
  if (placed.status >= 300) throw new Error(`placing ${step.callsign} at ${c?.from?.feature} failed (${placed.status})`);
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function sendClip(code: string, area: AreaId, step: Step, seq: number, file: string): Promise<Reply> {
  await sleep(paceMs);
  try {
    return await sendReport(base, {
      session: code,
      area,
      language: step.lang,
      callsign: step.callsign,
      seq,
      audio: new Blob([readFileSync(file)], { type: "audio/wav" }),
    });
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

async function guard(): Promise<void> {
  if (process.env.PROVIDER_MODE === "local") {
    const url = process.env.WHISPER_URL ?? "http://127.0.0.1:8080";
    try {
      const res = await fetch(`${url}/health`, { signal: AbortSignal.timeout(3_000) });
      if (!res.ok) throw new Error(`whisper-server at ${url} answers ${res.status}`);
    } catch (err) {
      throw new Error(`No local speech-to-text: whisper-server at ${url} is not answering (${err instanceof Error ? err.message : err}). Start it with npm run stt or set PROVIDER_MODE=hosted with MISTRAL_API_KEY.`);
    }
  } else if (!process.env.MISTRAL_API_KEY) {
    throw new Error("No speech-to-text: MISTRAL_API_KEY is not set, and PROVIDER_MODE is not local. Add the key to .env.local or start whisper-server and use PROVIDER_MODE=local.");
  }
  try {
    const res = await fetch(`${base}/api/sessions`, { signal: AbortSignal.timeout(3_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
  } catch (err) {
    throw new Error(`No coordinator at ${base} (${err instanceof Error ? err.message : err}). Start it with npm start before running the harness.`);
  }
}

/** The speech-to-text the coordinator is configured with, from the same .env.local this script loads. */
function sttModel(): string {
  if (process.env.PROVIDER_MODE === "local") return `whisper-server (whisper.cpp${process.env.WHISPER_MODEL ? `, ${process.env.WHISPER_MODEL}` : ""})`;
  return `mistral:${process.env.MISTRAL_STT_MODEL || "voxtral-mini-transcribe-3"}`;
}

let coordinator: ChildProcess | null = null;

function stopChild(child: ChildProcess): void {
  if (child.exitCode != null) return;
  if (process.platform === "win32" && child.pid) {
    spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
  } else {
    child.kill("SIGTERM");
  }
}

process.on("exit", () => {
  if (coordinator) stopChild(coordinator);
});

async function coordinatorUp(): Promise<boolean> {
  try {
    const res = await fetch(`${base}/api/sessions`, { signal: AbortSignal.timeout(1_500) });
    return res.ok;
  } catch {
    return false;
  }
}

/** Starts the coordinator with STT_CACHE=1, so only a benchmark run keeps the cache. */
async function startCoordinator(): Promise<ChildProcess> {
  if (await coordinatorUp()) throw new Error(`A coordinator already answers at ${base}; stop it before --start.`);
  const port = new URL(base).port || "3117";
  const child = spawn("npm", ["run", "dev", "--", "-p", port], {
    cwd: root,
    env: { ...process.env, STT_CACHE: "1" },
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  for (let i = 0; i < 120; i++) {
    if (await coordinatorUp()) return child;
    if (child.exitCode != null) throw new Error(`The coordinator stopped while starting (${child.exitCode}).`);
    await sleep(500);
  }
  stopChild(child);
  throw new Error(`The coordinator did not answer at ${base} after 60 s.`);
}

async function main(): Promise<void> {
  const scs = scenarios();
  const cs = cases();
  const baseline = loadBaseline();
  const allowed = cleanCorrectClips(baseline);
  const all = plans();
  const list = allowed ? all.filter((p) => allowed.has(`${p.scenario}/${p.step}`)) : all;
  const excluded = all.length - list.length;
  if (!list.length) {
    const message = `No degraded clips under ${degraded}. Run npm run degrade:audio first; it needs ffmpeg and the noise sets (npm run noise:download).`;
    if (flag("dry-run")) {
      console.log(message);
      return;
    }
    throw new Error(message);
  }
  if (flag("dry-run")) {
    const counts = new Map<string, number>();
    let prep = 0;
    const keys = new Set<string>();
    for (const plan of list) {
      counts.set(plan.profile, (counts.get(plan.profile) ?? 0) + 1);
      const sc = scs.get(plan.scenario);
      const step = sc?.steps.find((s) => s.id === plan.step);
      if (!sc || !step) continue;
      keys.add(cacheKeyFor(sc.area, step, plan.file));
      for (const p of prepSteps(sc, step)) {
        prep++;
        keys.add(cacheKeyFor(sc.area, p, cleanAudio(plan.profile, sc.id, p.id)));
      }
    }
    const stt = [...keys].filter((key) => !existsSync(join(cache.dir, `${key}.json`))).length;
    const sends = list.length + prep;
    const seconds = Math.ceil((sends * paceMs) / 1000);
    console.log(`${list.length} clips: ${profiles.join("+")}${conditionFilter.size ? `, conditions ${[...conditionFilter].join(",")}` : ""}${onlyClips.size ? `, only ${[...onlyClips].join(",")}` : ""}`);
    for (const profile of profiles) console.log(`  ${profile}: ${counts.get(profile) ?? 0} clips`);
    console.log(`  evaluated clips: ${list.length}${excluded ? ` (${excluded} excluded by the clean baseline)` : ""}`);
    console.log(`  coordinator sends: ${sends} (${list.length} target + ${prep} preparation)`);
    console.log(`  STT calls outside the cache (with STT_CACHE=1): ${stt}`);
    console.log(`  estimated time at ${paceMs} ms per send: ${seconds} s`);
    console.log("No network call was made. The real run needs ffmpeg, a coordinator and speech-to-text; --start starts the coordinator with STT_CACHE=1.");
    return;
  }
  if (flag("start")) coordinator = await startCoordinator();
  await guard();
  const calls = limit > 0 ? Math.min(limit, list.length) : list.length;
  if (calls > 300 && !flag("yes")) {
    throw new Error(`${calls} speech-to-text calls are planned. Re-run with --yes if that is acceptable, or use --profile, --condition or --limit.`);
  }
  const records: RadioRecord[] = [];
  let done = 0;
  for (const plan of list.slice(0, calls)) {
    const sc = scs.get(plan.scenario);
    const step = sc?.steps.find((s) => s.id === plan.step);
    if (!sc || !step) {
      console.error(`skip ${plan.scenario}/${plan.step}: no scenario step`);
      continue;
    }
    const opened = await post("/api/sessions", { area: sc.area, name: `Radio ${plan.profile} ${plan.condition} ${plan.step}`, roster: [...new Set(sc.steps.map((s) => s.callsign))] });
    const code = (opened.data.mission as { code?: string } | undefined)?.code;
    if (!code) {
      console.error(`skip ${plan.scenario}/${plan.step}: could not open a mission`);
      continue;
    }
    // A stateful scenario is replayed in one mission: the steps before this clip set up its tracks
    // and position, from their clean audio, and are not scored. Only this clip gets the condition.
    const c = cs.get(`${sc.area}:${normText(step.text)}`);
    const prep = prepSteps(sc, step);
    let reply: Reply = {};
    try {
      for (const [i, p] of prep.entries()) {
        const pc = cs.get(`${sc.area}:${normText(p.text)}`);
        await placeUnit(code, sc.area, p, pc);
        const prepped = await sendClip(code, sc.area, p, i + 1, cleanAudio(plan.profile, sc.id, p.id));
        if (prepped.error) console.error(`prep ${plan.scenario}/${p.id}: ${prepped.error}`);
        // A question the scenario itself answers with `choose`: the command post taps it, so the
        // next step has the track or place the script expects. Only for preparation, never scored.
        if (!prepped.error && p.choose && prepped.resolution?.status === "ambiguous" && prepped.report_id) {
          const answer = await post("/api/answer", { session: code, report: prepped.report_id, choice: p.choose, by: "CP" });
          if (answer.status >= 300) console.error(`prep ${plan.scenario}/${p.id}: answer failed (${answer.status})`);
        }
      }
      await placeUnit(code, sc.area, step, c);
      reply = await sendClip(code, sc.area, step, prep.length + 1, plan.file);
    } catch (err) {
      reply = { error: err instanceof Error ? err.message : String(err) };
    }
    await fetch(`${base}/api/sessions/${code}`, { method: "DELETE" }).catch(() => undefined);
    const res = reply.resolution ?? {};
    const gotPoint = res.track?.placement?.pin ?? res.pin ?? (res.heading_to ? { lat: res.heading_to.lat, lon: res.heading_to.lon } : null);
    records.push({
      id: `${plan.profile}/${plan.condition}/${plan.scenario}/${plan.step}`,
      profile: plan.profile,
      condition: plan.condition,
      audio_sha256: createHash("sha256").update(readFileSync(plan.file)).digest("hex"),
      lang: step.lang,
      reference: step.text,
      hypothesis: reply.error ? "" : (reply.transcript ?? ""),
      expected: expectedFor(step, sc, c),
      got: {
        status: res.status ?? null,
        candidates: (res.candidates ?? []).map((c) => c.id),
        question: res.question ?? reply.held?.question ?? null,
        held: reply.held ?? null,
        feature_id: res.evidence?.feature_id ?? null,
        heading_to: res.heading_to?.id ?? null,
        relation: reply.intent?.relation ?? null,
        distance_m: reply.intent?.distance_m ?? null,
        direction: reply.intent?.direction ?? null,
        point: gotPoint,
        confidence: reply.intent?.confidence ?? null,
      },
    });
    done++;
    if (reply.error) console.error(`${plan.profile}/${plan.condition}/${plan.scenario}/${plan.step}: ${reply.error}`);
  }
  const outDir = join(root, "evals/results");
  mkdirSync(outDir, { recursive: true });
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
  const file = join(outDir, `radio-${profileArg}-${stamp}.jsonl`);
  writeFileSync(file, records.map((r) => JSON.stringify(r)).join("\n") + "\n");
  const s = summarise(records);
  console.log(`\n${done} clips scored; WER ${(100 * s.wer.rate).toFixed(1)}% (${s.wer.errors}/${s.wer.words} words); placement median ${s.placement.median_m.toFixed(1)} m, p90 ${s.placement.p90_m.toFixed(1)} m.`);
  for (const [profile, p] of Object.entries(s.profiles)) console.log(`  ${profile}: ${p.n} clips, WER ${(100 * p.wer.rate).toFixed(1)}%, median ${p.placement.median_m.toFixed(1)} m`);
  console.log("Risk/coverage:");
  for (const p of riskCoverage(records)) console.log(`  confidence >= ${p.threshold}: coverage ${(100 * p.coverage).toFixed(0)}%, risk ${(100 * p.risk).toFixed(0)}%, questions ${(100 * p.questions).toFixed(0)}%`);
  const report = file.replace(/\.jsonl$/, ".md");
  writeFileSync(report, buildReport(records, { at: new Date().toISOString(), base, stt: sttModel(), baseline, note: label }));
  console.log(`Saved ${relative(root, file)} and ${relative(root, report)}`);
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
