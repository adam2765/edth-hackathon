/**
 * Detail of the current pipeline's decisions on the 60 DEV negatives, by type.
 * No STT, no LLM: the name is cut from the template text and passed to the real resolver as a
 * minimal position intent (relation at, no category).
 *
 *   npx tsx scripts/analyse-negatives-dev.ts
 */
import { readFileSync, writeFileSync } from "node:fs";
import { AREAS, type AreaId } from "../lib/geo/areas";
import { loadGazetteer } from "../lib/geo/gazetteer";
import { resolveReport } from "../lib/geo/tracks";
import type { Intent } from "../lib/geo/types";

interface NegativeCase {
  id: string;
  split: string;
  area: AreaId;
  lang: string;
  name_lang: string | null;
  text: string;
  kind: string;
  negative_type: string | null;
}
interface ResolutionLike {
  status: string;
  candidates?: { id: string }[];
  evidence?: { feature_id?: string | null };
  heading_to?: { id: string };
}
interface Row {
  id: string;
  type: string;
  lang: string;
  text: string;
  name: string;
  status: string;
  placed: string | null;
  candidates: string[];
}

const now = Date.now();
const split = (JSON.parse(readFileSync("evals/improve-split.json", "utf8")) as { cases: NegativeCase[] }).cases;
const PREFIX = /^(?:I'm at|I'm in front of|I'm near|Je suis à|Je suis devant|Je suis près de|Я на|Я перед|Я біля)\s+(.+?)\.$/;
const languageOf = (c: NegativeCase) => (c.lang === "fr" || c.lang === "uk" ? c.lang : "en");

const rows: Row[] = [];
for (const c of split.filter((x) => x.split === "dev" && x.kind === "negative-text")) {
  const m = PREFIX.exec(c.text);
  const name = m ? m[1] : c.text;
  const intent: Intent = {
    kind: "position",
    landmark_text: name,
    landmark_name: name,
    landmark_name_lemma: name,
    landmark_category: null,
    relation: "at",
    distance_m: null,
    direction: null,
    language: languageOf(c),
    confidence: 0.95,
    subject: "self",
    track_ref: null,
    track_kind: null,
    track_count: null,
    track_text: null,
    track_heading: null,
  };
  let out: ResolutionLike;
  try {
    out = resolveReport({
      intent,
      transcript: c.text,
      lastPosition: null,
      now,
      gazetteer: loadGazetteer(c.area),
      areaCentre: AREAS[c.area].centre,
      tracks: [],
      observer: "EVAL",
    }) as unknown as ResolutionLike;
  } catch {
    out = { status: "unresolved", candidates: [] };
  }
  const gazetteer = loadGazetteer(c.area);
  const id = out.evidence?.feature_id ?? out.heading_to?.id ?? null;
  const placed = id ? gazetteer.find((f) => f.id === id)?.name ?? id : null;
  rows.push({
    id: c.id,
    type: c.negative_type ?? "other",
    lang: c.lang,
    text: c.text,
    name,
    status: out.status,
    placed,
    candidates: (out.candidates ?? []).map((x) => x.id),
  });
}

const types = ["close", "invented", "ambiguous"];
const summary = types.map((type) => {
  const list = rows.filter((r) => r.type === type);
  return {
    type,
    n: list.length,
    resolved: list.filter((r) => r.status === "resolved").length,
    ambiguous: list.filter((r) => r.status === "ambiguous").length,
    unresolved: list.filter((r) => r.status === "unresolved" || r.status === "error").length,
    resolved_names: list.filter((r) => r.status === "resolved").map((r) => ({ id: r.id, name: r.name, placed: r.placed })),
  };
});
const out = {
  at: new Date().toISOString(),
  note: "name cut from the template text and passed to the real resolver as a minimal position intent (relation at, no category); no LLM",
  n: rows.length,
  summary,
  rows,
};
writeFileSync("evals/results/improve-dev-2026-12-01-20-27-06-negatives-dev.json", JSON.stringify(out, null, 1) + "\n");
console.log(JSON.stringify(summary, null, 1));
