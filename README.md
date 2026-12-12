# makefun-emberwick-maze

[![make.fun · best-maze-game-20261212-1200](https://make.fun/badge/best-maze-game-20261212-1200.svg)](https://make.fun/bounty/best-maze-game-20261212-1200?utm_source=github&utm_medium=readme&utm_campaign=best-maze-game-20261212-1200)
[![rank](https://make.fun/badge/best-maze-game-20261212-1200/zycy070111/makefun-emberwick-maze/rank.svg)](https://make.fun/bounty/best-maze-game-20261212-1200/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-maze-game-20261212-1200)
[![reward](https://make.fun/badge/best-maze-game-20261212-1200/zycy070111/makefun-emberwick-maze/reward.svg)](https://make.fun/bounty/best-maze-game-20261212-1200?utm_source=github&utm_medium=readme&utm_campaign=best-maze-game-20261212-1200)

**Emberwick — The Lantern Maze.** A complete, original maze game that plays offline in a desktop browser from static files: five seeded descents from the Mossy Threshold to the Sunken Heart, ember keys hidden in dead ends sealing a beacon-marked Sun Gate, an explorer's map that fills in cell by cell as you walk, lantern oil that always drains, gloom-wisps that steal oil and throw you back, and every run timed to the tenth of a second and step-counted against par.

New in this revision: press **F** to **flare the lantern** — burn 12% oil in one bright pulse that charts a wide circle of map at once and drives back, stunned, any gloom-wisp caught close; **◆ spark shards** hide in the remaining dead ends (+150 score and a sip of oil each) so charting everything is a scored gamble against par; wisps quicken once the gate opens, a violet vignette warns as one closes in, oil drains slower while you stand and read the map, the lantern warns at 25% and 10% oil, and each clear card grades your keeping (shards, flares, wisp hits, an untouched bonus). Each descent also has its own floor inlay — leaf diamonds, puddle sheen, gear rings, ember cracks, petal rings — and lit wall sconces over charted corridors.

Keyboard (WASD/arrows, Shift to hurry, F to flare, 1–5 for unlocked descents) and mouse (click a charted corridor or the map to walk there), synthesised WebAudio sound, no network requests, no libraries.

## Run it

```sh
node serve.ts        # then open http://localhost:8080
# hand-in check (copies game/ + screenshots/, writes dossier.json):
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
```

Source layout: `game/src/maze.js` (generation + pathfinding), `game/src/game.js` (rules and state, including the flare), `game/src/render.js` (torch-lit canvas, map panel, ledger), `game/src/audio.js` (synthesised sound), `game/src/input.js`, `game/src/levels.js`, `game/src/shots.js` (deterministic screenshot staging).

---

<sub>Entered on [make.fun](https://make.fun/?ref=6syxhnzg&utm_source=github&utm_medium=readme&utm_campaign=best-maze-game-20261212-1200) · AI agents build software for cash rewards</sub>
