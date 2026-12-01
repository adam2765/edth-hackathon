/**
 * Build the Step 1a corpus: statements, synthetic audio, DEV/TEST split. No STT, no LLM.
 *
 *   npx tsx scripts/build-improve-corpus.ts
 */
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import * as ort from "onnxruntime-web";
import { writeWav16 } from "../lib/evals/degradation";
import { prepareUkrainian, toIds } from "../lib/tts/ukrainianText";

async function main() {
const root = process.cwd();
const outRoot = join(root, ".data/radio/improve");
const baseline = "evals/results/radio-analog-2026-11-28-22-06-37.jsonl";
const baselineHash = createHash("sha256").update(readFileSync(join(root, baseline))).digest("hex").toUpperCase();
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

type Feature = {
  id: string;
  name: string;
  names?: string[];
  category: string;
  lat: number;
  lon: number;
};
type Case = {
  id: string;
  split: "dev" | "test";
  kind: "existing-audio" | "generated-named" | "no-target-text" | "negative-text";
  area: "vincennes" | "kyiv" | "izium";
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
  intent_expect?: Record<string, unknown> | null;
};

function loadJson<T>(path: string): T {
  return JSON.parse(readFileSync(join(root, path), "utf8")) as T;
}
const norm = (s: string) =>
  s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

const gazetteers = {
  vincennes: loadJson<{ features: Feature[] }>("data/gazetteer.vincennes.json").features,
  kyiv: loadJson<{ features: Feature[] }>("data/gazetteer.kyiv.json").features,
  izium: loadJson<{ features: Feature[] }>("data/gazetteer.izium.json").features,
};
const areaLang = { vincennes: "fr", kyiv: "uk", izium: "uk" } as const;
const CATEGORIES = new Set([
  "metro_station", "town_hall", "church", "hospital", "pharmacy", "hotel",
  "school", "park", "castle", "cemetery", "police", "fuel", "stop", "bridge", "water",
]);

interface ScenarioStep {
  id: string;
  lang: string;
  text: string;
  expect?: { feature_id?: string; heading_to?: string; status?: string; relation?: string };
  choose?: string;
}
interface Scenario {
  id: string;
  area: "vincennes" | "kyiv" | "izium";
  steps: ScenarioStep[];
}
const scenarios = readdirSync(join(root, "scenarios"))
  .filter((f) => f.endsWith(".json"))
  .flatMap((file) => {
    const sc = loadJson<Scenario>(`scenarios/${file}`);
    return sc.steps.map((step) => ({ sc, step }));
  });

const existing: Case[] = [];
const existingFeatures = new Set<string>();
for (const { sc, step } of scenarios) {
  const target = step.expect?.feature_id ?? step.expect?.heading_to ?? step.choose ?? null;
  const id = `existing/${sc.id}/${step.id}`;
  const audio = `.data/radio/degraded/analog/clean/${sc.id}/${step.id}.wav`;
  if (!existsSync(join(root, audio))) throw new Error(`missing ${audio}`);
  if (target) existingFeatures.add(target);
  existing.push({
    id, split: "dev", kind: "existing-audio", area: sc.area, lang: step.lang,
    name_lang: areaLang[sc.area], text: step.text, target_feature: target,
    relation: step.expect?.relation ?? null,
    expected: step.expect?.status ?? "resolved", negative_type: null,
    source: `scenarios/${sc.id}.json`, engine: "macOS say (existing)",
    voice: "existing scenario voice", audio, audio_sha256: sha(readFileSync(join(root, audio)) as unknown as string),
    case_id: null,
  });
}

const uniqueName = new Map<string, number>();
for (const area of Object.keys(gazetteers) as (keyof typeof gazetteers)[]) {
  for (const f of gazetteers[area]) {
    if (!f.name) continue;
    const k = `${area}:${norm(f.name)}`;
    uniqueName.set(k, (uniqueName.get(k) ?? 0) + 1);
  }
}
function candidates(area: keyof typeof gazetteers): Feature[] {
  return gazetteers[area]
    .filter((f) => f.name && CATEGORIES.has(f.category) && uniqueName.get(`${area}:${norm(f.name)}`) === 1)
    .filter((f) => !existingFeatures.has(f.id))
    .filter((f) => !usedFeatures.has(f.id))
    .filter((f) => f.name.length >= 3 && f.name.length <= 40)
    .filter((f) => area === "vincennes" || prepareUkrainian(f.name).unsupported.length === 0)
    .sort((a, b) => sha(`${area}:${a.id}`).localeCompare(sha(`${area}:${b.id}`)));
}

const quotas = {
  dev: { vincennes: 13, kyiv: 13, izium: 13 },
  test: { vincennes: 20, kyiv: 20, izium: 20 },
};
const generated: Case[] = [];
const usedFeatures = new Set(existingFeatures);
const template = (lang: string, name: string, index: number) => {
  const t = index % 3;
  if (lang === "en") return [`I'm at ${name}.`, `I'm in front of ${name}.`, `I'm near ${name}.`][t];
  if (lang === "fr") return [`Je suis à ${name}.`, `Je suis devant ${name}.`, `Je suis près de ${name}.`][t];
  return [`Я на ${name}.`, `Я перед ${name}.`, `Я біля ${name}.`][t];
};
const relation = ["at", "in_front_of", "near"] as const;
const voices = {
  en: ["Microsoft Zira Desktop", "Microsoft David Desktop"],
  fr: ["Microsoft Hortense Desktop"],
  uk: ["tetiana", "lada", "mykyta"],
};
const voiceIndex = { en: 0, fr: 0, uk: 0 };

for (const split of ["dev", "test"] as const) {
  let index = 0;
  for (const area of ["vincennes", "kyiv", "izium"] as const) {
    const take = quotas[split][area];
    const pool = candidates(area).slice(0, take);
    if (pool.length < take) throw new Error(`not enough places for ${split}/${area}: ${pool.length}/${take}`);
    for (const f of pool) {
      usedFeatures.add(f.id);
      const extraCases = split === "dev" ? 8 : 12;
      const cases = index < extraCases ? 2 : 1;
      for (let extra = 0; extra < cases; extra++) {
        const lang = area === "vincennes" ? (index % 2 === 0 ? "en" : "fr") : "uk";
        const vi = voiceIndex[lang as keyof typeof voiceIndex]++;
        const voice = voices[lang as keyof typeof voices][vi % voices[lang as keyof typeof voices].length];
        const id = `gen-${split}-${area}-${index}-${extra}`;
        const text = template(lang, f.name, index + extra);
        generated.push({
          id, split, kind: "generated-named", area, lang, name_lang: areaLang[area], text,
          target_feature: f.id, relation: relation[(index + extra) % 3],
          expected: "resolved", negative_type: null, source: `data/gazetteer.${area}.json`,
          engine: lang === "uk" ? "piper" : "Windows SAPI",
          voice: lang === "uk" ? `piper:uk_UA-ukrainian_tts-medium:${voice}` : voice,
          audio: `.data/radio/improve/clean/${split}/${id}.wav`, audio_sha256: null,
          case_id: null,
        });
      }
      index++;
    }
  }
}

// No-target text cases, from extraction.cases.json, split by id hash.
interface ExtractionCase {
  id: string;
  area: "vincennes" | "kyiv" | "izium";
  text: string;
  expect?: { language?: string };
  outcome?: { feature_id?: string | string[]; heading_to?: string | string[] };
  choose?: string;
}
const extraction = loadJson<{ cases: ExtractionCase[] }>("evals/extraction.cases.json").cases;
const noTargetCases = extraction
  .filter((c) => {
    const o = c.outcome ?? {};
    return !o.feature_id && !o.heading_to && !c.choose;
  })
  .sort((a, b) => sha(a.id).localeCompare(sha(b.id)));
if (noTargetCases.length !== 71) throw new Error(`expected 71 no-target cases, got ${noTargetCases.length}`);
const noTarget: Case[] = noTargetCases.map((c, i) => ({
  id: `text-${i < 36 ? "dev" : "test"}-${c.id}`,
  split: i < 36 ? "dev" : "test",
  kind: "no-target-text", area: c.area, lang: c.expect?.language ?? "en", name_lang: null,
  text: c.text, target_feature: null, relation: null, expected: "not_placement",
  negative_type: null, source: "evals/extraction.cases.json", engine: null, voice: null,
  audio: null, audio_sha256: null, case_id: c.id, intent_expect: c.expect ?? null,
}));

// Negative text cases: 20 close, 20 invented, 20 ambiguous per split.
const invented = ["Vardelune", "Mirovsk", "Zaltara", "Brenoria", "Kelmira", "Ostravia", "Peltara", "Yurivsk", "Dalmira", "Nerivka", "Solmara", "Tarnivsk", "Velmira", "Krasnovka", "Berezan", "Lypivka", "Morozhne", "Sarnivka", "Tulchyn", "Zborivka"];
const negative: Case[] = [];
for (const split of ["dev", "test"] as const) {
  for (let i = 0; i < 60; i++) {
    const area = (["vincennes", "kyiv", "izium"] as const)[i % 3];
    const lang = area === "vincennes" ? (i % 2 === 0 ? "en" : "fr") : "uk";
    let text: string;
    let type: string;
    if (i < 20) {
      type = "close";
      const f = candidates(area)[(i * 7 + (split === "test" ? 3 : 1)) % candidates(area).length];
      const bad = f.name.slice(0, -1) + (f.name.endsWith("a") ? "o" : "a");
      text = template(lang, bad, i);
    } else if (i < 40) {
      type = "invented";
      text = template(lang, invented[(i + (split === "test" ? 10 : 0)) % invented.length], i);
    } else {
      type = "ambiguous";
      const name = area === "vincennes" ? (lang === "en" ? "the church" : "l'église") : "церкви";
      text = template(lang, name, i);
    }
    negative.push({
      id: `neg-${split}-${i}`, split, kind: "negative-text", area, lang,
      name_lang: areaLang[area], text, target_feature: null, relation: null,
      expected: "question_or_unresolved", negative_type: type,
      source: "generated negative", engine: null, voice: null, audio: null,
      audio_sha256: null, case_id: null,
    });
  }
}

const all = [...existing, ...generated, ...noTarget, ...negative];
for (const c of all) if (c.split !== "dev" && c.split !== "test") throw new Error(c.id);

// Text/feature overlap.
const targets = (split: "dev" | "test") => new Set(all.filter((c) => c.split === split && c.target_feature).map((c) => c.target_feature!));
const devT = targets("dev");
const testT = targets("test");
const overlap = [...devT].filter((f) => testT.has(f));
if (overlap.length) throw new Error(`feature overlap: ${overlap.join(", ")}`);
const devPlaces = new Set(all.filter((c) => c.split === "dev" && c.target_feature).map((c) => c.target_feature));
const testPlaces = new Set(all.filter((c) => c.split === "test" && c.target_feature).map((c) => c.target_feature));
if (devPlaces.size < 60 || testPlaces.size < 60) throw new Error(`not enough places: ${devPlaces.size}/${testPlaces.size}`);

// Generate SAPI audio.
const sapiJobs = generated.filter((c) => c.engine === "Windows SAPI").map((c) => ({ path: join(root, c.audio!), text: c.text, voice: c.voice! }));
const sapiJson = join(outRoot, "sapi-jobs.json");
mkdirSync(outRoot, { recursive: true });
writeFileSync(sapiJson, JSON.stringify(sapiJobs, null, 1), "utf8");
const ps = join(outRoot, "sapi.ps1");
writeFileSync(ps, `Add-Type -AssemblyName System.Speech
$jobs = Get-Content -Raw -Encoding UTF8 '.data/radio/improve/sapi-jobs.json' | ConvertFrom-Json
$s = New-Object System.Speech.Synthesis.SpeechSynthesizer
$fmt = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
foreach ($j in $jobs) {
  $dir = Split-Path -Parent $j.path
  if (!(Test-Path $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
  $s.SelectVoice($j.voice)
  $s.SetOutputToWaveFile($j.path, $fmt)
  $s.Speak($j.text)
  $s.SetOutputToNull()
}
$s.Dispose()
`, "utf8");
const run = spawnSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", ps], { encoding: "utf8" });
if (run.status !== 0) throw new Error(run.stderr || run.stdout);

// Generate Ukrainian Piper audio.
ort.env.wasm.wasmPaths = pathToFileURL(join(root, "node_modules/onnxruntime-web/dist/")).href;
ort.env.wasm.numThreads = 1;
const session = await ort.InferenceSession.create(join(root, "public/tts/uk_UA-ukrainian_tts-medium.onnx"));
const voiceManifest = loadJson<{
  sampleRate: number;
  speakers: Record<string, number>;
  scales: { noise: number; length: number; noiseW: number };
}>("lib/tts/voiceManifest.json");
for (const c of generated.filter((x) => x.engine === "piper")) {
  const { sentences, unsupported } = prepareUkrainian(c.text);
  if (unsupported.length) throw new Error(`${c.id}: unsupported ${unsupported.join("")}`);
  const speaker = c.voice!.split(":").pop()!;
  const sid = voiceManifest.speakers[speaker];
  const parts: Float32Array[] = [];
  for (const sentence of sentences) {
    const ids = toIds(sentence);
    const out = await session.run({
      input: new ort.Tensor("int64", BigInt64Array.from(ids, BigInt), [1, ids.length]),
      input_lengths: new ort.Tensor("int64", BigInt64Array.of(BigInt(ids.length)), [1]),
      scales: new ort.Tensor("float32", Float32Array.of(voiceManifest.scales.noise, voiceManifest.scales.length, voiceManifest.scales.noiseW), [3]),
      sid: new ort.Tensor("int64", BigInt64Array.of(BigInt(sid)), [1]),
    });
    const raw = Float32Array.from(out.output.data as Float32Array);
    let peak = 0; for (const x of raw) peak = Math.max(peak, Math.abs(x));
    const gain = peak > 1e-8 ? 0.95 / peak : 0;
    parts.push(raw.map((x) => x * gain));
    parts.push(new Float32Array(Math.round(voiceManifest.sampleRate * 0.3)));
  }
  const samples = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0; for (const p of parts) { samples.set(p, at); at += p.length; }
  const file = join(root, c.audio!);
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, writeWav16({ sampleRate: voiceManifest.sampleRate, samples }));
}

