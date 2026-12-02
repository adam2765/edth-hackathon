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

A key is computed in **both** the language of the gazetteer name and the language of the transcript.
A French name inside an English sentence is therefore compared with the French key and with the
English key; a match on either pair is allowed. This is not translation: the same written name is
reduced with both phonetic rule sets.

Exact matches keep their current behaviour and are not replaced by a fuzzy match.

## Primary population and criterion

Only cases with a **named target** place (`feature_id`, `heading_to`, or the expected `choose`) can be
improved by the matcher. The primary population is **all named case-runs**: clean, `noise_5db` and
`noise_0db`. Clean is run once; each noise condition is run with three draws (TEST) or two (DEV).
The primary criterion is the **global** correct-outcome rate over all these runs, all named languages
pooled. Per-condition, per-language and per-voice rates are reported, but the global rate is the one
the decision uses.

TEST noise seeds, fixed before the split:

- seed 20261201
- seed 20261202
- seed 20261203

DEV uses two draws, 20261128 and 20261129. The 29 existing audio clips all go to DEV: their results
have already been seen and motivated H1. TEST contains only generated cases whose results have not
been consulted.

The TEST population is 60 named places and 72 named cases, after audio-hash deduplication. A result
is correct when the coordinator matches the case: resolved at the expected feature or heading, or
ambiguous with the expected choice. A question is not a placement. Provider errors are counted apart
and are not degradation failures.

Cases that are not correct on clean are **not removed** from the primary population. They stay in it,
and the report gives the exclusions by motif (name loss, question with the name close or intact,
track state, generic target) so the reader can see why a run is wrong. The matcher is never tuned on
the exclusions alone.

The bootstrap resamples **places (clusters)**, not clips: all cases that share a target feature stay
together in every resample. The paired comparison uses the same places, cases, draws and baseline.

Cases without a named target are reported separately and must remain unchanged by the matcher. They
do not enter the primary gain, but they do enter the unchanged check and the guardrail.

## Primary test: exact McNemar by place

The primary test is the **exact McNemar test paired by place**, on the same stored intents. For each
place, count the correct named runs under the current pipeline and under the variant over the same
cases and draws. A place is **discordant** when the two counts differ: one side is better. The test is
the exact two-sided binomial test on the number of discordant places, with p = 0.5. The place is the
unit, so a place with several cases and draws contributes one paired comparison, not several
independent ones.

The effect size remains the difference in the global correct-outcome rate. The 95% paired bootstrap
over places is the interval reported next to the McNemar p-value.

## Secondary criteria

- candidate hit: when a question is asked, whether the expected place is among the candidates;
- question rate, separately for expected questions and unexpected questions;
- the same rates per language, with n places and n cases shown;
- the unchanged rate on cases without a named target;
- **close-name recall**: among runs whose stored transcript contains the expected name at a
  normalised character distance of at most 0.35, the share the variant gets correct; the current
  pipeline is the reference;
- **false-match rate on the negatives**: the share of the 60 DEV negatives (and, after unsealing, the
  60 TEST negatives) that the matcher resolves to a gazetteer place, with the exact 95% upper bound.
  The negative text is matched directly, without an LLM call;
- recovered and broken counts, and the pipeline→matcher discordance, reported descriptively.

## Blocking guardrail

A **confident false placement** is a resolved outcome whose place is not the expected place, or,
for an expected ambiguous case, a resolved outcome that is not one of the accepted choices. For an
expected unresolved case or a negative case, any resolved outcome is a confident false placement.

On **DEV**, the variant may have no more confident false placements than the current pipeline on the
same cases: DEV named and DEV negatives. The DEV bound is the baseline count, not zero.
On **TEST**, the number of confident false placements must not increase over the current pipeline,
including the sealed TEST negatives. **One increase on TEST rejects the variant.** The guardrail is
evaluated before the primary gain is accepted.

## Decision rule, written in advance

Adopt a variant only if:

1. the 95% paired bootstrap interval of the TEST gain is strictly positive,
2. the exact McNemar test by place is significant at 0.05 two-sided, and
3. the blocking guardrail holds.

The paired bootstrap resamples **places (clusters)** with replacement, 10,000 times, seed
`20261204`; the interval is the 2.5–97.5 percentile interval. The gain is the variant's
correct-outcome rate minus the current pipeline's rate on the same places, cases and draws. The
McNemar test is the primary test; the bootstrap interval is the effect estimate.

If the McNemar test is not significant, the result is reported as **“non démontré”** (not
demonstrated), with the descriptive measures above. The rule is not changed after seeing TEST.

**DEV choice, written now.** Among V0, V1, V2 and V3, retain the one with the best correct-outcome
rate on the DEV named-target population, provided it has **no more confident false placements than
the current pipeline** on the same DEV named cases and DEV negatives. On a tie, keep the simplest:
V0 first, then V1, then V2, then V3. If no variant beats the current pipeline within the guardrail,
no variant is retained.

Only the retained variant goes to TEST. Its code and thresholds are frozen in a commit carrying an
annotated tag (for example `radio-improve-matcher-v1`). The tag's commit hash is written into the
sealed TEST result file, next to the baseline hash, the three noise seeds and the unique n. No second
variant is tried on TEST.

### Amendment of 2026-12-02, before any noisy TEST read

The primary population was the noise conditions only; it is now all named case-runs (clean, 5 dB and
0 dB). The primary test is the exact McNemar by place on the stored intents. This amendment is made
before any noisy TEST result is read, for a power reason: the earlier calculation used the
clean→noise discordance (33% at 5 dB, 46% at 0 dB on DEV), not the pipeline→matcher discordance,
which is much smaller. The maximum matcher margin measured on DEV is +13.8 points on the clips that
are correct on clean, below the 24–28 point minimum detectable effect of that calculation. The
matcher comparison must therefore use its own paired discordance, and the population must include
the clean runs so the report does not select on clean correctness. No TEST noise result has been
read; only the TEST clean aggregates were read, as allowed by the sealing rule.


## Four declared variants, no more

All are behind an environment flag disabled by default; exact matching is untouched.

0. **V0 — normalisation only, control.** Normalise case, accents, typographic apostrophes,
   punctuation and hyphens, then require an exact match on the normalised name. No edit distance, no
   phonetic key, no length-aware threshold. It isolates the effect of normalisation alone and is the
   first variant in the tie order.
1. **V1 — folded edit distance.** Normalise case, accents, apostrophes and punctuation; compare the
   transcribed name with gazetteer names by Levenshtein distance. The threshold is length-aware and
   tuned on DEV only (search range 0.10–0.35 of the name length, at least one edit).
2. **V2 — phonetic key.** Reduce each name to a language-specific key (English, French, Ukrainian
   rules above), then compare keys by edit distance. Tuned on DEV only; exact keys are not enough if
   the surface names differ too much.
3. **V3 — combined, length-aware.** Accept a name when either V1 or V2 passes, with a threshold that
   depends on name length and category; short names need a tighter threshold. Tuned on DEV only.

No other matcher is tried. Failed variants and their thresholds stay in the journal.

## Sizes and power, fixed before the split

The current 119 extraction cases are not enough for a place-cluster test: 48 have a named target or
heading over only 25 distinct features, and 71 have no named target (ambiguous, unresolved or a
question). The corpus is therefore extended from the gazetteer, not from STT results.

Target sizes:

| set | named places | named cases | no-target cases | negatives |
|---|---:|---:|---:|---:|
| DEV | 60 | 72 | 40 | 60 |
| TEST | 60 | 72 | 35 | 60 |

The named cases are the primary population. The no-target cases are reported separately and must
stay unchanged; they are taken as **text from `evals/extraction.cases.json`**, not generated audio,
and their check is resolver-only. The negative sets are disjoint: DEV tunes thresholds, TEST is
sealed and tests the final guardrail.

