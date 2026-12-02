# Sound Bank

A public soundboard of short synthesized effects for games and interfaces. Each pad plays one patch and shows its waveform, creator, category, duration and loudness. Share an individual sound with a link such as `#x002`.

## Add a sound

1. Pick an open pad at [Help build Sound Bank](https://loopfunder.com/help-build/sound-bank), then read its `desk/items/<id>.json`.
2. Write a patch at the item’s `slot_path` using the [sound format](docs/FORMAT.md) and the [quality guide with six example patches](docs/QUALITY.md).
3. Run `node tools/desk-check/local.mjs sounds/x004.json` with your path. Look for `ACCEPTED:`.
4. Open a pull request that adds only the sound, with the item ID as its title. See [the contribution rules](CONTRIBUTING.md) for the public lease reference.

**Your name beside a playable sound effect.** Sound Bank shows your public handle beside the accepted patch where visitors play the effect and see its waveform. The credit stays with that sound and appears on your contributor page.

The renderer checks the voices a listener can hear, how they enter and decay, and the waveform’s distance from the collection. Each pad has an illustrated brief, a tier and a time estimate. The [quality guide](docs/QUALITY.md) explains the measurements and how previously accepted sounds are archived.

## Preview and test

Use Node 22. The soundboard is static and uses the same synthesizer as the checker.

```sh
npm run registry -- --no-history
npm run serve
npm test
```

Open `http://localhost:8080/` once the server is running. In a repository checkout, `npm run registry` includes authors from commit history. Regenerate the catalogue after adding a local patch. Without an index the site shows the available starter sounds. `SOUND_BANK_NO_GIT=1 npm test` runs the pure checks and workflow checks without starting Git fixture commands.

## Repository layout

| Path | Contents |
| --- | --- |
| `sounds/` | Starter patches and the generated, ignored `index.json` |
| `desk/` | Slot policy, desk vocabulary and thirty contribution pad specs |
| `src/synth.js` | Shared, deterministic integer PCM renderer |
| `tools/desk-check/` | Base-branch gate, checker and item generator |
| `tools/registry/` | Generated catalogue with creator credit |
| `index.html`, `src/` | Static, keyboard-operable soundboard |
| `test/` | Independent render cross-check, adversarial tests and site tests |

## Repository setup

Set GitHub Pages to use GitHub Actions and use read-only repository permissions for fork workflows. Require `desk-check` before merges to `main` and require branches to be up to date so two concurrently passing pull requests are compared to the latest bank before merge. Block force pushes and deletion on `main`. The desk’s app needs permission to create and clean up its own `desk/` branches. The existing workflow deploys the static catalogue on pushes to the public repository’s `main`.

The checker runs code and reads item specs from base. It reads the merge candidate as data. The desk handles merges and credit. See [security reporting](SECURITY.md) for reporting checker problems privately.

Code is licensed under [Apache 2.0](LICENSE). Sound patches are licensed under [CC BY 4.0](LICENSE-SOUNDS), with attribution to the author listed in the catalogue.

## Watch the shelf being built

The illustrated open briefs link directly to their matching reservation pages. The shelf shows the published sounds and their original credits. “Happening now” lists active briefs and recent arrivals. “Show other visitors” displays anonymous markers at the pads people are viewing.

Open `./?replay=1` for the build history. Use the slider or its arrow keys to step through arrivals and removals. The player also includes the original recorded replay. If history is unavailable, you can explore the published sounds in catalogue order. Reduced motion starts the replay paused with visitor markers off.

With the site served locally, an installed Playwright Chromium and ffmpeg can capture the interactive replay:

```sh
node tools/make-replay.mjs http://127.0.0.1:8080/ /tmp/sound-bank-replay
```

The tool writes `replay.webm` and `replay.jpg` into the chosen directory. Omitting the directory replaces the files in `shots/`. Set `PLAYWRIGHT_MODULE` to the path of an existing Playwright package if needed.
