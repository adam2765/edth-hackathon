# Radio benchmark: degraded audio

The radio benchmark measures how the pipeline behaves on speech degraded like a radio net. This
page covers the first step: producing the degraded clips. It is measurement only; nothing in the
app changes.

**The source clips are synthetic macOS voices: 15 English, 3 French and 11 Ukrainian.** The
benchmark measures the pipeline's robustness to degradation, not its performance on real radio
speech. No conclusion about real voices or a real radio channel follows from it, and the three
French clips cannot support a French conclusion.

## Status, 28 November

Built and run on this Windows computer. FFmpeg 9.1 with libopus was installed with winget; the
MUSAN noise subset is under `.data/noise/`, and 493 degraded files were generated under
`.data/radio/degraded/` (232 analog, 261 digital, clean copies included). The harness has not run:
there is no speech-to-text yet, so no WER, field or placement number exists. The degradation chain
is validated by measurements only; no one has listened to the clips, so it is **not validated by
listening (chaîne non validée à l'écoute)**.

## Clips

The source is `transmitter/scenarios/audio/`: 29 clips, synthetic macOS voices, 15 English, 3 French
and 11 Ukrainian. They are not radio recordings; the report must say so and must not draw a French
conclusion from three clips. The clips are about 1.6 s long (1.58-1.71 s in the six checked), so a
dropout of 50-200 ms removes a large share of the speech: roughly 3 to 13% of a clip.

## Profiles

Two profiles are produced and reported separately:

| profile | Chain | Codec |
|---|---|---|
| `analog` | effect (noise, clipping or dropouts) → 300–3400 Hz channel → output | none |
| `digital` | the same effect → channel, then Opus 6 kbps last | Opus 6 kbps |
| `digital/opus_6k` | clean → Opus 6 kbps, no channel filter (isolated reference) | Opus 6 kbps |

`resample_8k` is a diagnostic condition available with `--conditions resample_8k`; it is not part
of either default profile. Opus in the digital profile resamples to 8 kHz itself. A fourth-order
Butterworth at 3.4 kHz is only -6.7 dB at 5 kHz and -19.1 dB at 100 Hz, so it cannot meet the
benchmark's -20 dB test; the channel uses 7 cascaded second-order sections (14th order). This is
an idealised digital filter, not a measured radio channel. The analog output stays at 16 kHz; the
Opus path decodes to 8 kHz.

Opus at 6 kbps is a **substitute for a digital radio vocoder**, not DMR, P25 or TETRA. It is a
generic low-bitrate speech codec, not a standard radio waveform. After the channel filter and the
codec, the output level falls by 2 to 11 dB; there is no gain control or level regulation in the
chain. At 6 kbps the bandpass → Opus chain has WER 22%, at 12 kbps 10%, and at 24 kbps 7% on the
28 clean-correct clips with no noise. The bitrate curve is measured on the bandpass → Opus chain,
not on the isolated `opus_6k` condition.

## Conditions

| id | What it does |
|---|---|
| `resample_8k` | Resample to 8 kHz, mono, 16-bit |
| `bandpass_300_3400` | 300–3400 Hz channel alone, 14th-order Butterworth (7 cascaded 2nd-order sections) |
| `opus_6k` | Opus at 6 kbps, voice mode, constant bitrate, decoded back to WAV |
| `noise_20db` | Add noise at 20 dB SNR |
| `noise_10db` | Add noise at 10 dB SNR |
| `noise_5db` | Add noise at 5 dB SNR |
| `noise_0db` | Add noise at 0 dB SNR |
| `clip` | +12 dB then hard clip at full scale |
| `dropout` | Two cuts of 50–200 ms, silent |

The SNR target is defined **after the channel**. The speech and the noise are filtered with the
same 300?3400 Hz filter; the filtered noise is scaled so that its RMS against the filtered
speech's active RMS (20 ms frames within 25 dB of the loudest frame) equals the target; then they
are added. The written file is checked independently and must be within 0.5 dB of the target. The
noise mixes are written at 0.3 of full scale to leave headroom; the SNR is unchanged. The same seed
gives the same noise file, offset and dropout positions for the same clip and condition: the analog
and digital profiles draw the same noise. Changing the condition changes the draw.

## Noise sets

The sets are not in the repo. The downloader writes them under the git-ignored `.data/noise/`; only
the downloader and this catalogue are committed.

| Set | What | Source | Licence |
|---|---|---|---|
| ESC-50 | 2,000 five-second environmental recordings | https://github.com/karoldvl/ESC-50 | CC BY-NC 3.0 (non-commercial) |
| DEMAND | 16 kHz environmental scenes | https://zenodo.org/records/1227121 | CC BY-SA 3.0 per the dataset description; Zenodo metadata says CC BY 4.0 |
| MUSAN noise | The full MUSAN noise archive | https://www.openslr.org/17/ | CC BY 4.0 |
| MUSAN noise (HF subset) | The 774-file noise subset used by the radio reports (free-sound and sound-bible), 584,547,646 bytes | https://huggingface.co/datasets/FluidInference/musan | CC BY 4.0 |

ESC-50 and four DEMAND scenes (STRAFFIC, NPARK, OOFFICE, TMETRO) are the default. The full MUSAN
archive is about 10.3 GB and needs `--yes`. The reported numbers use the **774-file MUSAN noise
subset**, not the default ESC-50/DEMAND set, because the default set contains silent windows that
make `degrade:audio` stop. Download the subset and regenerate the reported chain with:

```bash
npx tsx scripts/download-noise.ts --sets musan-hf --out .data/noise-musan --yes
npm run degrade:audio -- --noise .data/noise-musan
```

`musan-hf` lists the `noise/` folder of the FluidInference/musan mirror, checks that it has 774 WAV
files, and downloads them under `<out>/musan/noise/...`. The full archive is not needed.

## Run it

```bash
npm run noise:download                       # ESC-50 and four DEMAND scenes
npx tsx scripts/download-noise.ts --list      # names and licences
npx tsx scripts/degrade-audio.ts --dry-run    # plan, no ffmpeg
npm run degrade:audio                         # analog and digital
npm run degrade:audio -- --profile analog     # analog only
npm run degrade:audio -- --conditions noise_10db,opus_6k
npm test -- tests/degradation.test.ts
```

Output goes to:

- `.data/radio/degraded/analog/<condition>/<scenario>/<step>.wav`;
- `.data/radio/degraded/digital/with_opus6k/<condition>/<scenario>/<step>.wav`;
- `.data/radio/degraded/digital/opus_6k/<scenario>/<step>.wav`.

The clean copy is under `<profile>/clean/`. `.data/` is ignored. Do not commit noise or degraded
audio: the repo is public. The noise file used for each clip is in
`.data/radio/degraded/manifest.json`.

## Harness and metrics, step 2

`scripts/eval-radio.ts` sends each clip to a running coordinator and scores the reply. It opens a
fresh mission with the scenario's roster, then sends the step's call sign and a `seq`, as the
transmitter does; with a session it does not send `lastPosition`, and it sends no state from a
previous step. When the extraction case has a `from`, the harness first places the unit there as
the command post does, with a 40 m circle; that is the observer position the case's expected
outcome was derived from. It scores the reply:

- word error rate against the scenario's words, with both sides normalised (case, punctuation and
  common number words, so ???????? equals 300);
