# Extraction prompt journal

What each attack or tune of the intent-extraction prompt found, newest last. `prompt-attack` and `prompt-tune` append here (see [README.md](README.md)). Decisions about the prompt go in `DECISIONS.md` as well; this file keeps the working detail: what was tried, what failed, what was accepted as a model limit.

Entry heading: `## YYYY-MM-DD, attack|tune|baseline: <rule> [<extractor>]`.

## 2026-11-21, baseline: whole corpus [mistral:mistral-small-latest, ollama:ministral-3:3b]

- 65 cases: the 18 scenario sentences and 47 written for this eval. Outcomes for the 47 come from the resolver on each case's expected intent; with no start position most of them ask back.
- Prompt `a6871d1ee3`. Mistral Small: 182 of 195 case results, no wrong pins, median 0.7 s. Ministral 3 3B: 150 of 195, no wrong pins, no flaky case, median 2.6 s; 15 cases fail every round (names in Cyrillic, Ukrainian lemmas, «за», "on rue de Fontenay" as a movement, "char" as artillery).
- Mistral fails every round on: "outside" (near, not in_front_of); two places in one report (keeps the place being left, decision rule "report the one they are going to"); "Copy that, moving out" (movement, not other). All three ask back, so no wrong pin.
- Mistral repairs "bear oh metro" to "Bérault". Not accepted or refused yet: see README, Open.
- Not attacked yet: every rule. Suggested order, by risk: two places, relation ("outside", «за»), crossing with a heading, Ukrainian lemmas on the 3B model, tracks (7 cases only).

## 2026-11-21, attack: two-places [mistral:mistral-small-latest]

- Rule: two places, one where the speaker is and one where they are going, give the one they are going to, as a movement. Before: 2 cases, both "leaving X, heading to Y", both asking back for lack of a start position.
- 10 reports, each with a start position (`from`) at the place the speaker names, so a misreading can pin. Second reading by a fresh agent with only the prompt: agreed on every scored field but one. It found the prompt lists "au" under at while the movement rule says towards, so the relation of a-two-places-5 is not scored.
- Hosted, 3 rounds. Wrong pins: a-two-places-9 (3 of 3, the church), a-two-places-10 (3 of 3, the Golden Gate, all Russian), a-two-places-5 (2 of 3, the church). Weak without harm: a-two-places-4 ("pharmacy" written as a name, 3 of 3), a-two-places-3 (same, 2 of 3), a-two-places-8 ("was at the park, now at the town hall" as a movement, 1 of 3). Hold: 1, 2, 6, 7.
- Local 3B, 1 round: 5 wrong pins in 10 (2, 4, 5, 9, 10). It also fails 1, 3 and 8.
- Pattern: the rule holds when the destination comes first or the start is a bare name; it breaks when the place being left carries a type word and the destination follows. No example in the prompt shows two places.
- Added a-two-places-1 to -10. Not in the baselines yet. Existing p-two-places and fr-leaving have no start, so they cannot show a wrong pin; adding one is a change to their expectations, left for the person.
- Next: prompt-tune two-places. Also for the tune: the "au" conflict between the relation list and the movement rule.

## 2026-11-21, tune: two-places [mistral:mistral-small-latest, checked on ollama:ministral-3:3b]

- Baseline: prompt `a6871d1ee3`, 75 cases. Hosted 199 of 225, 7 wrong pins (a-two-places-5, -9, -10). Local 156 of 225, 15 wrong pins (a-two-places-2, -4, -5, -9, -10).
- Diagnosis. Three structural problems, not one weak line: the relation list gave "au" as at while "je vais au" is going (a-5); the crossing rule taught "passing X" as being at X (a-9); the prompt allows Russian but listed no Russian movement words (a-10). The rule itself was one sentence with no example. "Pharmacy" and "park" written as names belong to the landmark_name rule and were left for another cycle.
- Change (prompt `5f066fb66b`): "je vais à / au" and "иду к" as movement words; "к" as towards, and "à, au, в, у after a verb of going are towards, not at"; the two-places rule rewritten (either order, any language, a place left or passed is never the landmark, a WRONG/RIGHT pair, "was at X, now at Y" is Y), with examples on places in no gazetteer (bakery, post office, market). A first version made "Passing the next intersection, heading west" (s-i8) a movement 2 rounds in 3; one more line says a crossing with no destination keeps the crossing rule.
- After: hosted 209 of 225, 0 wrong pins, no regression, p-two-places and fr-leaving now pass; median 0.72 s against 0.69 s. Local 156 of 225, 9 wrong pins; regressions p-blocks and fr-hdv (new wrong pins: "Bérault", an example name, written for reports that never said it) and t-trucks (heading lost). Median 2.6 s, unchanged.
- Accepted by Alex with the local regressions ("We need to keep tuning, but commit what we have so far"). Baselines saved from the two runs above (`eval:baseline`).
- Next: the Bérault leak on the 3B model (example names), then landmark_name for generic words.

## 2026-11-21, tune: side-word [mistral:mistral-small-latest, checked on ollama:ministral-3:3b]

