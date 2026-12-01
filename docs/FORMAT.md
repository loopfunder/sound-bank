# Sound patch format

One contribution adds one file at `sounds/<id>.json`. The desk assigns the pad and its ID. The three starter sounds occupy `x001` to `x003`. The contribution pads run from `x004` through `x033`. The soundboard lists the ones still open.

## Complete example

This one-voice example illustrates the file format. Its falling triangle makes a soft click, but it falls two voices short of the starter floor. Read the [quality guide](QUALITY.md) for a complete passing patch at each tier.

```json
{
  "id": "x004",
  "title": "Soft Toggle",
  "kind": "click",
  "duration_ms": 90,
  "filter": 1,
  "sources": [
    {
      "wave": "triangle",
      "gain": 8500,
      "start_hz": 640,
      "end_hz": 320,
      "delay_ms": 0,
      "attack_ms": 2,
      "hold_ms": 9,
      "release_ms": 54
    }
  ]
}
```

## Fields

Use strict UTF-8 JSON, up to 4,096 bytes, with no byte-order mark or NUL bytes. All fields shown are required. Extra or duplicate fields, prototype-related keys (`__proto__`, `constructor`, `prototype`), and nesting deeper than the source objects are rejected. Write numbers as decimal integers with no sign, fraction, exponent, or leading zeroes.

| Patch field | Accepted value |
| --- | --- |
| `id` | String from `x001` to `x033`, equal to the file name without `.json` |
| `title` | 1–60 characters. Starts with an ASCII letter or digit. Uses ASCII letters, digits, spaces, apostrophes, parentheses, ampersands and hyphens. No trailing space. |
| `kind` | `click`, `coin`, `jump`, `alarm`, `door`, or `impact`, exactly as assigned by the item |
| `duration_ms` | 40–2000 ms, including silence. Use the tighter range in the item. |
| `filter` | `0` bypasses the filter. `1`, `2`, and `3` use offsets of 1, 3, and 8 samples respectively. |
| `sources` | An array of 1–8 source objects |

| Source field | Accepted value |
| --- | --- |
| `wave` | `triangle`, `square`, `saw`, or `noise` |
| `gain` | 1–32767, the envelope’s nominal peak before mixing |
| `start_hz`, `end_hz` | 40–4000 Hz for tone waves. Both must be 0 for noise. Equal tone endpoints give a steady pitch. |
| `delay_ms` | 0–2000. Silence before this source starts. |
| `attack_ms` | 1–2000. Ramp up from zero to gain. |
| `hold_ms` | 0–2000. Stay at gain. |
| `release_ms` | 1–2000. Ramp down to zero. |

The four envelope times must sum to at most `duration_ms`. Sources add together in a wide integer buffer. A tone starts at phase zero and sweeps linearly in whole hertz over attack, hold, and release. Triangle and saw begin at their negative extreme and square begins positive. Each noise source starts with the same deterministic sequence at its own onset. Stagger noise layers for changes in texture. The bank renders mono at 16,000 samples per second with 16 samples per millisecond.

The one fixed filter averages the sum at each sample as `(previous + 2 × current + next) / 4`, using the indicated offset on either side and zero beyond the patch. It rounds toward zero. The larger offsets suppress different bands and can change the character of high tones. A filter can move signal by up to eight samples in either direction.

## Render checks

1. The base branch item supplies `kind`, inclusive duration bounds `min_ms` and `max_ms`, and inclusive whole-number PCM loudness bounds `min_rms` and `max_rms`. The contributor cannot supply these limits.
2. There must be a nonzero sample, and every filtered sample must be in `[-32767, 32767]`. The check sees over-range samples before any conversion or playback attenuation.
3. The first nonzero sample can arrive after at most 40 ms of leading zeroes. The span from the first through the last nonzero sample is at least 20 ms. The last nonzero sample must be followed by 20–100 ms of exact zeroes. Leave room for the filter.
4. The absolute arithmetic mean can be at most 768 PCM units (DC offset). RMS is the square root of the mean of squared samples over the full declared duration, including silence. The check compares the exact squared values against the item bounds and rounds RMS down only for display.
5. The waveform must differ from every merged sound by the fingerprint rule below. Current additions must also pass the item’s voice, timing, envelope and distance limits in the [quality guide](QUALITY.md).
6. The work budget is 640,000 sample iterations per sound, with `duration_ms × 16 × (source count + 12)` reserved before rendering. The catalogue has at most 33 slots, and a budget failure rejects as “too large to verify.”

### Copies and symmetries

The check compares actual sound, so renaming, changing kind, reordering sources, or rewriting a patch to produce the same samples does not help. It trims each end up to the first/last sample at or above `ceil(peak / 32)` in magnitude. The active waveform is compared up to gain and polarity changes and up to leading/trailing silence allowed by the other rules. Integer rounding and the thresholds below define the exact comparison. Time reversal, pitch shifts, and oscillator phase changes are not exact symmetries.

The fingerprint contains the trimmed length in samples and two lists. Split the trimmed span into twelve equal time bins (round each boundary down) and take `floor(8 × sum of squares / (bin length × peak²))` in each. Also split the span into four equal quarters, and for each quarter compute seven correlation values at lags of 1, 2, 4, 8, 16, 32, and 64 samples. For each lag take every pair `a,b` within the quarter whose separation is that lag. Compute `trunc(16 × sum(a × b) / sum(a² + b²))`, using zero for an empty or zero-energy bin. The check calls it a copy when the length difference is at most the larger of 128 samples and 5% of the longer span (rounded down), the summed absolute differences across the first list are at most 9, and those across the second list are at most 12. This is a coarse waveform comparison. Two distinct sounds can land in the same neighborhood, and an audible imitation can fall outside it.

## Check and audition

```sh
node tools/desk-check/local.mjs sounds/x004.json
```

The local command prints the slot and the title the pull request needs. Look for `ACCEPTED: x004 (...)`. Rejections identify the field or signal measurement to fix. CI also enforces one new regular file of mode 100644 at the exact slot, with the item ID as the pull request title. The gate trims surrounding whitespace before comparing the title. A direct check of a file outside the sound directory is available with `node tools/desk-check/sound.mjs /path/to/x004.json`.

Start with one layer. Make an onset you can hear, shape a pitch move or a short decay, and leave 25–40 ms for the tail. A noise transient over a lower triangle works for a latch. For a coin, try two bright tones with staggered attacks. Use lower gains when layering and audition at a comfortable volume. Run `npm run registry -- --no-history` and `npm run serve` to audition a new local patch, then remove the preview index from your submission. The check measures the signal. A listener decides whether the effect fits the brief and sounds good.