- place, relation, distance and bearing accuracy, against the scenario's expected outcome and the
  extraction case's fields;
- placement error in metres (median and 90th percentile), against the expected gazetteer point;
- the risk/coverage curve: coverage of confident placements, the share of those that are wrong, and
  the share of questions; a question is never counted as a placement;
- bootstrap intervals for the placement error and Wilson intervals for proportions.

The generated report starts with the speech-to-text model and the synthetic-voice note, shows n
for every group, and only names a difference between two profiles or conditions when their 95%
intervals do not overlap; otherwise it writes "not distinguishable with n clips". A group under 5
clips has no bootstrap interval: it shows the raw values and "n trop petit pour un intervalle".
The two profiles are scored separately.

A stateful scenario (one whose steps carry track numbers, such as `vincennes-tracks`) is replayed
in one mission per tested clip: the earlier steps go in order with their clean audio and their
case's `from`, and only the tested clip gets the condition. A preparation question the scenario
answers with `choose` is tapped as the command post, so the next step sees the track the script
expects.

The clean run is the baseline. A degraded group keeps only the clips whose clean run is correct,
and its n is that count. Clips that fail clean are listed apart, with their transcript, expected
answer and the coordinator's answer. A degraded run that has no clean rows of its own takes the
baseline with `--baseline <clean.jsonl>`. The report also lists the clips that change from clean,
by condition.

The paired McNemar p-values are not corrected for the number of comparisons. At this n, only the
progression along the SNR levels is reliable; a single p-value near 0.05 is not a claim about one
condition.

Speech-to-text results are cached under `.data/stt-cache/`, out of git. The cache is **off by
default**: only a coordinator started with `STT_CACHE=1` reads or writes it. `--start` starts the
coordinator with that variable set. The key is the model and a SHA-256 of the audio, with the
request's language, prompt and bias terms; a preparation clip or a rerun in the same context does
not call the provider again. A dry run prints the clips to evaluate, the coordinator sends, the
STT calls left outside the cache, and the time at `--pace`.

The harness refuses to start when the degraded clips, the coordinator or speech-to-text are
missing, and it prints the planned number of speech-to-text calls; above 300 it needs `--yes`.
The report endpoint allows 30 posts a minute per address, so the harness waits 2.1 s between
posts; `--pace <ms>` changes that wait.

```bash
npm run eval:radio -- --dry-run
npm run eval:radio -- --profile analog --condition clean --base http://localhost:3117
npm run eval:radio -- --profile analog --condition noise_10db --baseline evals/results/radio-analog-<clean>.jsonl
```

## Limits

- The isolated `opus_6k` condition is clean → Opus 6 kbps → decode, with no channel filter. The old
  clean-copy report was invalid because the encoder was skipped. The bandpass → Opus path at 6 kbps
  is the one that loses quality; at 12 and 24 kbps the WER returns close to clean. Measurements are
  in `evals/results/opus-paths-2026-11-29.md` and `radio-analog-2026-11-29-17-38-36.md`.
- Codec2 is not used: stock ffmpeg rarely includes it, and Opus at 6 kbps is the default. A local
  ffmpeg built with libcodec2 can add it later without changing the condition names.
- The clips are synthetic and clean. The benchmark is about degradation, not about a real radio
  microphone, a real speaker or real channel noise.
- No speech-to-text or coordinator is called here; the harness is a later step.
