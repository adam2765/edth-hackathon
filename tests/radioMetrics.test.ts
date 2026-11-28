import { describe, expect, it } from "vitest";
import { bootstrapQuantile, candidateHit, fieldAccuracy, fieldResults, normalizeWer, outcomeCorrect, unexpectedQuestion, wrongExpectedQuestion, placement, riskCoverage, summarise, wordErrorRate, type RadioRecord } from "../lib/evals/radio";

function record(id: string, extra: Partial<RadioRecord> = {}): RadioRecord {
  return {
    id,
    profile: "analog",
    condition: "noise_10db",
    lang: "en",
    reference: "I'm at the station",
    hypothesis: "I'm at the station",
    expected: { feature_id: "node/1", point: { lat: 48.8, lon: 2.4 } },
    got: { status: "resolved", feature_id: "node/1", point: { lat: 48.8, lon: 2.4 }, confidence: 0.9 },
    ...extra,
  };
}

describe("word error rate", () => {
  it("normalises punctuation and number words before comparing", () => {
    expect(normalizeWer("I'm at the station.")).toBe("im at the station");
    expect(wordErrorRate("Триста метрів", "300 метрів").rate).toBe(0);
    expect(wordErrorRate("300 metres", "300 meters").errors).toBe(1);
  });

  it("counts substitutions, insertions and deletions", () => {
    expect(wordErrorRate("a b c", "a x c")).toEqual({ errors: 1, words: 3, rate: 1 / 3 });
    expect(wordErrorRate("a b", "a b c").errors).toBe(1);
    expect(wordErrorRate("a b c", "a c").errors).toBe(1);
  });
});

describe("fields and placement", () => {
  it("scores only the fields the case names", () => {
    const rows = [
      record("a"),
      record("b", { got: { status: "resolved", feature_id: "node/2", point: { lat: 48.8, lon: 2.401 } } }),
      record("c", { expected: { feature_id: "node/1" }, got: { status: "ambiguous" } }),
    ];
    const f = fieldAccuracy(rows);
    expect(f.place).toEqual({ correct: 1, total: 3 });
  });

  it("ignores a got field the case does not score, and accepts a resolved outcome with no named place", () => {
    const heading = record("heading", {
      expected: { status: "resolved", heading_to: "way/1" },
      got: { status: "resolved", feature_id: "way/1", heading_to: "way/1" },
    });
    expect(outcomeCorrect(heading)).toBe(true);
    expect(fieldResults(heading).place).toBe(true);
    const moved = record("moved", {
      expected: { status: "resolved" },
      got: { status: "resolved", point: { lat: 48.8, lon: 2.4 } },
    });
    expect(outcomeCorrect(moved)).toBe(true);
  });

  it("gives the median and p90 placement error in metres", () => {
    const rows = [
      record("a"),
      record("b", { got: { status: "resolved", feature_id: "node/1", point: { lat: 48.8, lon: 2.401 } } }),
    ];
    const p = placement(rows);
    expect(p.n).toBe(2);
    expect(p.median_m).toBeGreaterThan(0);
    expect(p.p90_m).toBeGreaterThanOrEqual(p.median_m);
  });
});

describe("expected questions", () => {
  it("accepts an expected ambiguous answer with the expected choice and rejects a missing call sign", () => {
    const ask = record("ask", {
      expected: { status: "ambiguous", choices: ["node/1"] },
      got: { status: "ambiguous", candidates: ["node/1", "node/2"], question: "Which?" },
    });
    expect(outcomeCorrect(ask)).toBe(true);
    expect(fieldAccuracy([ask]).place.total).toBe(0);
    const wrong = record("wrong", {
      expected: { status: "ambiguous", choices: ["node/1"] },
      got: { status: "ambiguous", candidates: ["node/2"] },
    });
    expect(outcomeCorrect(wrong)).toBe(false);
    const held = record("held", { expected: { status: "resolved", feature_id: "node/1" }, got: { status: null, held: { reason: "none", question: "No call sign heard." } } });
    expect(outcomeCorrect(held)).toBe(false);
    const unexpected = record("unexpected", { expected: { status: "resolved", feature_id: "node/1" }, got: { status: "ambiguous", candidates: [] } });
    expect(outcomeCorrect(unexpected)).toBe(false);
    expect(unexpectedQuestion(unexpected)).toBe(true);
    expect(wrongExpectedQuestion(wrong)).toBe(true);
  });
});

describe("candidate hit on a question", () => {
  it("says whether the expected place is among the asked candidates", () => {
    const hit = record("hit", {
      expected: { status: "resolved", feature_id: "node/1" },
      got: { status: "ambiguous", candidates: ["node/1", "node/2"], question: "Which?" },
    });
    expect(candidateHit(hit)).toBe(true);
    const miss = record("miss", {
      expected: { status: "resolved", feature_id: "node/1" },
      got: { status: "ambiguous", candidates: ["node/2"], question: "Which?" },
    });
    expect(candidateHit(miss)).toBe(false);
    const choice = record("choice", {
      expected: { status: "ambiguous", choices: ["node/1"] },
      got: { status: "ambiguous", candidates: ["node/1", "node/2"], question: "Which?" },
    });
    expect(candidateHit(choice)).toBe(true);
    expect(candidateHit(record("none", { got: { status: "resolved", feature_id: "node/1" } }))).toBeNull();
    expect(candidateHit(record("empty", { got: { status: "unresolved", candidates: [] } }))).toBeNull();
  });
});

describe("risk and coverage", () => {
  it("keeps questions separate from confident placements", () => {
    const rows = [
      record("a", { got: { status: "resolved", feature_id: "node/1", point: { lat: 48.8, lon: 2.4 }, confidence: 0.9 } }),
      record("b", { got: { status: "resolved", feature_id: "node/9", point: { lat: 48.9, lon: 2.5 }, confidence: 0.9 } }),
      record("c", { got: { status: "ambiguous", confidence: 0 } }),
      record("d", { got: { status: "unresolved", confidence: 0 } }),
    ];
    const at = riskCoverage(rows, [0.5])[0];
    expect(at.coverage).toBeCloseTo(0.5);
    expect(at.risk).toBeCloseTo(0.5);
    expect(at.questions).toBeCloseTo(0.5);
  });

  it("does not let a low-confidence placement enter the covered set", () => {
    const rows = [record("a", { got: { status: "resolved", feature_id: "node/1", point: { lat: 48.8, lon: 2.4 }, confidence: 0.2 } })];
    const at = riskCoverage(rows, [0.5])[0];
    expect(at.coverage).toBe(0);
    expect(at.questions).toBe(1);
  });
});

describe("bootstrap and summary", () => {
  it("is deterministic for the same seed", () => {
    const values = [1, 2, 3, 4, 5];
    expect(bootstrapQuantile(values, 0.5, 7)).toEqual(bootstrapQuantile(values, 0.5, 7));
  });

  it("splits by profile and language", () => {
    const rows = [record("a"), record("b", { lang: "fr", profile: "digital" })];
    const s = summarise(rows);
    expect(s.n).toBe(2);
    expect(s.profiles.analog.n).toBe(1);
    expect(s.profiles.digital.n).toBe(1);
    expect(s.languages.en.n).toBe(1);
    expect(s.languages.fr.n).toBe(1);
  });
});
