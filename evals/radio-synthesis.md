# Radio benchmark synthesis

## Comment lire ce document

- Corpus: 29 synthetic macOS clips (15 English, 3 French, 11 Ukrainian), 28 unique after the byte-identical `v1`/`t1` duplicate.
- WER: cumulative word errors over cumulative words; a multi-draw row uses the mean of the three draw-level cumulative WERs.
- n: unique audio clips, 28 generally and 27 where the deterministic duplicate is dropped.
- “Correct” means the coordinator's outcome matches the case: resolved at the expected feature or heading, or ambiguous with the expected choice; a question is not a placement.
- Nothing here is a measurement of real radio speech, a real microphone or a real radio channel.

**WER definition:** cumulative word errors over cumulative words, for every row and every figure.
For analog `noise_5db` and `noise_0db`, the value is the mean of the three draw-level cumulative
WERs; their p and Δ WER also use that same mean. The bars resample clips with replacement.

## Main table

For analog `noise_5db` and `noise_0db`, WER, failures, p and Δ WER are all the mean over three noise
draws (range in parentheses). `correct→wrong` is the number of clips correct in clean and wrong in
the condition. The `test` column names the test behind `p`: exact McNemar on correct/false, or the
paired bootstrap on the WER mean.

| profile | condition | n | WER | correct→wrong | p vs clean | test | Δ WER [95%] |
|---|---|---:|---:|---:|---:|---|---|
| analog | `bandpass_300_3400` | 27 | 8% | 0 | 1.000 | McNemar exact | +0.7 pts [0.0; 2.3] |
| analog | `noise_20db` | 28 | 6% | 0 | 1.000 | McNemar exact | −0.7 pts [−5.8; 2.8] |
| analog | `noise_10db` | 28 | 9% | 1 | 1.000 | McNemar exact | +2.0 pts [0.0; 5.3] |
| analog | `noise_5db` | 28 | 18.6% (17.7–19.7) | 3.67 (3–4) | <0.001 | bootstrap apparié (WER, 3 tirages) | +11.8 pts [6.6; 18.5] |
| analog | `noise_0db` | 28 | 29.7% (23.1–36.7) | 7.00 (6–8) | <0.001 | bootstrap apparié (WER, 3 tirages) | +22.9 pts [14.3; 32.3] |
| analog | `clip` | 27 | 5% | 1 | 1.000 | McNemar exact | −2.1 pts [−11.4; 5.0] |
| analog | `dropout` | 28 | 16% | 4 | 0.125 | McNemar exact | +9.5 pts [3.4; 17.6] |
| digital | `with_opus6k/bandpass_300_3400` | 27 | 22% | 4 | 0.125 | McNemar exact | +14.7 pts [2.5; 28.5] |
| digital | `with_opus6k/noise_20db` | 28 | 22% | 7 | 0.016 | McNemar exact | +15.6 pts [2.1; 31.2] |
| digital | `with_opus6k/noise_10db` | 28 | 52% | 15 | <0.001 | McNemar exact | +45.6 pts [27.0; 64.2] |
| digital | `with_opus6k/noise_5db` | 28 | 71% | 20 | <0.001 | McNemar exact | +64.6 pts [45.8; 84.6] |
| digital | `with_opus6k/noise_0db` | 28 | 76% | 21 | <0.001 | McNemar exact | +69.4 pts [54.2; 85.2] |
| digital | `with_opus6k/clip` | 27 | 27% | 9 | 0.004 | McNemar exact | +20.3 pts [5.3; 36.6] |
| digital | `with_opus6k/dropout` | 28 | 40% | 13 | <0.001 | McNemar exact | +33.3 pts [18.2; 49.6] |
| digital | `opus_6k` | 27 | 10% | 1 | 1.000 | McNemar exact | +3.5 pts [−0.6; 9.3] |

The p-values are not corrected for the 15 comparisons.

## Confident false placements

The table does not show confident false placements: none of the 28 clips produces one on clean
audio. That is **not** a zero risk. With 0 false placement out of 28, the exact 95% upper bound is
about `3/28 ≈ 11%` (rule of three). On the expanded DEV corpus, 7 confident false placements appear
in 288 noisy runs (72 named cases × 2 conditions × 2 seeds), against 0 on clean. A "0% risk" must not
be read into the earlier benchmark.