All 29 existing audio clips are in DEV. TEST has only generated named cases. DEV is topped up with
generated cases to 60 places and 72 named cases; TEST is generated from zero to 60 places and 72
cases, without reading any result.

The smallest detectable gain uses the **place cluster** count, 60 in TEST, with 72 cases and a paired
two-sided test at alpha = 0.05 and 80% power:

| discordant places | smallest detectable gain at 60 places / 72 cases |
|---:|---:|
| 15% | ≈13 points |
| 25% | ≈17 points |
| 35% | ≈21 points |

With 60 TEST negatives and zero confident false placements, the 95% upper bound is
`3/60 = 5%`. The same bound is reported for DEV negatives.

Step 1 writes the actual named-place and named-case counts into `evals/improve-split.json`. If they
differ from 60/72, this power table is recomputed and committed before any matcher run; the method
does not change.

The table above is the design calculation for the noise-only population. With the amended population
(clean + 5 dB + 0 dB), the number of runs per place is larger but the number of places is unchanged.
The power of the matcher contrast is recomputed from the measured pipeline→matcher discordance on
DEV and committed before any TEST noise run.

## Corpus generation and voices

The extra named cases are generated from the gazetteer with simple templates in English, French and
Ukrainian: “I am at X”, “in front of X”, “near X”. They are **synthetic templates**, not new natural
speech, and this is repeated in the limits.

Each generated clip records its synthesis engine, voice name and language. The DEV/TEST split is
balanced by voice and by language as well as by place. Every generated case keeps a target feature
from the gazetteer; no generated case introduces a new coordinate.

If a language has no suitable local voice, Step 1 stops for that language and proposes an alternative
instead of using a wrong voice.

## Data split and freeze

Step 1 counts the cases in `evals/extraction.cases.json`, adds gazetteer-generated cases, generates
audio where a suitable synthetic voice exists, and writes a stratified DEV/TEST split to
`evals/improve-split.json`, with each part's clip list and SHA-256. The file also records, per clip:
engine, voice name, language and target feature; and the split balance by voice.

The split unit is the **expected target feature**, not only scenario and language. All cases that
share a target feature go to the same side; `feature_overlap` is the measured intersection of the
DEV and TEST target-feature sets and must be written as `0`, as must `feature_overlap_places` and
`feature_overlap_cases`. Cases with no named target are assigned by scenario/language hash and cannot
create a target overlap. If any measured overlap is not 0, the split is rejected and Step 1 stops
with a proposal instead of hiding it.

The TEST part is frozen: its baseline and variant results are written to sealed files
(`evals/improve-test-sealed-*.json`) and only their SHA-256 is recorded until the matcher and its
thresholds are committed. Reading a TEST result before that point invalidates the run.

Sealing rule, fixed before Step 1b: while TEST is sealed, only **aggregated counts** may be read:
the number of correct placements per language and per voice, and the global counts needed by the
guardrail. No per-clip result, no per-variant breakdown, no transcript and no list of failing TEST
clips may be read or shown. Aggregated counts are written to the journal; the sealed files keep the
per-clip detail. Opening the per-clip detail before the matcher and its thresholds are committed
invalidates the run.

There are two disjoint negative sets: **DEV negatives** for threshold tuning and **TEST negatives**
for the final guardrail. Each has 60 cases: phonetically close names absent from the gazetteer,
invented names, and deliberately ambiguous places. The expected answer is a question or unresolved,
never a confident placement. TEST negatives are sealed with TEST and never read during tuning.

## LLM isolation and offline resolver

Every evaluated clip/condition/draw stores its own transcript and extracted intent in
`evals/results/improve-intents-<run>.jsonl`: family, clip, condition, noise seed, transcript, intent,
STT model, extractor model, commit and baseline hash. The file is a result, not a cache of a model.

The resolver is then run offline, once with the current matcher and once with the candidate matcher,
on the **same stored intents**. No STT call and no extraction call is made by the matcher. The
matcher changes only `lib/geo` name matching, never the prompt or the resolver's coordinate source.

Where the LLM is called in `POST /api/report`:

- speech-to-text: `app/api/report/route.ts:214`, `getTranscriber().transcribe(...)`;
- extraction: `lib/reports/pipeline.ts:105-109`, `getExtractor().extract(...)`, reached from
  `readTranscript` in `app/api/report/route.ts:278` and `:326`.

The extractor sends `temperature: 0` on Mistral (`lib/providers/extractor.ts:250`) and on Ollama
(`lib/providers/ollama.ts`, `options.temperature: 0`), but **no seed**. Temperature zero is not a
bit-identical guarantee, and hosted Mistral can vary between calls. Reusing the stored intents is
therefore what makes the with/without-matcher comparison paired and isolates the matcher.

## Budget and time

Hard limit: **1,500 provider speech-to-text calls** for the four steps. The complete plan, with the
allowed DEV reduction (2 draws instead of 3; TEST stays at 3):

| line | calls |
|---|---:|
| DEV named: 72 clean + 2 conditions × 2 draws | 72 + 288 = 360 |
| DEV no-target existing audio: 4 clean + 2 conditions × 2 draws | 4 + 16 = 20 |
| TEST named: 72 clean + 2 conditions × 3 draws | 72 + 432 = 504 |
| no-target DEV/TEST cases, offline intents | 0 |
| DEV negatives, offline intents | 0 |
| TEST negatives, offline intents | 0 |
| codec2 reserve | 500 |
| contingency | 116 |
| **total** | **1,500** |

The offline text cases need **LLM extraction, not STT**:

- 60 DEV negatives + 60 TEST negatives = 120;
- 36 DEV text no-target + 35 TEST text no-target = 71; the four existing no-target audio clips are in the DEV audio baseline, not in this offline count;
- **191 extra extraction calls**, once each, reused by every variant. They are outside the 1,500
  STT ceiling. The audio baseline also performs one extraction per STT call (884), which is part of
  the pipeline but not of the STT count.

If the negatives must also be audio, add `60 × (1+4) = 300` for DEV and `60 × (1+6) = 420` for TEST:
1,584 calls before codec2 and contingency, 2,084 with the codec2 reserve. That would break the ceiling.
The proposed reduction is therefore to keep **negatives as text/intent cases evaluated offline**
(0 STT), which is sufficient for the matcher's false-placement guardrail; TEST keeps its 3 draws.
If audio negatives are required, the plan needs a separate approval and a smaller codec2 reserve or
corpus.

At `--pace 2.1`, 1,500 report posts are about **52 min 30 s** of pacing, excluding model time. The
named baseline (884 calls) is about **30 min 56 s** of pacing. Cached transcripts do not count as
provider calls. If a step would exceed its allocation, stop and ask before running it.

## Known limits

- synthetic TTS voices only, not real radio speech; the engine and voice name of every generated clip
  are recorded, and the split is balanced by voice;
- the DEV voices are not the TEST voices: DEV has macOS `say`, Windows SAPI and Piper; TEST has only
  SAPI and Piper. A difference between DEV and TEST can therefore come from the voice set, not from
  the matcher;
- French has a single voice (Microsoft Hortense Desktop), on both sides; French results cannot
  separate voice from language;
- Ukrainian is the majority of TEST generated cases (40 of 72, against 26 of 72 on DEV); per-language
  results are exploratory and the primary criterion is the global rate, as written above;
- many named cases are gazetteer templates ("I am at X", "in front of X"), not naturally spoken
  reports; this is a synthetic-template limit;
- negatives are text, not audio: they do not cover real STT errors on unknown names, and their
  unchanged check is resolver-only;
- 60 named places and 72 named cases per side; small clusters, wide intervals, and TEST is frozen
  once;
- the degradation chain has not been validated by listening;
- one noise family (MUSAN), a few draws;
- short clips around 1.6 s, with some longer;
- Opus 6 kbps is a substitute vocoder, not DMR/P25/TETRA;
- the fuzzy matcher cannot recover a name the STT did not approximate at all;
- a negative result is a result; no post-hoc rescue on TEST.
