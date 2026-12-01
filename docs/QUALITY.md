# Building a Sound Bank patch

**Your name beside a playable sound effect.** Sound Bank shows your public handle beside the accepted patch where visitors play the effect and see its waveform. The credit stays with that sound and appears on your contributor page.

Choose an open pad and read its listening brief. Think through the first contact, the body that follows and the last sound before silence. In a compact click those roles can start together. In a jump or alarm, a second entrance can change the direction of the effect. The item's base-branch spec supplies its limits.

| Minimum unless marked as a range | Starter | Standard | Showcase |
| --- | ---: | ---: | ---: |
| Distinct audible voices | 3 | 3 | 4 |
| Separated entrances | 1 | 2 | 3 |
| Longest voice as a percentage of shortest | 150% | 170% | 195% |
| Distance from other patches, out of 100 | 6 | 8 | 10 |
| Duration range, ms | 40–260 | 120–650 | 260–2000 |
| RMS range, PCM units | 900–7600 | 1300–6900 | 1800–6000 |
| Points on contribution pads | 1 | 3 | 6 |

## What the checker hears

Each source plays alone through the patch filter. A voice needs at least one hundredth of the strongest solo voice’s energy over the patch. Among qualifying voices, a pair using the same wave, nearly the same pitches and an onset less than 8 ms apart can count only once. Near pitches at both ends are within a factor of 1.125. A split gain slider or a barely audible eighth layer buys little. A separate noise strike, pitched body and quieter resonator can all count in one click.

Sort the surviving voices by start time. Count the first entrance and then each entrance at least 8 ms from the last counted one. For length, add attack, hold and release for each voice and divide the longest by the shortest. Delay and the silence after the patch do not extend a voice. Deliberately contrast a tap with a ring, or a short reply with a sustained call.

The checker compares the rendered, trimmed waveform to **every accepted patch**, including archival sounds. It compares active length, the energy contour in twelve time bins, and the autocorrelation measurements across four quarters. The original near-copy rule in the [format reference](FORMAT.md) still applies. The distance score gives 30 points to the absolute length difference divided by the longer length, 30 to the summed energy-bin differences divided by 96, and 40 to the summed correlation differences divided by 448. The larger applicable distance minimum of the pair governs admission. Changing a title, the order in the file or the overall gain rarely changes what a visitor hears. On a distance rejection, change the relationship between the attacks or the pitch and texture of the tail.

Every patch still has to render without clipping, excessive DC or excess silence, inside the slot’s RMS and duration ranges. Allow 20–100 ms of exact silence after the last sample. The format guide gives the filtering, trimming, fingerprint and boundary rules.

## Local check

Save the one patch at the assigned path. For pad x007 run the following from the project root.

```sh
node tools/desk-check/local.mjs sounds/x007.json
```

A passing result begins with `ACCEPTED:`. A rejection names the measurement to change. Audition the result as well. The checker cannot decide whether a sound reads as a latch, a landing or an alarm.

## Three arrangements to study

| Tier | Passing patch | Rejected variation |
| --- | --- | --- |
| Starter | [Porcelain Lift](../test/fixtures/patches/x007.json) adds two pitched accents to the pickup. Three voices enter at three distinct times, and the longest lasts 252% as long as the shortest. | [Single sweep](../test/fixtures/patches/lazy-x007.json) keeps the rising triangle. Its one qualifying voice leaves it two short. |
| Standard | [Twin Lanterns](../test/fixtures/patches/x014.json) leads with a bright saw and staggers three triangle voices. The four entrances let the second glint rise out of the first. | [Stacked chord](../test/fixtures/patches/lazy-x014.json) starts every voice together. It has enough voices but only one of the two required entrances. |
| Showcase | [Station Triplet](../test/fixtures/patches/x024.json) sounds two calls before the low, falling answer. Four voices qualify, with three entrances and a 352% length ratio. | [Two calls](../test/fixtures/patches/lazy-x024.json) collapses the first two calls into one. Even with five source definitions it has only two of the three required entrances. |

To try the passing starter without placing anything in a desk slot, run `node tools/desk-check/sound.mjs test/fixtures/patches/x007.json`. This compares the patch against your current local collection. The six calibration tests use fixed seed references so that filling a pad later preserves the teaching examples.

## Limits and earlier admissions

A patch occupies at most 4,096 bytes. The mixed render and fingerprint keep their original 640,000-iteration reservation. For voice analysis the checker renders at most eight isolated sources of at most 32,000 samples each. Generating, filtering and measuring those eight tracks takes at most 768,000 frame visits. The checker sorts at most eight events and makes at most 28 pair comparisons while grouping voices. Each distance calculation compares one active length, twelve energy bins and 28 correlation bins. There are 33 legal pad names. An unreadable or invalid reference stops the check.

The trusted base checkout supplies the slot limits, the sounds used as neighbours and [the archive of earlier admissions](../desk/legacy.json). When publishing, an exact match to the recorded ID and SHA-256 digest receives its original signal checks. A fresh submission always faces its current limits, including on a reopened pad. Every archived waveform still participates in copy and distance checks for new sounds.
