import { describe, expect, it } from "vitest";
import type { Category, GazetteerFeature } from "../lib/geo/types";
import {
  compactName,
  englishKey,
  frenchKey,
  matchNames,
  normalizeName,
  phoneticKey,
  ukrainianKey,
} from "../lib/geo/nameMatcher";

const feature = (id: string, name: string, category: Category = "other", names = [name]): GazetteerFeature => ({
  id,
  name,
  names,
  category,
  lat: 0,
  lon: 0,
  osm_type: "node",
  osm_id: 1,
});

const features = [
  feature("pharmacie-heinz", "Pharmacie Heinz", "pharmacy"),
  feature("eglise-notre-dame", "Église Notre-Dame", "church"),
  feature("avenue-de-nogent", "Avenue de Nogent", "street"),
  feature("gala", "Гала", "other"),
  feature("offenbach", "Collège Offenbach", "school"),
];

describe("name normalisation", () => {
  it("folds case, accents, typographic apostrophes, punctuation and hyphens", () => {
    expect(normalizeName("  École  élémentaire « Maryse » Hilsz. ")).toBe("ecole elementaire maryse hilsz");
    expect(normalizeName("Raspail - République")).toBe("raspail republique");
    expect(compactName("Пам’ятник")).toBe("памятник");
    expect(compactName("Raspail - République")).toBe("raspailrepublique");
  });
});

describe("V0 normalisation only", () => {
  it("matches the same name after folding", () => {
    const hits = matchNames("pharmacie heinz", features, "fr", "fr", "v0");
    expect(hits[0]?.feature.id).toBe("pharmacie-heinz");
    expect(hits[0]?.score).toBe(1);
  });

  it("does not accept a missing letter", () => {
    const hits = matchNames("Pharmacie Hein", features, "fr", "fr", "v0");
    expect(hits.some((h) => h.feature.id === "pharmacie-heinz")).toBe(false);
  });
});

describe("V1 folded edit distance", () => {
  it("accepts a one-letter loss on a long name", () => {
    const hits = matchNames("Pharmacie Hein", features, "fr", "fr", "v1", { threshold: 0.25 });
    expect(hits[0]?.feature.id).toBe("pharmacie-heinz");
    expect(hits[0]?.score).toBeLessThan(1);
  });

  it("keeps the exact match ahead of a fuzzy one", () => {
    const hits = matchNames("Pharmacie Heinz", features, "fr", "fr", "v1", { threshold: 0.35 });
    expect(hits[0]?.exact).toBe(true);
    expect(hits[0]?.score).toBe(1);
  });
});

describe("V2 phonetic keys", () => {
  it("reduces French ph and silent endings", () => {
    expect(frenchKey("Pharmacie")).toBe(frenchKey("Farmacie"));
    expect(frenchKey("Vincennes")).toBe(frenchKey("Vincenne"));
  });

  it("reduces English double consonants", () => {
    expect(englishKey("Offenbach")).toBe(englishKey("Ofenbach"));
  });

  it("keeps a Ukrainian consonant skeleton", () => {
    expect(ukrainianKey("Гала")).toBe("гл");
    expect(ukrainianKey("Галла")).toBe("гл");
  });

  it("matches a French name written with ph or f", () => {
    const hits = matchNames("Farmacie Heinz", features, "fr", "fr", "v2", { phoneticDistance: 0 });
    expect(hits[0]?.feature.id).toBe("pharmacie-heinz");
  });

  it("matches a Ukrainian name with one key edit", () => {
    const hits = matchNames("Кала", features, "uk", "uk", "v2", { phoneticDistance: 1 });
    expect(hits[0]?.feature.id).toBe("gala");
  });
});

describe("V3 combined and short names", () => {
  it("rejects a one-key-edit short name", () => {
    const hits = matchNames("Кала", features, "uk", "uk", "v3", { phoneticDistance: 1, threshold: 0.25, shortNameLength: 6 });
    expect(hits.some((h) => h.feature.id === "gala")).toBe(false);
  });

  it("accepts a repeated-letter short name through its key", () => {
    const hits = matchNames("Галла", features, "uk", "uk", "v3", { phoneticDistance: 1, threshold: 0.25, shortNameLength: 6 });
    expect(hits[0]?.feature.id).toBe("gala");
  });

  it("accepts a long French name through V1 or V2", () => {
    const hits = matchNames("Eglise Notre Dame", features, "fr", "fr", "v3", { phoneticDistance: 1, threshold: 0.25 });
    expect(hits[0]?.feature.id).toBe("eglise-notre-dame");
  });
});

describe("negatives", () => {
  it("does not match invented names", () => {
    for (const name of ["Vardelune", "Mirovsk", "Zaltara", "Brenoria", "Kelmira"]) {
      const hits = matchNames(name, features, "en", "fr", "v3", { phoneticDistance: 1, threshold: 0.35 });
      expect(hits.filter((h) => h.score >= 0.7)).toEqual([]);
    }
  });

  it("does not match a close but different name when the edit is too large", () => {
    const hits = matchNames("Pharmacie Porte de Vincennes", features, "fr", "fr", "v1", { threshold: 0.10 });
    expect(hits.some((h) => h.feature.id === "pharmacie-heinz")).toBe(false);
  });
});

describe("phonetic keys by language", () => {
  it("uses the requested rule set", () => {
    expect(phoneticKey("Pharmacie", "fr")).not.toBe(phoneticKey("Pharmacie", "en"));
    expect(phoneticKey("Гала", "uk")).toBe("гл");
  });
});