- Seen live, mission `vincennes-16`, 10:50: "Friendly at Vincennes Metro." moved ALPHA 1 to the station. "Hostile 500 meters north." was a track, as it should be.
- Diagnosis: rule missing. The track rule listed things ("people, a vehicle, a tank...") and never a side word alone. The model read "friendly" with no noun as the speaker. Code asks back on a hostile or suspect word read as the speaker, but not on a friendly one [147], so the unit moved.
- Cases: 10 reports, each with a start position: friendly, friendlies, hostile, enemy, ami, ennemis, ворог and свої with no unit word, in English, French and Ukrainian, and one control, "This is a friendly unit, we're at the town hall.", which is the speaker. A second reading by a fresh agent agreed on every scored field after one change: the first control ("I'm at the town hall with friendlies") could be read either way, so it was replaced.
- Before (prompt `5f066fb66b`): hosted, the subject right in 12 of 30 results; local, 3 of 10.
- Tries. With the rule and no example: hosted 23 of 30; "Friendly at Vincennes Metro.", "Friendly at the town hall." and "Свої в парку." stayed the speaker. An example on a place in no gazetteer ("Friendly at Elmfield metro") fixed them, but the control became a track; a clause on "I", "we", "us" and "me" fixed it, placed before the side words. That version ("when the speaker says where they themselves are") cost the Russian two-place report `a-two-places-10`: right 10 times in 10 on the old prompt, 3 in 10 on the new, read as a position at the Golden Gate. The clause now says it decides only the track and every other field follows the rules above: 30 in 30. A shorter version ("a side word with I or we describes the speaker") made the control a track 3 rounds in 3, and was dropped.
- After (prompt `4c9ef72e73`, 85 cases): hosted 237 of 255, 0 wrong pins, no regression; 208 of 225 on the old cases against 209, within noise (`uk-pharmacy` and `a-two-places-9` 2 of 3). The new cases 29 of 30: `t-side-ennemis-cimetiere` writes "cimetière" as a name once. `s-v2` ("Now I'm at the château de Vincennes.") gives category "castle" 2 times in 30 against 0 on the old prompt; it asks back either way.
- Local: 174 of 255, 12 wrong pins. On the old cases 159 of 225 against 156 and 9 wrong pins either way: `p-blocks` is fixed, `a-two-places-2` is new ("From Bérault metro, moving towards the town hall." read as going to Bérault, as in the example "Moving towards Bérault"). `p-two-places` and `e-berault` lose their category (no pin); `s-k5`, `p-blocks` and `t-trucks` now pass. On the new cases 15 of 30: the subject right in 7 of 10; `t-side-ami-mairie` and `t-side-svoi-park` stay the speaker, the control becomes a track, and `t-side-friendlies-castle` writes "castle de Vincennes" and pins the track at the metro station of that name. Median 2.3 s against 2.6 s.
- Accepted by Alex with the local regressions ("Keep it", and for this final wording "Keep and commit"). Baselines saved from the two runs above (`eval:baseline`).
- The eval does not see whose marker moved: a wrong pin compares places only, so the live bug, read as the speaker at the right station, shows only in the `subject` field.
- Next: unchanged. The example names on the 3B model come first; `a-two-places-2` is the same leak.

## 2026-11-21, attack: track heading [ollama:ministral-3:3b, mistral:mistral-small-latest]

- Seen live, mission `vincennes-21`, on a coordinator in offline mode: "Hostile drone, 1 km east, heading north." lost "east" and asked how far; "Hostile drone one kilometer east, moving north." swapped the two and pinned the drone 1 km north; "Hostel drone 1 km east" got "east" as its heading too.
- Cases: 8 reports with a distance, where the thing is and the way it is going, in English, French and Ukrainian (`a-compass-1` to `a-compass-8`, tag `compass`). A second reading by a fresh agent agreed on distance, direction and heading for all; it found "of me" and "of us" made the subject unclear, so those were reworded without them.
- Hosted: 24 of 24 in 3 rounds. The rule holds.
- Local: 6 of 24, the same in every round. Swapped in `a-compass-5`, `-7` and `-8`; "east" dropped in `-1`; south and west merged into south-west in `-3`; north-east taken as where it is in `-4`. `-2` and `-6` pass.
- No prompt change. Code now checks the compass words of a track report against the words [186], so these misreadings no longer move the pin or draw a wrong arrow. The eval cannot show that: the outcome of a dead-reckoned track is only "resolved".
- Next: `prompt-tune` on the 3B model for two compass words, if the team wants the fields right and not only the pin.

## 2026-11-21, cases: contact and blocks [ollama:ministral-3:3b]

- Rule: none in the prompt. A contact is a track whatever the model reads [180], and blocks are counted in code with no distance from the model [184], [51]. Before: no case said "contact", and the one case with blocks (`p-blocks`) has no compass word, so neither was scored.
- 17 cases, each with a start (`from`) so a misreading can pin. 12 for blocks (`b-*`): English, French and Ukrainian; both counts agree; they differ (asks); counted from a crossing street; "a few blocks" (asks); a distance said wins; a house number is not a count. 5 for contact (`c-*`): a track behind the castle, at the town hall, by the Golden Gate; "lost contact with" and "in contact with the base" are about the speaker. Outcomes from the resolver (`eval:outcomes`). A second, independent reading of the expected fields agreed.
- Local 3B, 3 rounds, prompt `4c9ef72e73`: 27 of 51, outcomes 43 of 48, 0 wrong pins, 0 flaky. `distance_m` stayed null for "two blocks" in every round: the model does not turn a count into metres. Median 10.1 s on a loaded machine; a few rounds hit the 25 s limit.
- Hold every round: `b-moved-east`, `b-east-of-street`, `b-from-crossing-street`, `b-fr-moved`, `b-uk-moved`, `b-few`, `b-distance-said`, `b-address`, `c-uk-gate`.
- Weak without harm: "Unknown contact, two blocks east." in all three languages reads as the speaker moving towards; the code makes it a track [180] and the outcome passes. `b-counts-differ` reads as a movement; it asks either way. `c-fr-mairie` and `c-base` write "mairie" as a name; they ask either way. `c-behind-castle` writes "castle de Vincennes", the example leak, and asks back where the track should be placed.
- Miss: `c-lost` ("Lost contact with BRAVO 2. I'm at Bérault.") reads as a track every round, so the speaker is not placed. The code does not count "lost contact" as a contact, but it does not undo the model's track. A question, not a wrong pin.
- Hosted not run: this worktree has no key. Not in the baselines yet.
- Next: prompt-tune for contact, with these cases: "contact" read as the speaker, and "lost contact" read as a track. The example names on the 3B model, as before.

## 2026-11-21, tune: compass-only [ollama:ministral-3:3b, checked on mistral:mistral-small-latest]

