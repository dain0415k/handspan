# Handspan

**Play any keyboard game with one hand.** Handspan watches one round of how you play, learns which actions you press most, hold longest and press together, and builds a one-handed key layout that fits your hand. It exports an AutoHotkey script so the layout works in any Windows PC game.

![Handspan cover](media/cover.png)

## Why

PC games assume two hands: WASD on the left, more actions on the right. Someone with one usable hand, a cast, a tremor, or a hand that tires quickly is left remapping keys by hand. Moving each action to the nearest free key looks fine on paper, but it often puts two keys you hold together under the same finger, and the round falls apart in the first fight.

Handspan treats the layout as an optimization problem over *how you actually play*, not over the list of actions.

## How it works

1. **Record or describe.** Play a 60-second round of the built-in test game, *Lantern Run*, with its normal keys, or, if two hands aren't an option, with a one-hand starter layout built from a generic guess. Every round you play (including rounds on your new layout) is added to what Handspan has learned. It logs only action names and timestamps, never what you type elsewhere. For any other game, describe its controls in plain lines such as `Attack = J, constant, mash, with Move`, or start from a preset with the default keys of Minecraft, Stardew Valley or VALORANT.
2. **Build a play profile.** For each action: presses per minute, seconds held, fast repeats. For each pair of actions: how often they are held at the same time (chords) and pressed within 220 ms of each other (rolls).
3. **Model the hand, and learn it.** Keys are placed in key-width units. Each finger has a resting key and an effort weight (pinky 1.7, ring 1.3, others 1.0). Effort grows with the distance from the resting key. An optional 30-second **hand check** has you tap each finger's key for 5 seconds; Handspan measures each finger's tapping speed and steadiness, compares it with how fast that finger usually is relative to the index finger, and learns personal weights (shrunk toward the defaults when there are few taps). A finger that can't keep a rhythm gets almost nothing to do. Settings: left or right hand, how far the hand can stretch, and an option to leave the pinky out.
4. **Search.** For each resting position (normal and one key over, the way many players rest on ESDF) and each WASD-shaped movement cluster that fits, simulated annealing places the remaining actions. The cost adds press, hold and mash effort, a large penalty when two keys held together land on one finger, a smaller one for linked fingers (ring with middle or little), and a penalty for fast same-finger rolls. Locked keys stay where you put them.
5. **Check it on your own play.** The replay check plays your recorded rounds back through a one-hand model: each finger holds one key at a time, a press whose fingers are all busy waits, reaching a far key takes longer, and moving the same finger to a different key right after using it costs extra time. It reports how late your presses would land on each layout, using your own timing rather than luck in the game.
6. **Explain and export.** The page shows the layout on a keyboard colored by finger, the numbers against a nearest-free-key remap, short reasons for the biggest changes, and downloads: an AutoHotkey v2 script (with F12 to switch it off), a JSON file and a cheat sheet. Then you can play the same round again with the new keys and compare.

## Results on the sample recording

The sample is a scripted bot round of Lantern Run (about 30 seconds), included so the app can be tried without playing.

| Hand | Layout | Finger effort | Two keys held on one finger, per minute |
|---|---|---|---|
| Left | Nearest free key | 1020 | 62 |
| Left | **Handspan** | **442 (−57%)** | **16** |
| Right | Nearest free key | 1909 | 196 |
| Right | **Handspan** | **452 (−76%)** | **16** |

With the game's own keys, 4 of the 9 actions are out of reach for either hand.

**Replay check, on play the optimizer did not see.** The layout was fitted to the first half of the recording, and the second half was replayed through the one-hand model:

| Hand | Layout | Presses more than 100 ms late | Average delay |
|---|---|---|---|
| Left | Nearest free key | 22% | 67 ms |
| Left | **Handspan** | **6%** | **28 ms** |
| Right | Nearest free key | 52% | 147 ms |
| Right | **Handspan** | **6%** | **27 ms** |

![Replay check, left hand](media/replay-check.png)

**Across 100 player styles.** `node bench/population.mjs` makes 100 simulated players with different reaction speeds, aggression, shielding, dashing and tapping habits. Each one is recorded for one round, Handspan fits a layout to that round, and a different round is replayed through the one-hand model. It also compares a good *generic* one-hand preset: the same optimizer fitted to a generic description of an action game, which shows what learning the player adds.

| Hand | Nearest free key | Generic one-hand preset | **Handspan (fitted to the player)** |
|---|---|---|---|
| Left: late presses, median | 25% | 8% | **4%** |
| Right: late presses, median | 56% | 8% | **4%** |

Handspan has fewer late presses than the nearest free key for all 100 players on both hands, and fewer than the generic preset for 84% of player-hand pairs.

![100 player styles](media/population.png)

The replay check is a model too, not a user study: it shows where a layout makes fingers collide, but real players will differ.

**Search quality and speed.** On the sample, the default search (about 0.15 s in Node) finds the same cost as the best of 12 runs that are 16 times longer, for the left hand, the right hand, and the no-pinky setting. The search compiles the profile into lookups once per hand, which made it about 4 times faster with identical results.

![Before and after, left hand](media/before-after-left.png)

## Run it

No build step and no dependencies.

```bash
npx serve .        # or any static server, then open the printed address
npm test                    # 20 tests with Node's built-in test runner (Node 18+)
node bench/population.mjs   # the 100-player check (about 15 s)
```

## Using the AutoHotkey script

Install [AutoHotkey v2](https://www.autohotkey.com/) on Windows, double-click the downloaded `.ahk` file, and start the game. F12 switches the remap on and off. To limit it to one game, uncomment the `#HotIf WinActive(...)` line and enter the game's `.exe` name. Some online games with anti-cheat don't allow input remappers, so check the game's rules first.

## Responsible design

- **Private by default.** Everything runs in the browser. Recordings never leave the page, and only game actions are logged, not keystrokes outside the game.
- **Measured, not assumed.** The hand check adapts the model to the person in front of it instead of a textbook hand, and its results are shown in plain words.
- **The player stays in charge.** Every key can be locked, and the reasons are shown in plain words so a suggestion can be judged, not just accepted.
- **Honest limits.** The hand model is a simple geometric estimate, not a medical assessment. Anyone with pain or a recent injury should check their setup with an occupational therapist. The description mode estimates play from words, so it is less exact than a recording.

## Project layout

```
index.html, style.css     page
src/keyboard.js           key positions and the hand model
src/calibrate.js          hand check: learns finger weights from a tapping test
src/profile.js            play profile from a recording or a description
src/optimizer.js          cost function, annealing search, nearest-free baseline, explanations
src/simulate.js           replay check: plays a recording back through a one-hand model
src/presets.js            default keys of a few popular games, as starting descriptions
bench/population.mjs      100 simulated player styles, fitted and replayed on unseen rounds
src/game.js               Lantern Run (simulation separate from drawing, so it runs in tests)
src/export.js             AutoHotkey v2, JSON and cheat sheet
src/app.js                page controller
samples/                  sample recording
tests/                    engine tests
```

## License

MIT
