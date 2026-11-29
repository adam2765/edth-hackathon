# Radio and evaluation results

One row per report. A radio report has both `<stem>.jsonl` and `<stem>.md`; both are the same run.
No audio is kept here.

## Read this first

- **INVALID — `radio-digital-2026-11-29-16-06-56`**: `opus_6k` was a byte-identical copy of the clean PCM because the isolated path skipped the encoder. It reported 7% WER and 0 failures. The corrected report is `radio-digital-2026-11-29-18-06-09`; the old result is kept here for audit only and is not used by the synthesis.
- **REPLACED — `radio-analog-2026-11-28-21-46-49`**: old clean baseline without the stateful scenario replay, 29 records and no audio deduplication. It is replaced by `radio-analog-2026-11-28-22-06-37` (28 unique records, replay and dedup). It is not used by the synthesis.

## Radio reports

| file stem | profile | condition(s) | noise draw | baseline | role |
|---|---|---|---|---|---|
| `radio-analog-2026-11-28-21-17` | analog | `noise_10db` | seed 20261128 | — | early 3-clip pilot |
| `radio-analog-2026-11-28-21-19` | analog | `clean` | — | — | early 3-clip clean pilot |
| `radio-analog-2026-11-28-21-24` | analog | `clean` (v1) | — | — | early 1-clip debug |
| `radio-analog-2026-11-28-21-27` | analog | `noise_10db` | seed 20261128 | — | early 3-clip pilot; its clean report was overwritten |
| `radio-analog-2026-11-28-21-46-49` | analog | `clean` | — | — | **replaced old baseline** (no scenario replay) |
| `radio-analog-2026-11-28-22-06-37` | analog | `clean` | — | — | **current clean baseline** |
| `radio-analog-2026-11-28-22-18-17` | analog | `clean`, `noise_0db` | seed 20261128 | `22-06-37` | final condition, 0 dB draw 1 |
| `radio-analog-2026-11-29-01-37-16` | analog | `clean`, `bandpass_300_3400` | — | `22-06-37` | final condition |
| `radio-analog-2026-11-29-01-41-56` | analog | `clean`, `noise_20db` | seed 20261128 | `22-06-37` | final condition |
| `radio-analog-2026-11-29-01-46-34` | analog | `clean`, `noise_10db` | seed 20261128 | `22-06-37` | final condition |
| `radio-analog-2026-11-29-01-51-11` | analog | `clean`, `noise_5db` | seed 20261128 | `22-06-37` | final condition, 5 dB draw 1 |
| `radio-analog-2026-11-29-01-55-38` | analog | `clean`, `clip` | — | `22-06-37` | final condition |
| `radio-analog-2026-11-29-15-17-26` | analog | `clean`, `dropout` | — | `22-06-37` | final condition |
| `radio-analog-2026-11-29-16-30-00` | analog | `clean`, `noise_5db`, `noise_0db` | seed 20261129 | `22-06-37` | extra draw 2 |
| `radio-analog-2026-11-29-16-39-00` | analog | `clean`, `noise_5db`, `noise_0db` | seed 20261130 | `22-06-37` | extra draw 3 |
| `radio-analog-2026-11-29-17-38-36` | analog | `bp_opus_6k`, `bp_opus_12k`, `bp_opus_24k`, `clean` | — | `22-06-37` | Opus bitrate test |
| `radio-analog-2026-11-29-18-29-39` | analog | `bp_norm_opus_6k`, `clean` | — | `22-06-37` | level-normalization experiment |
| `radio-digital-2026-11-29-15-34-37` | digital | `with_opus6k/bandpass_300_3400`, `clean` | — | `22-06-37` | final condition |
| `radio-digital-2026-11-29-15-39-19` | digital | `with_opus6k/noise_20db`, `clean` | seed 20261128 | `22-06-37` | final condition |
| `radio-digital-2026-11-29-15-43-55` | digital | `with_opus6k/noise_10db`, `clean` | seed 20261128 | `22-06-37` | final condition |
| `radio-digital-2026-11-29-15-48-29` | digital | `with_opus6k/noise_5db`, `clean` | seed 20261128 | `22-06-37` | final condition |
| `radio-digital-2026-11-29-15-52-55` | digital | `with_opus6k/noise_0db`, `clean` | seed 20261128 | `22-06-37` | final condition |
| `radio-digital-2026-11-29-15-57-38` | digital | `with_opus6k/clip`, `clean` | — | `22-06-37` | final condition |
| `radio-digital-2026-11-29-16-02-16` | digital | `with_opus6k/dropout`, `clean` | — | `22-06-37` | final condition |
| `radio-digital-2026-11-29-16-06-56` | digital | `opus_6k`, `clean` | — | `22-06-37` | **invalid**, clean duplicate (encoder skipped) |
| `radio-digital-2026-11-29-18-06-09` | digital | `opus_6k`, `clean` | — | `22-06-37` | final condition, corrected Opus |