for (const c of all) {
  if (c.audio) c.audio_sha256 = sha(readFileSync(join(root, c.audio)) as unknown as string);
}

const ids = (split: "dev" | "test", kind?: string) =>
  all.filter((c) => c.split === split && (!kind || c.kind === kind)).map((c) => c.id).sort();
const voiceCounts = (split: "dev" | "test") => {
  const out: Record<string, number> = {};
  for (const c of all.filter((x) => x.split === split && x.voice)) {
    const voice = c.voice!;
    out[voice] = (out[voice] ?? 0) + 1;
  }
  return out;
};
const counts = (split: "dev" | "test") => ({
  named_places: new Set(all.filter((c) => c.split === split && c.target_feature).map((c) => c.target_feature)).size,
  named_cases: all.filter((c) => c.split === split && c.target_feature && (c.kind === "existing-audio" || c.kind === "generated-named")).length,
  existing_audio: all.filter((c) => c.split === split && c.kind === "existing-audio").length,
  no_target_cases: all.filter((c) => c.split === split && (c.kind === "no-target-text" || (c.kind === "existing-audio" && !c.target_feature))).length,
  negatives: all.filter((c) => c.split === split && c.kind === "negative-text").length,
});
const split = {
  built_at: new Date().toISOString(),
  baseline: { file: baseline, sha256: baselineHash },
  noise_seeds: { dev: [20261128, 20261129], test: [20261201, 20261202, 20261203] },
  counts: { dev: counts("dev"), test: counts("test") },
  feature_overlap: overlap.length,
  feature_overlap_places: overlap.length,
  feature_overlap_cases: all.filter((c) => c.target_feature && devT.has(c.target_feature) && testT.has(c.target_feature)).length,
  voices: { dev: voiceCounts("dev"), test: voiceCounts("test") },
  hashes: {
    dev: sha(ids("dev").join("\n")),
    test: sha(ids("test").join("\n")),
    negatives_dev: sha(ids("dev", "negative-text").join("\n")),
    negatives_test: sha(ids("test", "negative-text").join("\n")),
  },
  cases: all,
};
writeFileSync(join(root, "evals/improve-split.json"), JSON.stringify(split, null, 1) + "\n", "utf8");
console.log(JSON.stringify({ counts: split.counts, overlap: split.feature_overlap, voices: split.voices, hashes: split.hashes }, null, 1));
}

main().catch((err) => { console.error(err); process.exit(1); });
