# Improvement protocol: proper names under noise

Written before any pipeline change. Starting branch `claude/radio-improve`, from
`final/radio-benchmark` at `1258297`. Clean baseline:

- file: `evals/results/radio-analog-2026-11-28-22-06-37.jsonl`
- SHA-256: `71998F560D3F79F81DEA4FAA912721B552D4BB76FB39C9011A5B93AB0EB26723`
- speech-to-text: `mistral:voxtral-mini-transcribe-3`
- scope: recognition and localization only; no targeting vocabulary.

## Hypothesis H1

A fuzzy/phonetic match between the transcribed proper name and the gazetteer increases the rate of
correct resolutions under noise, in English, French and Ukrainian.

The matcher sits after speech-to-text and before/inside the resolver. It may only return names that
already exist in the gazetteer of the same area. It never produces coordinates.

Per language:

- English: case/accent folding, then edit distance and an English phonetic key on the name.
- French: case/accent/apostrophe folding, then edit distance and a French phonetic reduction
  (`ph`→`f`, silent endings, repeated letters, etc.).
- Ukrainian: Unicode case folding, apostrophe removal, then edit distance and a Cyrillic
  consonant-skeleton key. No Russian transliteration is assumed.

Exact matches keep their current behaviour and are not replaced by a fuzzy match.

## Primary criterion

The primary criterion is the **correct-outcome rate on TEST**, analog profile, conditions
`noise_5db` and `noise_0db`, with three noise draws:

- seed 20261128
- seed 20261129
- seed 20261130

`n` is the number of unique audio clips in TEST after audio-hash deduplication. The rate is the mean
of the three draw-level rates. A result is correct when the coordinator matches the case: resolved
at the expected feature or heading, or ambiguous with the expected choice. A question is not a
placement. Provider errors are counted apart and are not degradation failures.

The same clips, the same three draws and the same baseline are used for the paired comparison.

## Secondary criteria

- candidate hit: when a question is asked, whether the expected place is among the candidates;
- question rate, separately for expected questions and unexpected questions;
- the same rates per language, with n shown.

## Blocking guardrail

A **confident false placement** is a resolved outcome whose place is not the expected place, or,
for an expected ambiguous case, a resolved outcome that is not one of the accepted choices. For an
expected unresolved case or a negative case, any resolved outcome is a confident false placement.

The number of confident false placements must not increase on TEST, and must not increase on the
negative set. **One increase rejects the variant.** The guardrail is evaluated before the primary
gain is accepted.

## Decision rule, written in advance

Adopt a variant only if:

1. the 95% paired bootstrap interval of the TEST gain is strictly positive, and
2. the blocking guardrail holds.

The paired bootstrap resamples clips with replacement, 10,000 times, seed `20261201`; the interval is
the 2.5–97.5 percentile interval. The gain is the variant's correct-outcome rate minus the current
pipeline's rate on the same clips and draws.

Otherwise the result is reported as negative. The rule is not changed after seeing TEST.

## Three declared variants, no more

All are behind an environment flag disabled by default; exact matching is untouched.

1. **V1 — folded edit distance.** Normalise case, accents, apostrophes and punctuation; compare the
   transcribed name with gazetteer names by Levenshtein distance. The threshold is length-aware and
   tuned on DEV only (search range 0.10–0.35 of the name length, at least one edit).
2. **V2 — phonetic key.** Reduce each name to a language-specific key (English, French, Ukrainian
   rules above), then compare keys by edit distance. Tuned on DEV only; exact keys are not enough if
   the surface names differ too much.
3. **V3 — combined, length-aware.** Accept a name when either V1 or V2 passes, with a threshold that
   depends on name length and category; short names need a tighter threshold. Tuned on DEV only.

No other matcher is tried. Failed variants and their thresholds stay in the journal.

## Data split and freeze

Step 1 counts the cases in `evals/extraction.cases.json`, generates audio where a suitable synthetic
voice exists, and writes a stratified DEV/TEST split by scenario and language to
`evals/improve-split.json`, with each part's clip list and SHA-256.

The TEST part is frozen: its baseline and variant results are written to sealed files
(`evals/improve-test-sealed-*.json`) and only their SHA-256 is recorded until the matcher and its
thresholds are committed. Reading a TEST result before that point invalidates the run.

The negative set is separate: phonetically close names absent from the gazetteer, invented names,
and deliberately ambiguous places. The expected answer is a question or unresolved, never a
confident placement.

## Budget

Hard limit: 600 provider speech-to-text calls for the four steps. Planned allocation:

- Step 1 baseline on DEV and TEST, two conditions, three draws: at most 360 calls; the split size is
  capped to keep this;
- Step 2 variants: 0 new calls, using the cached transcripts from the baseline; only the matcher and
  resolver change;
- reserve for Step 3 codec2: 240 calls, and only after explicit approval of its count.

Cached transcripts do not count as provider calls. If a step would exceed its allocation, stop and
ask before running it.

## Known limits

- synthetic macOS voices only, not real radio speech;
- small n, wide intervals, and the TEST set is frozen once;
- the degradation chain has not been validated by listening;
- one noise family (MUSAN), a few draws;
- short clips around 1.6 s, with some longer;
- Opus 6 kbps is a substitute vocoder, not DMR/P25/TETRA;
- the fuzzy matcher cannot recover a name the STT did not approximate at all;
- a negative result is a result; no post-hoc rescue on TEST.
