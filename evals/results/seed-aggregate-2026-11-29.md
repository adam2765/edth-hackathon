# Three noise draws, analog 5 dB and 0 dB

Seeds 20261128, 20261129 and 20261130, same 28 clean-correct clips. WER is word errors over words;
failures are clips not correct for the case. The bootstrap resamples the 28 clips with replacement,
2000 times, using each clip's mean across the three draws.

| condition | draw | WER | failures / 28 |
|---|---|---:|---:|
| noise_5db | 1 | 17.7% | 4/28 |
| noise_5db | 2 | 19.7% | 3/28 |
| noise_5db | 3 | 18.4% | 4/28 |
| noise_0db | 1 | 23.1% | 7/28 |
| noise_0db | 2 | 29.3% | 6/28 |
| noise_0db | 3 | 36.7% | 8/28 |

| condition | mean WER | WER range | mean failures / 28 | failure range | bootstrap WER [95%] | bootstrap failures [95%] |
|---|---:|---|---:|---|---:|---:|
| noise_5db | 18.6% | 17.7–19.7% | 3.67 | 3–4 | 11.6–34.1% | 1.3–6.3 |
| noise_0db | 29.7% | 23.1–36.7% | 7.00 | 6–8 | 23.2–46.8% | 4.0–10.0 |

The draw-to-draw paired tests are in `radio-analog-2026-11-29-16-30-00.md` and
`16-39-00.md`: all four p-values are 1.000 at n = 28. The noise draw moves a few clips; the
level effect is much larger.