## Measurement notes

| file | role |
|---|---|
| `opus-paths-2026-11-29.md` | measured duration, sample rate, active RMS and cross-correlation lag for `opus_6k` and bandpass → Opus |
| `seed-aggregate-2026-11-29.md` | mean WER and failures over the three noise draws, with clip bootstrap and ranges |

## Which file the synthesis uses

| synthesis row / claim | file(s) |
|---|---|
| analog `bandpass_300_3400` | `radio-analog-2026-11-29-01-37-16` |
| analog `noise_20db` | `radio-analog-2026-11-29-01-41-56` |
| analog `noise_10db` | `radio-analog-2026-11-29-01-46-34` |
| analog `noise_5db` | `radio-analog-2026-11-29-01-51-11`, `16-30-00`, `16-39-00` |
| analog `noise_0db` | `radio-analog-2026-11-28-22-18-17`, `16-30-00`, `16-39-00` |
| analog `clip` | `radio-analog-2026-11-29-01-55-38` |
| analog `dropout` | `radio-analog-2026-11-29-15-17-26` |
| digital `with_opus6k/bandpass_300_3400` | `radio-digital-2026-11-29-15-34-37` |
| digital `with_opus6k/noise_20db` | `radio-digital-2026-11-29-15-39-19` |
| digital `with_opus6k/noise_10db` | `radio-digital-2026-11-29-15-43-55` |
| digital `with_opus6k/noise_5db` | `radio-digital-2026-11-29-15-48-29` |
| digital `with_opus6k/noise_0db` | `radio-digital-2026-11-29-15-52-55` |
| digital `with_opus6k/clip` | `radio-digital-2026-11-29-15-57-38` |
| digital `with_opus6k/dropout` | `radio-digital-2026-11-29-16-02-16` |
| digital `opus_6k` | `radio-digital-2026-11-29-18-06-09` |
| WER-by-SNR figure | `01-41-56`, `01-46-34`, the three 5/0 dB seed reports; digital `15-39-19`, `15-43-55`, `15-48-29`, `15-52-55` |
| WER-by-bitrate figure | `radio-analog-2026-11-29-17-38-36` |
| normalization finding | `radio-analog-2026-11-29-18-29-39` |
| three-draw aggregate | `seed-aggregate-2026-11-29.md` |

The clean baseline in every final row is `radio-analog-2026-11-28-22-06-37`; the digital rows pair
with that same analog clean baseline.

## Other evaluation files (not radio)

These files have no radio profile, condition, noise draw or baseline.

| file | role |
|---|---|
| `mistral_mistral-small-latest-2026-11-21-08-50.jsonl` | extraction eval, hosted baseline |
| `mistral_mistral-small-latest-2026-11-21-09-17.jsonl` | extraction eval, hosted |
| `mistral_mistral-small-latest-2026-11-21-09-42.jsonl` | extraction eval, hosted |
| `mistral_mistral-small-latest-2026-11-21-09-46.jsonl` | extraction eval, hosted |
| `mistral_mistral-small-latest-2026-11-21-11-29.jsonl` | extraction eval, hosted |
| `mistral_mistral-small-latest-2026-11-21-15-09.jsonl` | extraction eval, hosted |
| `ollama_ministral-3_3b-2026-11-21-08-49.jsonl` | extraction eval, local baseline |
| `ollama_ministral-3_3b-2026-11-21-09-23.jsonl` | extraction eval, local |
| `ollama_ministral-3_3b-2026-11-21-09-57.jsonl` | extraction eval, local |
| `ollama_ministral-3_3b-2026-11-21-11-36.jsonl` | extraction eval, local |
| `ollama_ministral-3_3b-2026-11-21-15-26.jsonl` | extraction eval, local |
| `ollama_ministral-3_3b-2026-11-22-11-12-cut-at-4096.jsonl` | extraction eval, local, prompt cut at 4096 |
| `ollama_ministral-3_3b-2026-11-22-11-31.jsonl` | extraction eval, local, full context |
| `replies-mistral_mistral-small-latest-2026-11-21-15-04.jsonl` | reply-reader eval, hosted |
| `replies-ollama_ministral-3_3b-2026-11-21-15-26.jsonl` | reply-reader eval, local |
| `replies-ollama_ministral-3_3b-2026-11-22-11-36.jsonl` | reply-reader eval, local |
| `stage-heading-fix-2026-11-22-10-20.json` | stage test, heading fix |
| `stage-typed-2026-11-22-blocks-a-f.json` | stage test, typed blocks A–F |
| `stage-typed-2026-11-22-call-sign-last-and-pacing.json` | stage test, call sign last and pacing |
| `stage-voices-2026-11-22-other-lines.json` | stage test, other voice lines |
| `stage-voices-2026-11-22-stage-lines.json` | stage test, stage lines |

The early 3-clip radio pilots and the replaced baseline are kept for history; the synthesis does not
read them.
