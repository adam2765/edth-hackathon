# Opus paths, 29 Nov 2026

The `opus_6k` condition is not an Opus file in the current chain. `scripts/degrade-audio.ts:184-192`
sets `isolatedOpus`, skips `ffmpegOpusEncode`, and calls `writePcm(target, processed)` on the clean
16 kHz PCM. The `bandpass_300_3400` digital condition goes through the Node 14th-order bandpass and
then the Opus encoder.

## Exact commands

`opus_6k`: none. The target is the clean mono 16 kHz PCM.

`bandpass → Opus`:

```text
Node: 7 highpass biquads at 300 Hz, then 7 lowpass biquads at 3400 Hz, at the clean rate (16 kHz)
ffmpeg -y -i temp.wav -ac 1 -ar 8000 -c:a libopus -b:a 6k -vbr off -application voip out.opus
ffmpeg -y -i out.opus -ac 1 -ar 8000 -c:a pcm_s16le out.wav
```

No `-dtx` is passed. VBR is off, application is `voip`, bitrate 6 kbps, mono, 8 kHz output.

## Measurements

Active RMS: 20 ms frames, frames at least 10% of the loudest frame. Lag: normalized
cross-correlation on a 0.4 s active window, input resampled to 8 kHz for both paths.

| clip | path | duration in (s) | duration out (s) | rate out | active RMS out (dBFS) | lag (ms) | leading pad (ms) | tail missing (ms) |
|---|---|---|---|---|---|---|---|---|
| vincennes-demo/v1 | opus_6k | 1.605 | 1.605 | 16000 | -18.0 | 0.0 | 0.0 | 0.0 |
| vincennes-demo/v1 | bandpass→opus_6k | 1.605 | 1.605 | 8000 | -20.1 | 4.3 | 4.3 | 4.3 |
| kyiv-demo/k2 | opus_6k | 2.219 | 2.218 | 16000 | -16.3 | 0.0 | 0.0 | 0.0 |
| kyiv-demo/k2 | bandpass→opus_6k | 2.219 | 2.219 | 8000 | -24.7 | 4.4 | 4.4 | 4.4 |
| izium-demo/i3 | opus_6k | 3.190 | 3.190 | 16000 | -16.0 | 0.0 | 0.0 | 0.0 |
| izium-demo/i3 | bandpass→opus_6k | 3.190 | 3.190 | 8000 | -27.2 | 4.5 | 4.5 | 4.5 |

Neither path truncates the start or the end beyond the codec/filter delay of about 4.4 ms. The
bandpass→Opus path loses 2.1 to 11.2 dB of active RMS, and the 6 kbps encode is the likely cause;
the bitrate test is in `radio-analog-2026-11-29-17-38-36.md`.
