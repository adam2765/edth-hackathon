import { describe, expect, it } from "vitest";
import { buildReport, compareText, mcnemarExact, overlap, pairedComparison, SYNTHETIC_NOTE } from "../lib/evals/radioReport";
import type { RadioRecord } from "../lib/evals/radio";

function row(id: string, profile: string, condition: string, correct: boolean): RadioRecord {
  return {
    id,
    profile,
    condition,
    lang: "en",
    reference: "I'm at the station",
    hypothesis: correct ? "I'm at the station" : "I am nowhere",
    expected: { feature_id: "node/1", point: { lat: 48.8, lon: 2.4 } },
    got: correct
      ? { status: "resolved", feature_id: "node/1", point: { lat: 48.8, lon: 2.4 }, confidence: 0.9 }
      : { status: "resolved", feature_id: "node/9", point: { lat: 48.9, lon: 2.5 }, confidence: 0.9 },
  };
}

describe("radio report", () => {
  it("names the synthetic clips in the header", () => {
    expect(SYNTHETIC_NOTE).toContain("synthetic macOS voices");
    expect(SYNTHETIC_NOTE).toContain("not its performance on real radio speech");
  });

  it("shows n for every group", () => {
    const md = buildReport([
      row("a", "analog", "clean", true),
      row("b", "analog", "clean", false),
      row("c", "digital", "clean", true),
      row("d", "digital", "clean", false),
    ], { at: "2026-11-28" });
    expect(md).toContain("| analog / clean | 2 |");
    expect(md).toContain("| digital / clean | 2 |");
    expect(md).toContain("n = 2");
  });

  it("only names a difference when the intervals do not overlap", () => {
    expect(overlap({ lo: 0.1, hi: 0.3 }, { lo: 0.2, hi: 0.4 })).toBe(true);
    expect(compareText("a", { lo: 0.1, hi: 0.2 }, "b", { lo: 0.2, hi: 0.3 }, 10, 12)).toContain("not distinguishable with n = 10 and 12 clips");
    expect(compareText("a", { lo: 0, hi: 0 }, "b", { lo: 1, hi: 1 }, 10, 12)).toContain("higher than");
  });

  it("shows raw values and no interval below five clips", () => {
    const four = buildReport(Array.from({ length: 4 }, (_, i) => row(`a${i}`, "analog", "clean", true)), { at: "2026-11-28" });
    expect(four).toContain("n trop petit pour un intervalle");
    expect(four).not.toMatch(/\d+% \[/);
    const five = buildReport(Array.from({ length: 5 }, (_, i) => row(`b${i}`, "analog", "clean", true)), { at: "2026-11-28" });
    expect(five).toContain("% [");
  });

  it("never turns an overlap or a small group into no difference", () => {
    const four = buildReport(Array.from({ length: 4 }, (_, i) => row(`a${i}`, "analog", "clean", true)), { at: "2026-11-28" });
    expect(compareText("a", { lo: Number.NaN, hi: Number.NaN }, "b", { lo: Number.NaN, hi: Number.NaN }, 4, 4)).toContain("not distinguishable");
    for (const text of [four, compareText("a", { lo: 0.1, hi: 0.2 }, "b", { lo: 0.15, hi: 0.3 }, 10, 10)]) {
      expect(text.toLowerCase()).not.toContain("no difference");
      expect(text.toLowerCase()).not.toContain("equivalent");
      expect(text.toLowerCase()).not.toContain("pas de diff?rence");
      expect(text.toLowerCase()).not.toContain("?quivalent");
    }
  });

  it("keeps identical groups as not distinguishable", () => {
    const md = buildReport(
      [
        ...Array.from({ length: 5 }, (_, i) => row(`a${i}`, "analog", "clean", true)),
        ...Array.from({ length: 5 }, (_, i) => row(`b${i}`, "digital", "clean", true)),
      ],
      { at: "2026-11-28" },
    );
    expect(md).toContain("not distinguishable with n = 5 and 5 clips");
  });

  it("shows the candidate hit rate separately from placement", () => {
    const asked = row("analog/noise_0db/a", "analog", "noise_0db", false);
    asked.expected = { status: "resolved", feature_id: "node/1" };
    asked.got = { status: "ambiguous", candidates: ["node/1", "node/2"], question: "Which?" };
    const md = buildReport([asked], { at: "2026-11-28" });
    expect(md).toContain("candidate hit");
    expect(md).toContain("100% (1)");
  });

  it("puts a run label in the header", () => {
    const md = buildReport([row("a", "analog", "clean", true)], { at: "2026-11-28", note: "Noise draw 2" });
    expect(md).toContain("Noise draw 2");
  });

  it("names the speech-to-text model in the header", () => {
    const md = buildReport([row("a", "analog", "clean", true)], { at: "2026-11-28", stt: "mistral:test-stt" });
    expect(md).toContain("Speech-to-text model: `mistral:test-stt`.");
  });

  it("scores degraded groups only on clips correct in clean, and lists clean failures", () => {
    const cleanOk = row("analog/clean/v1", "analog", "clean", true);
    const cleanBad = row("analog/clean/v2", "analog", "clean", false);
    const degradedOk = row("analog/noise_10db/v1", "analog", "noise_10db", true);
    const degradedBad = row("analog/noise_10db/v2", "analog", "noise_10db", true);
    const md = buildReport([cleanOk, cleanBad, degradedOk, degradedBad], { at: "2026-11-28" });
    expect(md).toContain("| analog / noise_10db | 1 |");
    expect(md).toContain("## Clips failing clean");
    expect(md).toContain("| v2 |");
    expect(md).toContain("not scored in degraded groups");
  });

  it("counts byte-identical clips once in a deterministic condition", () => {
    const a = row("analog/clean/a", "analog", "clean", true);
    const b = row("analog/clean/b", "analog", "clean", true);
    a.audio_sha256 = "same";
    b.audio_sha256 = "same";
    const md = buildReport([a, b], { at: "2026-11-28" });
    expect(md).toContain("| analog / clean | 1 |");
    expect(pairedComparison([a, b], [a, b])?.n).toBe(1);
  });

  it("lists the clips that change from clean and says the p-values are uncorrected", () => {
    const clean = Array.from({ length: 3 }, (_, i) => row(`analog/clean/p${i}`, "analog", "clean", true));
    const changed = row("analog/noise_0db/p0", "analog", "noise_0db", false);
    const md = buildReport([...clean, changed], { at: "2026-11-28" });
    expect(md).toContain("p-values are not corrected");
    expect(md).toContain("## Clips changing from clean");
    expect(md).toContain("| noise_0db | p0 | correct → wrong |");
  });

  it("compares the same clips by exact McNemar and a paired WER bootstrap", () => {
    expect(mcnemarExact(7, 0)).toBeCloseTo(0.015625, 6);
    const clean = Array.from({ length: 8 }, (_, i) => row(`analog/clean/p${i}`, "analog", "clean", true));
    const degraded = Array.from({ length: 8 }, (_, i) => row(`analog/noise_0db/p${i}`, "analog", "noise_0db", i !== 7));
    const pc = pairedComparison(clean, degraded);
    expect(pc).toMatchObject({ n: 8, correctToWrong: 1, wrongToCorrect: 0, bothCorrect: 7, bothWrong: 0 });
    expect(pc?.p).toBeCloseTo(1, 6);
    expect(pc?.delta).toBeGreaterThan(0);
    const report = buildReport([...clean, ...degraded], { at: "2026-11-28" });
    expect(report).toContain("| analog/clean vs analog/noise_0db | 8 | 1 | 0 | 7 | 0 |");
  });

  it("pairs a digital condition with the analog clean baseline", () => {
    const baseline = Array.from({ length: 3 }, (_, i) => row(`analog/clean/p${i}`, "analog", "clean", true));
    const digital = Array.from({ length: 3 }, (_, i) => row(`digital/noise_0db/p${i}`, "digital", "noise_0db", i !== 0));
    const md = buildReport(digital, { at: "2026-11-28", baseline });
    expect(md).toContain("| analog/clean vs digital/noise_0db | 3 | 1 | 0 |");
  });

  it("uses a separate clean baseline when the run has only degraded clips", () => {
    const baseline = [row("analog/clean/v1", "analog", "clean", true), row("analog/clean/v2", "analog", "clean", false)];
    const md = buildReport(
      [row("digital/with_opus6k/noise_10db/v1", "digital", "with_opus6k/noise_10db", false)],
      { at: "2026-11-28", baseline },
    );
    expect(md).toContain("| analog / clean | 2 |");
    expect(md).toContain("| digital / with_opus6k/noise_10db | 1 |");
  });
});
