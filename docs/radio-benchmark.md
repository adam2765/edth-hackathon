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
there is no speech-to-text yet, so no WER, field or placement number exists.

## Clips

The source is `transmitter/scenarios/audio/`: 29 clips, synthetic macOS voices, 15 English, 3 French
and 11 Ukrainian. They are not radio recordings; the report must say so and must not draw a French
conclusion from three clips. The clips are about 1.6 s long (1.58-1.71 s in the six checked), so a
dropout of 50-200 ms removes a large share of the speech: roughly 3 to 13% of a clip.

## Profiles

Two profiles are produced and reported separately:

| profile | Chain | Codec |
|---|---|---|
| `analog` | 300–3400 Hz passband, noise 20/10/5/0 dB, +12 dB clipping, 50–200 ms dropouts | none |
| `digital` | the same chain, plus Opus 6 kbps | Opus 6 kbps |

`resample_8k` is a diagnostic condition available with `--conditions resample_8k`; it is not part
of either default profile. Opus in the digital profile resamples to 8 kHz itself.

## Conditions

| id | What it does |
|---|---|
| `resample_8k` | Resample to 8 kHz, mono, 16-bit |
| `bandpass_300_3400` | 300–3400 Hz passband, second-order high and low pass |
| `opus_6k` | Opus at 6 kbps, voice mode, constant bitrate, decoded back to WAV |
| `noise_20db` | Add noise at 20 dB SNR |
| `noise_10db` | Add noise at 10 dB SNR |
| `noise_5db` | Add noise at 5 dB SNR |
| `noise_0db` | Add noise at 0 dB SNR |
| `clip` | +12 dB then hard clip at full scale |
| `dropout` | Two cuts of 50–200 ms, silent |

The SNR is measured on the speech's active RMS: 20 ms frames within 25 dB of the loudest frame. The
noise is scaled to that level; the mix keeps both signals if the peak would pass full scale. The
same seed gives the same noise file, offset and dropout positions for the same clip, condition and
profile. Changing the profile or the condition changes the draw, so each group is reproducible.

## Noise sets

The sets are not in the repo. The downloader writes them under the git-ignored `.data/noise/`; only
the downloader and this catalogue are committed.

| Set | What | Source | Licence |
|---|---|---|---|
| ESC-50 | 2,000 five-second environmental recordings | https://github.com/karoldvl/ESC-50 | CC BY-NC 3.0 (non-commercial) |
| DEMAND | 16 kHz environmental scenes | https://zenodo.org/records/1227121 | CC BY-SA 3.0 per the dataset description; Zenodo metadata says CC BY 4.0 |
| MUSAN noise | The noise subset of MUSAN | https://www.openslr.org/17/ | CC BY 4.0 |

ESC-50 and four DEMAND scenes (STRAFFIC, NPARK, OOFFICE, TMETRO) are the default. The full MUSAN
archive is about 10.3 GB and needs `--yes`. The copy used on this computer is the 774-file MUSAN
noise subset (557 MB) from the FluidInference/musan Hugging Face mirror; the full archive was not
downloaded. Its licence is the one above (CC BY 4.0 overall, mixed by source inside MUSAN).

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

Output goes to `.data/radio/degraded/<profile>/<condition>/<scenario>/<step>.wav`; the clean copy
is under `<profile>/clean/`. `.data/` is ignored. Do not commit noise or degraded audio: the repo is
public.

## Harness and metrics, step 2

`scripts/eval-radio.ts` sends each degraded clip to a running coordinator and scores the reply:

- word error rate against the scenario's words, with both sides normalised (case, punctuation and
  common number words, so ???????? equals 300);
- place, relation, distance and bearing accuracy, against the scenario's expected outcome and the
  extraction case's fields;
- placement error in metres (median and 90th percentile), against the expected gazetteer point;
- the risk/coverage curve: coverage of confident placements, the share of those that are wrong, and
  the share of questions; a question is never counted as a placement;
- bootstrap intervals for the placement error and Wilson intervals for proportions.

The generated report starts with the synthetic-voice note, shows n for every group, and only
names a difference between two profiles or conditions when their 95% intervals do not overlap;
otherwise it writes "not distinguishable with n clips". A group under 5 clips has no bootstrap
interval: it shows the raw values and "n trop petit pour un intervalle". The two profiles are scored separately. The harness refuses to start when the degraded clips, the
coordinator or speech-to-text are missing, and it prints the planned number of speech-to-text calls;
above 300 it needs `--yes`. It has not been run here: there is no ffmpeg, no degraded clip and no
speech-to-text on this computer. No number is written before those exist.

```bash
npm run eval:radio -- --dry-run
npm run eval:radio -- --profile analog --base http://localhost:3117
```

## Limits

- Codec2 is not used: stock ffmpeg rarely includes it, and Opus at 6 kbps is the default. A local
  ffmpeg built with libcodec2 can add it later without changing the condition names.
- The clips are synthetic and clean. The benchmark is about degradation, not about a real radio
  microphone, a real speaker or real channel noise.
- No speech-to-text or coordinator is called here; the harness is a later step.