### What the 7 false placements have in common

Five of the seven are **partial name matches to a different gazetteer place**, not a wrong coordinate
from the model:

- `gen-dev-vincennes-1-0` and `-1-1`: "Porte de Montreuil" is placed at the gate instead of the
  expected "Ibis Paris Porte de Montreuil".
- `gen-dev-vincennes-6-0`: "Raspail, Republic" is placed at "Rue Raspail" instead of "Raspail -
  République".
- `gen-dev-vincennes-12-0`: "Alphand" is placed at "Avenue Alphand" instead of "Île Sud".
- `gen-dev-izium-38-0`: "Центрої" is placed at "Центр" instead of "Центральна".

The sixth is a relative-position report (`existing/izium-demo/i8`, "Passing the next intersection"),
not a name match. The seventh is a substitution: `gen-dev-kyiv-17-0` says "Клов" for the expected
"Гала", so the transcript names a different place.

The five partial matches are a limit of the **current resolver's name matching**: a name contained in
a longer gazetteer name can win before the full name, and the qualifier that tells two places apart is
not required. This is not only a speech-to-text problem, and a fuzzy matcher that lowers the match
threshold can make it worse (see the DEV negative false-match rate in the improvement journal).

## WER by SNR

![WER by SNR](figures/radio-wer-snr.svg)

Analog WER rises from 6% at 20 dB to 29.7% at 0 dB. Digital WER rises from 22% to 76%. The lines use
the same 28 clips; the bars are the 95% bootstrap interval over clips. For 5 and 0 dB the analog
point is the mean of the three draw-level cumulative WERs. All points are cumulative errors/words.

## WER by Opus bitrate

![WER by Opus bitrate](figures/radio-wer-bitrate.svg)

This curve is the bandpass → Opus chain without noise, on 28 clips. WER is cumulative errors/words:
22% at 6 kbps, 10% at 12 kbps, and 7% at 24 kbps.

Normalizing the post-filter active RMS to the clean level before the same 6 kbps encode does **not**
help: WER 21.8% and 21/28 correct (7 correct→wrong), against 22% and 23/28 (5) without normalization.
Level loss is therefore excluded as the cause. Truncation is also excluded: the measured duration is
unchanged and the delay is about 4.4 ms. The cause of the filter + codec coupling is not identified.
An untested hypothesis is phase distortion from the idealised 14th-order filter.

## Limits

- Synthetic macOS voices only; no real radio recording, microphone or channel.
- n = 28 unique clips, or 27 where the deterministic duplicate is dropped. The intervals are wide.
- No confident false placement on 28 clips does not mean a zero risk: the 95% upper bound with 0/28
  is about `3/28 ≈ 11%`; the expanded DEV corpus has 7 confident false placements in 288 noisy runs.
- The degradation chain has not been validated by listening.
- The p-values are not corrected for the number of comparisons; only the progression along the SNR
  levels is reliable.
- Opus 6 kbps is a substitute for a digital radio vocoder, not DMR, P25 or TETRA.
- One noise distribution (MUSAN) with a few draws; not a survey of radio noise.
- Short clips, mostly 1.6 s (1.6–3.2 s depending on the clip).
- The digital output loses 2 to 11 dB after filter and codec; there is no gain control.
- The cause of the bandpass + Opus 6 kbps coupling is not identified. Phase distortion from the idealised 14th-order filter is an untested hypothesis, not a measured result.

## Findings

1. Analog is close to clean through 20 and 10 dB (28/28 and 27/28); 5 dB averages 24/28 and 0 dB 21/28.
2. Digital at 6 kbps is much worse at every noisy level: 21/28 at 20 dB down to 7/28 at 0 dB.
3. For bandpass → Opus, 6 kbps gives 22% WER, 12 kbps 10% and 24 kbps 7%; normalizing the level before 6 kbps does not help (21.8%, 21/28).
4. Opus 6 kbps alone is 10%, bandpass alone 8%, bandpass + Opus 6 kbps 22%; level and truncation are excluded, the filter + codec coupling cause is not identified, and phase distortion of the 14th-order filter is an untested hypothesis.
5. The three noise draws at 5 and 0 dB do not differ significantly (p = 1.000); the SNR level dominates.