- Seen in the tracks script (step 11), offline: "Enemy vehicle to the east." came back as the speaker moving east (`kind` movement, `relation` towards, `track` null), 4 times in 4 through the coordinator, so the hostile word asked "Is that where you are, or something you see?" [147]. On the prompt before the side-word tune (`5f066fb66b`) it was a track 4 times in 4. Hosted read it right on both.
- Diagnosis: rule missing. The track rule covers a thing measured from the speaker only with a distance ("300 metres north of me"). With no distance, the 3B model takes the compass word as a movement and the report as the speaker's. "Enemy patrol to the south-west." did the same; French, Ukrainian and "Hostile drone to the north." held.
- Cases: 8, tag `compass-only`: the step itself (`s-t11`, tag `scenario`), four forms (patrol, unknown truck, French, Ukrainian), one with a way and a heading ("Two trucks to the north, moving west."), and two controls where the speaker moves ("Moving to the east.", «Je vais vers l'est.»). A second reading by a fresh agent with only the prompt agreed on every scored field; it called `relation` null its least sure.
- Tries, all one sentence. In the track rule: the subject right everywhere, but the Russian two-place report `a-two-places-10` became a wrong pin offline 3 times in 3, shorter and without the Cyrillic example too. In the direction rule: offline held, hosted `a-two-places-9` and `-10` fell to 4 of 10 (7 and 9 of 10 on the old prompt). In the `track.heading` rule, with the French example: hosted `a-two-places-9` 7 of 20 (15 of 20 on the old prompt). Kept: the `track.heading` rule ending 'It is not where the thing is from the speaker: "a patrol to the north" is direction "north", heading null, and still a track.' Without "heading null" it broke `s-v3` offline; adding "with or without a distance" did not help `a-compass-6`.
- After (prompt `300d5e0a2d`, 119 cases with `e-vincent-station` and the 25 compass, contact and blocks cases, 3 rounds). Offline 237 of 357, 9 wrong pins (`a-two-places-2`, `-4`, `t-side-friendlies-castle`), median 3.4 s on a shared GPU. On the 85 older cases 180 of 255 against 174 and 9 wrong pins against 12; `fr-hdv`, `p-two-places` and `t-side-ami-mairie` now pass; `t-trucks` loses its heading. The 8 new cases: 6 right against 4; `t-compass-truck` stays a movement (the app still asks "How far west"), `t-compass-heading` loses the north. `a-compass-*` 6 of 24, as before; contact and blocks 30 of 51 against 27.
- Hosted 319 of 357, 2 wrong pins (`a-two-places-10`), median 0.8 s; 6 results refused by the rate limit (429) after the retries [191]. The 8 new cases 24 of 24 (21 before: the heading case was read as a movement). Costs, in 10 to 20 extra rounds on each prompt: `a-compass-6` ("Hostel drone 1 km east") right 1 in 10 against 7 in 10, the distance lost and "east" taken as the heading, so it asks; `uk-pharmacy` «біля» as at, 14 of 26 against 18 of 23; `a-two-places-10` 17 of 26 against 33 of 43, within noise.
- Three rounds miss rare hosted flakes: `a-two-places-10` was 3 of 3 in the side-word baseline but pins 1 to 6 times in 20 on that same prompt.
- Accepted by Alex with the costs ("Keep it"; on the hosted cost: "Forget hosted mode"). Baselines saved from the two runs above (`eval:baseline`), so they now hold all 119 cases [187].
- Next: `a-compass-6` on hosted, if hosted matters again; a thing with both a way and a heading (`t-compass-heading`) on the 3B model; the example names, as before.

## 2026-11-22, finding: offline prompt cut by Ollama [ollama:ministral-3:3b]

- Seen in `.run/launcher.log` on 22 Nov: `truncating input prompt limit=2051 prompt=4556 keep=5 new=2051` for the warm-up and every report. The launcher started Ollama at 4,096 tokens; the extraction prompt is 4,556. Ollama kept the first 5 tokens and the last 2,046, so the model never saw the place or the first rules [254].
- Not a prompt change: same prompt `300d5e0a2d`, full corpus, `--resolve --repeat 3`, on a private Ollama.
- At 4,096 (the cut prompt, `results/ollama_ministral-3_3b-2026-11-22-11-12-cut-at-4096.jsonl`): 174 of 357 (49%), outcomes 339 of 357, 6 wrong pins (`a-two-places-5` and `-9` new), median 3.7 s. Worst tags: two-places 6 of 30, adversarial 24 of 105, compass-only 3 of 21, track 33 of 129.
- With `num_ctx` 8,192 on every call (`results/ollama_ministral-3_3b-2026-11-22-11-31.jsonl`): 237 of 357 (66%), outcomes 333 of 357, 9 wrong pins, median 2.5 s. The same as the baseline, case by case. Replies: 345 of 372, no regression.
- So the baselines were taken on the whole prompt (their median, 3.4 s, is too fast for a cut prompt), and the prompt has been over 4,095 tokens since `2fc3bd9` (21 Nov 11:05). Anything seen live through an Ollama started at 4,096, with `docs/setup.md` from 21 Nov 11:06 or the launcher from 21 Nov 19:57, was on the cut prompt: read those observations again before tuning for them.


## 2026-11-28, decision numbering across branches

| Branch | Decisions used | Renumber when merging |
|---|---|---|
| `claude/command-post` | 260 to 278 | yes, after 259 from main |
| `claude/fusion` | 260 | yes |
| `claude/radio-benchmark` | 260 to 261 | yes |

Nothing is renumbered now. The first branch merged back after main keeps 260; the others move after
the highest line present at that moment. This table is the reminder, not a decision.

## 2026-11-28, correction: heading_to [mistral:voxtral-mini-transcribe-3]

- Clean analog baseline, 29 clips: before 18/29 outcomes (62%), after 23/29 (79%). Same 29 calls; the report was rebuilt from `evals/results/radio-analog-2026-11-28-21-46-49.jsonl`, with no new speech-to-text call.
- Reason: `outcomeCorrect` and `fieldResults` required both `feature_id` and `heading_to` to match. A movement report ("Moving towards the town hall", `vincennes-demo/v3`, and `izium-demo/i2`, `izium-demo/i5`, `kyiv-demo/k2`) came back with both the current feature and the heading, so the extra `got.feature_id` was scored as a miss. The same test also rejected a resolved outcome with no named place (`izium-demo/i4`, "500 metres east", dead reckoning). Now only a field the case expects is compared, and an expected resolved with no feature or heading is correct when the coordinator resolves.
- Cases recovered: the four `heading_to` cases (`i2`, `i5`, `k2`, `v3`) and the resolved-without-place case (`i4`). No expected outcome changed.
- Rule from now on: a change to the scoring made after seeing results is entered here with the before and after counts, the reason, and whether any new call was made.

## 2026-11-28, correction: stateful replay [mistral:voxtral-mini-transcribe-3]

- Clean analog baseline, 29 clips: before replay 23/29 outcomes (79%), after 28/29 (97%). The 29 target clips are the same; preparation steps are not scored.
- Reason: `vincennes-tracks` referred to Track 1 and Track 2 made by earlier steps, and `t4`, `t5` and `t9` used the unit's position from earlier steps, but every clip opened a fresh mission. The harness now replays a stateful scenario in one mission, sends the earlier steps from their clean audio, keeps each case's `from`, and taps a preparation question with the scenario's `choose`. `t7`, `t8`, `t4`, `t5` and `t9` now pass.
- Remaining clean failure: `izium-demo/i1`, whose transcript is "I'm at the station." without "Izium"; the case has no `start` or `from`, and the report is about an absolute station. It needs the name in the transcript, not an invented position.
- The report endpoint's 30 posts a minute needed a 2.1 s pace between posts (`--pace`); this changed no score.

## 2026-11-28, correction: paired comparisons [mistral:voxtral-mini-transcribe-3]

- After the analog `noise_0db` pilot: 7 clips correct→wrong, 0 wrong→correct, on the 28 clips correct in clean. Exact two-sided McNemar/sign test p = 0.015625, about 0.016.
- Before: the report compared clean and degraded as independent groups, with non-overlapping 95% intervals. That ignores that the same clips are used and loses the pairing.
- Now each degraded condition against clean uses the same clips: exact McNemar for correct/false, with both directions counted, and a paired bootstrap for the WER difference. The non-overlap rule remains only for independent groups, such as analog against digital.
- No new speech-to-text call: the pilot records and the clean baseline are recomputed.

## 2026-11-29, correction: duplicate audio [mistral:voxtral-mini-transcribe-3]

- `vincennes-demo/v1` and `vincennes-tracks/t1` are byte-identical. In deterministic conditions the report now counts them once by SHA-256 of the audio, in groups and in the paired bootstrap.
- Before: clean 29 records, bandpass 28, clip 28. After: clean 28, bandpass 27, clip 27. `noise_20db`, `noise_10db`, `noise_5db`, `noise_0db` and `dropout` keep 28 because each clip has its own noise or dropout draw.
- Clean outcomes went from 28/29 to 27/28; bandpass from 28/28 to 27/27; clip from 26/28 to 26/27. No new speech-to-text call: the JSONL records and the reports were rebuilt.

## 2026-11-29, provenance: dropout rerun at 15:17

- The first combined six-condition run hit the coordinator`s 30-posts-a-minute limit and a 10-minute process timeout; a second combined run lost the coordinator after one hour. The five other conditions were then run separately.
- The dropout run started later and failed when its coordinator died (`fetch failed`). Dropout was rerun on a fresh coordinator at 15:17.
- The scoring code and the baseline did not change: both used commit `4bc205d` and `evals/results/radio-analog-2026-11-28-22-06-37.jsonl`, SHA-256 `D14C65B268507DCA44A7FCBAFDA34922065A7E0AEB737C646D8EE532004AA5E2`. Only the process lifetime differed.

## 2026-11-29, additional noise draws: noise_5db and noise_0db

- Seeds 20261129 and 20261130 for the analog noise_5db and noise_0db conditions, 2 x 2 x 28 = 112 target clips. The clean baseline and the code were unchanged.
- noise_5db: seed 1 24/28, seed 2 25/28, seed 3 24/28. noise_0db: seed 1 21/28, seed 2 22/28, seed 3 20/28.
- Paired seed 2 vs seed 1 and seed 3 vs seed 1: exact p = 1.000 at both levels, with 2 to 4 clips changing each way. The noise draw moves a few clips; the level effect remains much larger.

## 2026-11-29, finding: opus_6k is a clean copy, not Opus

- `scripts/degrade-audio.ts:184-192` treats `isolatedOpus` as the condition that skips encoding: it writes the clean 16 kHz PCM to `digital/opus_6k`. The path has no ffmpeg command. The intended Opus command would be the same 6 kbps `voip` encode and 8 kHz decode used by the other digital conditions.
- The measured outputs confirm it: `opus_6k` is 16 kHz and keeps the clean RMS; `bandpass→Opus` is 8 kHz, loses 2.1 to 11.2 dB of active RMS, and is delayed by about 4.4 ms. Neither path truncates the clip.
- Exact commands and the three measured clips are in `evals/results/opus-paths-2026-11-29.md`.
- No chain code or benchmark audio was changed.

## 2026-11-29, bitrate test: bandpass to Opus, no noise

- Same 28 clean-correct clips, no noise, 3 x 28 = 84 target clips; unique audio 81 because v1/t1 is identical in each condition.
- 6 kbps: WER 22%, 23/28 correct, 5 correct-to-wrong. 12 kbps: WER 10%, 26/28, 2. 24 kbps: WER 7%, 26/28, 2.
- The 6 kbps gap is mostly the bitrate. At 24 kbps the WER matches the clean 7%; at 12 kbps two clips still fail.
- The chain was not changed; the test files are separate under `.data/radio/bitrate-test`.

## 2026-11-29, provider retry: seed 2, vincennes-tracks/t8

- The first seed-2 `noise_0db` run had a provider error on the preparation `t1` and on `t8`. The target and its preparation were rerun with the same seed-2 audio; `t1` transcribed, and `t8` returned "That's in the pop star." with an unresolved question. It is now a real degradation failure, not a provider error.
- The seed-2 report was rebuilt; `noise_0db` stays 22/28.

## 2026-11-29, aggregate: three noise draws

- noise_5db: mean WER 18.6% (range 17.7–19.7%), mean failures 3.67/28 (3–4); bootstrap over clips 11.6–34.1% WER and 1.3–6.3 failures.
- noise_0db: mean WER 29.7% (23.1–36.7%), mean failures 7.00/28 (6–8); bootstrap 23.2–46.8% WER and 4.0–10.0 failures.
- Draw-to-draw paired p = 1.000 at n = 28 for both levels. The table is `evals/results/seed-aggregate-2026-11-29.md`.

## 2026-11-29, correction: isolated opus_6k is encoded

- Old `radio-digital-2026-11-29-16-06-56`: **invalid, clean duplicate (encoder skipped)**. It reported 7% WER and 0 failures because `scripts/degrade-audio.ts` wrote the clean PCM for `isolatedOpus`.
- Fix: the isolated condition now takes the clean 16 kHz PCM through the 6 kbps `voip` Opus encoder and the 8 kHz decoder, with no bandpass. Only `digital/opus_6k` was regenerated; 27 unique clips.
- New result `radio-digital-2026-11-29-18-06-09`: WER 10.2%, 26/27 correct, 1 correct-to-wrong vs clean, p = 1.000, Δ WER +3.5 pts [−0.6; 9.3].
- `tests/opusCondition.test.ts` runs the real degradation on one temporary clip and fails if the `opus_6k` file is byte-identical to the clean copy.

## 2026-11-29, correction: noise 5/0 dB p and Δ on the three-draw mean

- The main table used draw 1 for p and Δ WER in the two multi-draw rows. It now uses the three-draw mean for every column: cumulative WER 18.6% / 29.7%, failures 3.67 / 7.00, paired bootstrap p < 0.001 for both, Δ WER +11.8 pts [6.6; 18.5] and +22.9 pts [14.3; 32.3].
- The draw-to-draw p = 1.000 remains in the seed table; it answers a different question.
- No new speech-to-text call.

## 2026-11-29, experiment: normalize after the bandpass

- No noise. The bandpassed signal was scaled so its active RMS equals the clean clip, then encoded at 6 kbps exactly as the other conditions.
- Result: 28 records, 27 unique; WER 21.8%, 21/28 correct, 7 correct-to-wrong, against 22%, 23/28, 5 without normalization (p = 0.016 vs 0.063).
- Level normalization does not recover the 6 kbps loss; the codec remains the cause. The rest of the chain is unchanged.

## 2026-12-01, Step 1a check: corpus audio quality and protocol fixes

- The 148 clips with audio were measured without listening: duration, active RMS, silence fraction, clipped fraction, sample rate, by engine and by voice. The report is `evals/improve-audio-qc.json`.
- No clip is empty, truncated, clipped or off its expected rate. Flags: 0. Piper writes 22.05 kHz, SAPI 16 kHz, the 29 existing clips 16 kHz.
- Duration by engine: existing 1.37 to 3.44 s (median 2.14), SAPI 1.69 to 3.81 s (median 2.97), Piper 1.42 to 5.59 s (median 2.17). Active RMS median: existing -18.3 dBFS, SAPI -18.4, Piper -14.8. Maximum silence fraction 0.533.
- Protocol fixed before Step 1b, in the same change as this entry: the DEV voice set (macOS + SAPI + Piper) differs from TEST (SAPI + Piper); French has one voice; Ukrainian is 40 of 72 TEST named cases; per-language results are exploratory and the primary criterion is the global correct rate; the TEST sealing rule allows aggregated counts per language and voice only, never per clip or per variant.
- Counts unchanged: DEV 60 places / 72 named cases / 40 no-target / 60 negatives; TEST 60 / 72 / 35 / 60; feature overlap 0. No speech-to-text call, no extraction call.

## 2026-12-01, Step 1b(a): DEV baseline

- Frozen split, DEV only, 76 audio cases: 72 named + the 4 existing no-target clips. Sends: 76 clean + 2 conditions x 2 seeds x 76 = 380. No TEST case, no text negative, no offline no-target case was read or sent.
- STT: 145 of the 380 sends came from the cache, all 29 existing clips on all 5 sends (29 x 5). The 47 generated clips were new: 235 provider calls. A 5-send smoke test before the run used 4 provider calls on i1 noise; the full run then hit those 4. Total DEV provider calls: 239. Remaining against 1,500: 1,261.
- Named clean: 44/72 = 61.1%, 0 confident false placements, 20 questions, 0 errors. Named 5 dB: 59/144 = 41.0%, 3 false; 0 dB: 47/144 = 32.6%, 4 false. All named sends (360): 150/360 = 41.7%, 7 false, 113 questions.
- Per draw: clean 44/72; 5 dB seed 20261128 30/72, seed 20261129 29/72; 0 dB seed 20261128 24/72, seed 20261129 23/72.
- Clean by language: en 16/23, uk 22/36, fr 6/13. Clean by voice: existing 21/25, Zira 4/6, David 3/5, Hortense 4/10, tetiana 6/9, lada 4/9, mykyta 2/8.
- 28 clean failures: 25 proper-name losses (24 generated + the existing i1) and 3 stateful track steps (t5, t7, t9) sent without their preparation, so the resolver lacked the track and the last position. Their transcripts are not name failures and the matcher cannot change them. Excluding the 4 track named cases: 43/68 = 63.2%.
- 4 empty transcripts, all at 0 dB and all Ukrainian (i7, kyiv-17 on both seeds, izium-29), with no provider error; counted as STT failures, not provider errors.
- The 4 no-target existing clips: clean 2/4; t4 and t8 need the track state, reported apart from the named rate.
- No protocol change, no variant run, no TEST read. Files: improve-dev-2026-12-01-16-21-15.jsonl, -summary.json and improve-intents-dev-2026-12-01-16-21-15.jsonl.

## 2026-12-01, correction: the 28 DEV clean failures

- The earlier line grouped 25 failures as proper-name losses. The correct split is: 20 name losses (19 generated + the existing i1), 5 questions with the name intact (7-0, 7-1, 15-0, 30-0, 32-0), and 3 stateful track steps without preparation (t5, t7, t9).
- The 5 intact-name questions are matcher-addressable: for 15-0, 30-0 and 32-0 the expected feature is already among the candidates; for 7-0 and 7-1 the name is intact but the expected pharmacy is not among the candidates.
- No transcript, score or file changed; only the wording of the journal.

## 2026-12-01, protocol: V0 control variant

- Added V0 before V1: normalise case, accents, typographic apostrophes, punctuation and hyphens, then require an exact match on the normalised name. No edit distance and no phonetic key.
- V0 is first in the tie order: V0, then V1, V2, V3. The decision rule and the variant list now name all four. No STT or extraction call; no budget change.

## 2026-12-01, Step 1b(a) correction: track preparation, exclusions, margin, false placements

- Replayed t4, t5, t7, t8 and t9 with their preparation steps, as the old harness did. Preparation uses the existing clean audio, so 0 provider STT calls and 0 new cache entries. The merged file has 380 rows and 380 intents, 0 errors.
- Corrected clean baseline: 47/72 = 65.3%, 0 confident false placements, 18 questions. By language: en 18/23, uk 22/36, fr 7/13. By voice: existing 24/25, Zira 4/6, David 3/5, Hortense 4/10, tetiana 6/9, lada 4/9, mykyta 2/8.
- Corrected noise: 5 dB 65/144 = 45.1%, 3 false; 0 dB 53/144 = 36.8%, 4 false; all named 360 = 165/360 = 45.8%, 7 false. The 4 no-target existing clips are now clean 4/4, 5 dB 8/8, 0 dB 5/8.
- STT unchanged: 239 provider calls for DEV (235 full run + 4 smoke test), 1,261 left. The replay itself made 0 provider calls.
- Exclusions from the clean-correct selection (25 clean failures): 5 name losses (i1, 3-0, 3-1, 17-0, 27-0), 18 questions with the name close or intact (normalised distance <= 0.35), 2 generic targets (Аптека, Пам’ятник), 0 track-state failures after preparation. The manual generic list is a common noun without a distinguishing proper name; no filter was applied to the split.
- Empty transcripts: 4, all at 0 dB and Ukrainian (i7, kyiv-17 on both seeds, izium-29), with no provider error. They are labelled `empty transcript` and counted apart; only i7 is on a clip that is correct on clean.
- Margin on the 47 clips correct on clean: 188 noisy rows (47 x 4), 74 failures. Close (name distance <= 0.35): 26, i.e. 13.8 points of 188; partial (0.35-0.70): 23; total loss (> 0.70): 24; empty: 1. At 5 dB: 15 close of 31 failures; at 0 dB: 11 close of 43. A matcher that recovers every close name gains at most 26 rows = 13.8 points on this selection, before any new false placement.
- The 7 confident false placements: i8 noise_5db@20261128 ("Passing the next intersection, heading west.", relative crossing, placed crossing/49.19088,37.27192); vincennes-1-0 noise_0db@20261128 ("Je suis devant le 10 Paris, Porte de Montreuil.", Ibis Paris Porte de Montreuil -> Porte de Montreuil); vincennes-1-1 noise_0db@20261129 ("Je suis très heureuse d'avoir été porte de Montreuil.", same expected -> Porte de Montreuil); vincennes-6-0 noise_5db@20261129 ("I'm at Raspail, Republic.", Raspail - République -> Rue Raspail); vincennes-12-0 noise_0db@20261129 ("I'm at Alphand.", Île Sud -> Avenue Alphand); kyiv-17-0 noise_5db@20261128 ("Який час? Клов.", Гала -> Клов); izium-38-0 noise_0db@20261129 ("Я біля Центрої.", Центральна -> Центр).
- Power, DEV selection: 47 clips over 40 places. Discordance 33% at 5 dB and 45.7% at 0 dB. Smallest detectable gain at 80% power, alpha 0.05 two-sided: 25.4 points at 40 places (5 dB), 30.0 (0 dB); at the full 60 places, 20.8 and 24.5. The protocol table at 15/25/35% discordance gives 14.0/18.1/21.4 points at 60 places (close to the 13/17/21 written before the split). The matcher comparison is underpowered for small gains.
- Added the false-placement warning to evals/radio-synthesis.md: 0/28 is not a zero risk; the exact 95% upper bound is about 3/28 = 11%, and the expanded DEV corpus has 7 in 288 noisy runs.
- The corrected file is improve-dev-2026-12-01-20-07-34.jsonl; the earlier improve-dev-2026-12-01-16-21-15.jsonl (44/72) is superseded and kept as the first run.

## 2026-12-01, Step 1b(b1): TEST clean only

- TEST generated named clips, clean condition only: 72 sends, 72 provider STT calls, 0 cache hits, 0 errors. No noise condition, no draw, no variant.
- Aggregates: 46/72 = 63.9% correct, 0 confident false placements, 17 questions, 9 unresolved, 0 empty transcripts. By language: en 6/16 (37.5%), fr 12/16 (75.0%), uk 28/40 (70.0%). By voice: David 3/8, Zira 3/8, Hortense 12/16, mykyta 9/14, tetiana 11/13, lada 8/13.
- The English clean rate is 6/16 on TEST against 18/23 on DEV. This is an aggregate difference between different generated cases and voices; no per-clip TEST result was read. The primary criterion remains the global rate.
- Sealed file: evals/improve-test-sealed-clean-2026-12-01-20-24-50.json, SHA-256 93257DAA28A80C838BD2140F9C6D2B69FE42E4A1E61E925CAA68E26FD3D03CF1, 74,451 bytes. It is git-ignored and was not opened. The aggregates file records the same hash. Commit 823eeb7.
- Budget: 239 DEV + 72 TEST = 311 provider STT calls used; 1,189 left of 1,500.
- Power recalculation with the real numbers. TEST clean leaves 46 clips correct on clean; the design has 72 clips over 60 places, and the number of places in the clean-correct selection is sealed. Using the DEV selection discordance (33% at 5 dB, 45.7% at 0 dB) and 80% power, alpha 0.05 two-sided: MDE 20.8 points at 60 places (5 dB) and 24.5 (0 dB); 23.7 and 27.9 at 46 clips; 25.4 and 30.0 at the DEV selection's 40 places. The protocol table at 15/25/35% discordance gives 14.0/18.1/21.4 points at 60 places. The matcher comparison can only detect large gains; the observed DEV discordance is higher than the table's middle rows.
- No TEST noise, no variant, no per-clip or per-variant TEST read. Step (b2) waits for approval.

## 2026-12-01, correction: empty transcripts labelled apart

- The four empty Ukrainian transcripts at 0 dB are now graded `empty_transcript` instead of question or unresolved: i7, kyiv-17 on both seeds and izium-29. Counts: 4 at 0 dB, 0 on clean and at 5 dB. They are counted apart from questions and unresolved, as requested.
- The clean baseline stays 47/72; the 7 false placements, the close/partial/lost margin and the power numbers are unchanged. The final DEV file is improve-dev-2026-12-01-20-27-06.jsonl; improve-dev-2026-12-01-20-07-34.jsonl is the same rows before the label.
- The first replay attempt hit a Mistral HTTP/2 ECONNRESET after 42 min on t8. It made 0 new STT calls and wrote no result. The rerun used a 90 s client timeout, one retry and incremental checkpoints; it made 0 provider calls.

## 2026-12-02, protocol amendment before any noisy TEST read

- Primary population: all named case-runs (clean, 5 dB, 0 dB), not only the clips correct on clean. Exclusions by motif are reported, not removed.
- Primary test: exact McNemar paired by place on the same stored intents; the 95% paired bootstrap over places remains the effect interval.
- Descriptive measures: close-name recall (normalised name distance <= 0.35) and false-match rate on the 60 negatives with the exact 95% upper bound; recovered and broken counts and the pipeline→matcher discordance.
- Adoption rule unchanged in substance: 95% lower bound > 0 and the guardrail; the McNemar test is the primary test, and a non-significant result is reported as "non démontré" with the descriptive measures.
- Why now: the earlier power calculation used the clean→noise discordance (33% at 5 dB, 46% at 0 dB on DEV), not the pipeline→matcher discordance. The maximum matcher margin measured on DEV is +13.8 points on clips correct on clean, below the 24-28 point minimum detectable effect. No noisy TEST result has been read; only the TEST clean aggregates were read, as the sealing rule allows.

## 2026-12-02, Step 2: V0-V3 offline on DEV

- Implemented `lib/geo/nameMatcher.ts`: V0 normalisation-exact, V1 folded edit distance, V2 language-specific phonetic key, V3 combined with a tighter rule for short names. `searchByName` uses `NAME_MATCHER` when set; the default is off, so the app is unchanged. 16 unit tests, including invented and close negatives.
- Method: matcher-level on the 305 stored DEV intent rows that carry a name query. The resolver name decision is simulated with `GOOD_SCORE=0.7` and `SCORE_MARGIN=0.1`; lastPosition and track state are not replayed, so the numbers are a matcher contrast, not a full resolver replay. 75 of the 380 rows have no extracted intent or no name query and are ties.
- Baseline off: 117/305 correct, 8 simulated named false placements, 16/60 false placements on negatives (26.7%, exact 95% upper bound 37.6%), total 24. Close-name recall 109/189 = 57.7%.
- V0: 92 correct, 14 named false, 0/60 false placements on negatives (upper 4.9%), total 14. Recovered 9, broken 34, net -25. Close recall 89/189 = 47.1%.
- V1, threshold 0.20: 138 correct, 15 named false, 19/60 false placements on negatives (31.7%, upper 42.9%), total 34. Recovered 32, broken 11, net +21. Close recall 135/189 = 71.4%.
- V2, key distance 1: 137 correct, 26 named false, 29/60 false placements on negatives (48.3%, upper 59.7%), total 55. Recovered 39, broken 19, net +20. Close recall 123/189 = 65.1%.
- V3, threshold 0.15 with key distance 1: 145 correct, 26 named false, 21/60 false placements on negatives (35.0%, upper 46.4%), total 47. Recovered 45, broken 17, net +28. Close recall 126/189 = 66.7%.
- Choice rule: only V0 stays within the baseline false total (14 <= 24), but V0 is worse than the current pipeline (92 < 117). V1, V2 and V3 improve the correct count and the close-name recall but exceed the guardrail (34, 55 and 47 false placements). **No variant is retained.**
- Pipeline→matcher discordance over all 380 rows, counting the 75 skipped rows as ties: V0/V1 43/380 = 11.3%, V2 58/380 = 15.3%, V3 62/380 = 16.3%. On the 305 matcher-evaluable rows: 14.1%, 19.0% and 20.3%. The net gains are +5.5, +5.3 and +7.4 points over 380 rows.
- No STT or LLM call. Files: improve-dev-2026-12-01-20-27-06-matcher.json, lib/geo/nameMatcher.ts, tests/nameMatcher.test.ts, scripts/eval-matcher-dev.ts.

## 2026-12-02, Step 3: TEST power with the measured matcher discordance

- DEV pipeline→matcher correctness discordance, counting the 75 rows without a name query as ties over the full 380 rows: V1 11.3%, V2 15.3%, V3 16.3%. On the 305 matcher-evaluable rows: 14.1%, 19.0% and 20.3%. Net gains over 380 rows: V1 +5.5, V2 +5.3, V3 +7.4 points; V0 -6.6.
- TEST has 46 clean-correct clips, 60 design places and 40 places in the DEV selection. Smallest detectable gain at 80% power, alpha 0.05 two-sided: V1 12.2 points at 60 places, 13.9 at 46 clips, 14.9 at 40 places; V2 14.1 / 16.1 / 17.3; V3 14.6 / 16.7 / 17.9.
- Every observed net gain is below its MDE. V1, V2 and V3 also fail the false-placement guardrail; V0 passes the guardrail but has a negative net gain. The maximum matcher margin (+13.8 points on clean-correct clips) is at the edge of V1's 60-place MDE, above the observed net gain and below the 46-clip MDE.
- Conclusion: (b2) is not worth the expense. No TEST noise run, no variant retained, no new STT or LLM call.

## 2026-12-02, radio synthesis: the 7 false placements are mostly partial name matches

- Five of the seven confident false placements on the expanded DEV corpus are partial name matches to a different gazetteer place: Porte de Montreuil instead of Ibis Paris Porte de Montreuil (2 runs), Rue Raspail instead of Raspail - République, Avenue Alphand instead of Île Sud, and Центр instead of Центральна. The sixth is a relative-position report (i8); the seventh is a substitution, "Клов" for "Гала".
- Added this list to `evals/radio-synthesis.md` as a limit of the current resolver's name matching: a contained name can win before the full name, and the qualifier that tells two places apart is not required. This is not only an STT problem.

## 2026-12-03, verification 1: the matcher simulation is invalid

- On the 305 named DEV rows that carry a name query, the simulation (searchByName + GOOD_SCORE + SCORE_MARGIN) agrees with the recorded pipeline outcome on 223/305 rows by category (73.1%) and 227/305 by correctness (74.4%). The threshold was 95%, so the simulation is invalid. The 55 named rows without a name query are ties.
- Replaced by the real resolver (`resolveReport`) on the stored intents, with the recorded mission state reconstructed: track list 1-4 for `vincennes-tracks`, BRAVO 2's last position at the Mairie for t5/t9, and a lastPosition update after each resolved report. The replay agrees with the recorded pipeline on 356/356 rows by category and by status (100%). The 4 rows with an empty transcript have no extracted intent and are ties. See `scripts/eval-matcher-resolver.ts` and `improve-dev-2026-12-01-20-27-06-matcher-resolver.json`.
- For the negatives, the name is cut from the template text and passed as `landmark_name`/`landmark_text` in a minimal position intent (relation at, no category) to the real resolver; no LLM extraction is used.

## 2026-12-03, verification 2: V0 and the real-resolver table

- The old V0 was exact-only. It dropped the current matcher's score, including the Ukrainian case variants and the spelling tolerance, so it broke 34 rows over 14 cases. The 10 distinct examples are in `improve-dev-2026-12-01-20-27-06-v0-broken.json`: i2 (Європейської -> Європейська), i3 (Свято-Вознесенського -> Свято-Вознесенський), i6 (центральній -> Центральна), k1 (Хрещатик, off ambiguous correct, old V0 resolved the wrong feature), vincennes-0-0 and -0-1 (Joffrey -> Joffre), vincennes-2-1 (Giraud -> Giroud), vincennes-10-0 (Pharmacy -> Pharmacie), kyiv-15-0 (partial building name), kyiv-18-0 (госпіталь -> госпіталь СБУ).
- Fix: `searchByName` now uses the current matcher score as a floor for every feature, and V0 adds the exact normalised match on top. A variant may add a match but never lower a current one. In the real-resolver table V0 is identical to off: 165 correct, 7 named false, 16/60 false placements on negatives, total 23, 0 recovered, 0 broken. The 34 broken rows are gone.
- Real-resolver table, 356 named rows with an intent (4 empty transcripts have no intent and are ties). The replay agrees with the recorded pipeline on 356/356 rows by category and by status:
  - off: 165 correct, 7 named false, 16/60 false placements on negatives (26.7%, exact 95% upper 37.6%), total 23, close recall 121/205 = 59.0%.
  - V0: 165, 7, 16, total 23, recovered 0, broken 0, close 59.0%.
  - V1 threshold 0.30: 191, 10, 20/60 (33.3%, upper 44.6%), total 30, recovered 26, broken 0, close 138/205 = 67.3%.
  - V2 key distance 1: 198, 13, 20/60 (33.3%, upper 44.6%), total 33, recovered 33, broken 0, close 135/205 = 65.9%.
  - V3 threshold 0.25 + key 1: 200, 13, 19/60 (31.7%, upper 42.9%), total 32, recovered 35, broken 0, close 136/205 = 66.3%.
- Choice rule: V1, V2 and V3 exceed the baseline false total (30, 33, 32 against 23); V0 is eligible but identical to the current pipeline. No variant is retained.
- Power with the real-resolver discordance over 360 named rows (the 4 empty rows are ties): V1 net +7.2 points, discordance 7.2%, MDE 9.7 at 60 places, 11.1 at 46 clips, 11.9 at 40 places; V2 +9.2, 11.0/12.5/13.4; V3 +9.7, 11.3/12.9/13.8. Every observed gain is below the MDE; (b2) remains not worth the expense. `improve-dev-2026-12-01-20-27-06-matcher-resolver-power.json`.

## 2026-12-03, verification 3: the 16 baseline false placements on negatives are all close names

- The 60 DEV negatives, through the real resolver with the current matcher (name cut from the template, minimal position intent, no LLM): close names 20, 16 resolved to a gazetteer place (false matches), 4 unresolved; invented names 20, 0 resolved, 20 unresolved; ambiguous names 20, 0 resolved, 20 ambiguous (the app asks).
- All 16 baseline false matches are one-letter variants of a known name: Chapelle Sainte-Bernadetta -> Sainte-Bernadette, Jardin Lebour-Araga -> Arago, Університеa -> Університет, Porte de Montempoivra -> Montempoivre, Crèche Miriam Makebo -> Makeba, etc. The invented and ambiguous negatives are safe.
- This is why V1, V2 and V3 add false matches on the close negatives when they lower the threshold, and why they fail the guardrail. Details: `improve-dev-2026-12-01-20-27-06-negatives-dev.json`.

## 2026-12-04, correction: the first simulation is withdrawn

- The first matcher-level simulation agreed with the recorded pipeline on only 73.1% of the 305 named rows with a name query. It is invalidated. Its numbers are **withdrawn**: V0 -25, V1 +21, V2 +20, V3 +28. They are superseded by the real-resolver table: V0 0, V1 +26, V2 +33, V3 +35.
- The column is **false placements sur négatifs /60** (false placements on negatives): a place is pinned for a name that does not exist. It is not a missed detection.
- The synthesis now states that "non démontré" means the observed gain is below the MDE and the guardrail is exceeded, not a zero effect; that the thresholds were chosen on DEV and the DEV gain is therefore optimistic; and that the 16 baseline false placements are all one-letter-close names, a structural trade-off rather than a threshold accident.
