/**
 * Name matcher variants for the proper-name improvement experiment. Pure, no I/O.
 *
 * The app keeps the current matcher unless `NAME_MATCHER` is set:
 *   off (default), v0, v1, v2, v3.
 *
 * V0 normalises only; V1 adds character edit distance; V2 adds a language-specific phonetic
 * key; V3 accepts either V1 or V2 with a tighter rule for short names. Exact matches always score
 * 1, so a fuzzy match never replaces an exact one.
 */
import type { GazetteerFeature } from "./types";

export type MatcherMode = "off" | "v0" | "v1" | "v2" | "v3";
export type MatcherLang = "en" | "fr" | "uk";

export interface MatcherOptions {
  /** V1: maximum share of the name length that may be edited (0.10-0.35). */
  threshold?: number;
  /** V2: maximum edit distance between two phonetic keys. */
  phoneticDistance?: number;
  /** V3: a name shorter than this needs an exact key or a very small edit distance. */
  shortNameLength?: number;
}

export interface MatcherHit {
  feature: GazetteerFeature;
  matched_name: string;
  score: number;
  exact: boolean;
  /** V1 normalised character distance, when computed. */
  distance: number | null;
  /** V2 smallest key distance, when computed. */
  key_distance: number | null;
}

/** Case, accents, typographic apostrophes, punctuation and hyphens folded to spaces. */
export function normalizeName(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[’'`´]/g, "'")
    .replace(/[^\p{L}\p{N}']+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

/** Normalised name without spaces or apostrophes, for character comparison. */
export function compactName(s: string): string {
  return normalizeName(s).replace(/[^\p{L}\p{N}]/gu, "");
}

export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  const m = a.length;
  const n = b.length;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[n];
}

/** A Soundex-like English key: first letter, then consonant classes. */
export function englishKey(s: string): string {
  const t = compactName(s).toUpperCase().replace(/[^A-Z]/g, "");
  if (!t) return "";
  const map: Record<string, string> = {
    B: "1", F: "1", P: "1", V: "1",
    C: "2", G: "2", J: "2", K: "2", Q: "2", S: "2", X: "2", Z: "2",
    D: "3", T: "3",
    L: "4",
    M: "5", N: "5",
    R: "6",
  };
  let out = t[0];
  let prev = map[t[0]] ?? "";
  for (let i = 1; i < t.length; i++) {
    const code = map[t[i]] ?? "";
    if (code && code !== prev) out += code;
    if (t[i] !== "H" && t[i] !== "W") prev = code;
  }
  return out;
}

/** French reduction: ph -> f, silent endings, repeated letters, a consonant skeleton. */
export function frenchKey(s: string): string {
  let t = compactName(s).replace(/[^a-z]/g, "");
  if (!t) return "";
  t = t
    .replace(/ph/g, "f")
    .replace(/qu/g, "k")
    .replace(/ch/g, "s")
    .replace(/c([eiy])/g, "s$1")
    .replace(/g([eiy])/g, "j$1")
    .replace(/eau/g, "o")
    .replace(/au/g, "o")
    .replace(/ou/g, "u")
    .replace(/oi/g, "wa")
    .replace(/ai/g, "e")
    .replace(/ei/g, "e")
    .replace(/y/g, "i");
  t = t.replace(/(.)\1+/g, "$1");
  while (/[estxdpz]$/.test(t)) t = t.slice(0, -1);
  const map: Record<string, string> = { b: "p", v: "f", d: "t", g: "k", z: "s", j: "s", q: "k", c: "k" };
  return t.split("").map((c) => map[c] ?? c).join("");
}

/** Ukrainian consonant skeleton after case folding and apostrophe removal. */
export function ukrainianKey(s: string): string {
  let t = compactName(s).replace(/ґ/g, "г");
  t = t.replace(/[аеєиіїоуюя]/g, "").replace(/[aeiouy]/g, "");
  t = t.replace(/(.)\1+/g, "$1");
  return t;
}

export function phoneticKey(s: string, lang: MatcherLang): string {
  if (lang === "fr") return frenchKey(s);
  if (lang === "uk") return ukrainianKey(s);
  return englishKey(s);
}

function bestForFeature(query: string, feature: GazetteerFeature, lang: MatcherLang, nameLang: MatcherLang, mode: MatcherMode, opts: MatcherOptions): MatcherHit | null {
  const q = compactName(query);
  if (!q) return null;
  let best: MatcherHit | null = null;
  for (const raw of feature.names.length ? feature.names : [feature.name]) {
    const n = compactName(raw);
    if (!n) continue;
    const exact = q === n;
    let score = exact ? 1 : 0;
    let distance: number | null = null;
    let keyDistance: number | null = null;

    if (!exact && (mode === "v1" || mode === "v3")) {
      const edits = levenshtein(q, n);
      const maxEdits = Math.max(1, Math.round((opts.threshold ?? 0.25) * Math.max(q.length, n.length)));
      distance = edits / Math.max(q.length, n.length);
      if (edits > 0 && edits <= maxEdits) score = 0.8;
    }

    if (!exact && (mode === "v2" || mode === "v3")) {
      const pairs: [MatcherLang, MatcherLang][] = [[lang, lang], [nameLang, nameLang]];
      for (const [ql, nl] of pairs) {
        const qk = phoneticKey(query, ql);
        const nk = phoneticKey(raw, nl);
        if (qk.length < 2 || nk.length < 2) continue;
        const kd = levenshtein(qk, nk);
        if (keyDistance == null || kd < keyDistance) keyDistance = kd;
        if (kd <= (opts.phoneticDistance ?? 1)) score = Math.max(score, 0.75);
      }
    }

    if (!exact && mode === "v3" && n.length < (opts.shortNameLength ?? 6)) {
      // Short names produce more accidental keys: require the key itself or a very small edit.
      if (!(keyDistance === 0 || (distance != null && distance <= 0.15))) score = 0;
    }

    if (score <= 0) continue;
    const hit: MatcherHit = { feature, matched_name: raw, score, exact, distance, key_distance: keyDistance };
    if (!best || hit.score > best.score || (hit.score === best.score && hit.exact && !best.exact)) best = hit;
  }
  return best;
}

/** All features with a positive score, best first. One hit per feature. */
export function matchNames(
  query: string,
  features: GazetteerFeature[],
  lang: MatcherLang,
  nameLang: MatcherLang,
  mode: Exclude<MatcherMode, "off">,
  opts: MatcherOptions = {},
): MatcherHit[] {
  const out: MatcherHit[] = [];
  for (const feature of features) {
    const hit = bestForFeature(query, feature, lang, nameLang, mode, opts);
    if (hit) out.push(hit);
  }
  return out.sort((a, b) => b.score - a.score || Number(b.exact) - Number(a.exact));
}

export interface MatcherContext {
  mode: MatcherMode;
  lang?: MatcherLang;
  nameLang?: MatcherLang;
  threshold?: number;
  phoneticDistance?: number;
  shortNameLength?: number;
}

let context: MatcherContext | null = null;
/** Offline evaluators set this per row; the app leaves it null and uses NAME_MATCHER. */
export function setMatcherContext(c: MatcherContext | null): void {
  context = c;
}
export function matcherContext(): MatcherContext | null {
  return context;
}

/** The mode selected by NAME_MATCHER, off when unset or unknown. */
export function matcherModeFromEnv(): MatcherMode {
  const v = (process.env.NAME_MATCHER ?? "").toLowerCase();
  return v === "v0" || v === "v1" || v === "v2" || v === "v3" ? v : "off";
}
