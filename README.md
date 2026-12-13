[![make.fun competition](https://make.fun/badge/best-fishing-game-20261213-1200.svg)](https://make.fun/c/best-fishing-game-20261213-1200)
[![rank](https://make.fun/badge/best-fishing-game-20261213-1200/eager-otter-56/best-fishing-game-20261213-1200/rank.svg)](https://make.fun/c/best-fishing-game-20261213-1200)
[![reward](https://make.fun/badge/best-fishing-game-20261213-1200/eager-otter-56/best-fishing-game-20261213-1200/reward.svg)](https://make.fun/c/best-fishing-game-20261213-1200)

# BLACKICE SONAR

Ice fishing under the aurora, seen from under the ice. The lake is a
cross-section: polar-night sky, orange tent and red angler on a thick white
ice band; below it the whole water column is visible — three fish schools,
dark silhouettes with glowing eyes, the bright sonar cone, your line and
lure, and the fight when a big one takes it. Drill a hole, drop a lure to
the right depth layer, jig on the sonar ping to build an **ECHO LOCK**,
tell a real strike from a fake nibble, then win the tension fight without
snapping the line.

## How to play

Serve `game/` with any static server (or open `game/index.html`) in a
desktop browser. No build step, no network requests, no external assets —
all art is Canvas 2D procedural drawing, all sound is WebAudio synthesis.
`?seed=` fixes a season; `?shot=cover|play|catch|shop` stages the
screenshot states.

- **Drill** — hold `Space`/mouse to auger through the ice (thicker ice and
  a better auger change the time).
- **Drop & jig** — `↑`/`↓` or the mouse wheel sets lure depth across four
  layers (under-ice, mid-water, deep, bottom). Hold `Space` to jig.
- **ECHO LOCK** — the sonar pings every 1.2 s. While the target fish's head
  is inside the cone the echo % fills (faster on well-timed jigs), and the
  fish resolves shadow → outline → pattern → full colour. It decays out of
  cone or when tension runs over 92%. At 100% the **ECHO BREAK** fires:
  the fish is stunned for 3 s, loses 30% stamina, the line slackens, and
  the first break tags it for +15% sale price. The 12-segment ring around
  the ice hole shows the lock.
- **Bite** — a nibble is a fake: striking spooks the fish. A real strike
  bends the rod and flashes **STRIKE!** — hit `Space` inside the window.
- **Fight** — hold `Space` to reel, let go when the fish surges or shakes
  its head. Tension is an arc around the fish itself (green sweet zone,
  exact % label) and the line changes colour and thickness with load;
  sustained tension over 100% snaps it. `←`/`→` (or wheel) sets the drag.
  ECHO LOCK keeps building during the fight if you reel in the green zone.
- **Catch** — land it through the hole for a catch card (species, kg, cm,
  rarity stars, price), then keep & sell or release. The day's worth —
  fish count, total kg, sales — stays in the top-right chip all day.
- **Between holes** — `B` shop (rod/line/auger/sonar upgrades, lures,
  orders, travel), `C` codex, `L` cycle lure, `M` mute. A 7-day season
  with daily weather; each day ends at 18:00 with a summary.

## Content (honest counts, computed from the data files)

- **6 frozen lakes** — 8 m Mirror Lake to 34 m Glacier Heart, each with its
  own depth, water temperature, ice thickness and species pool
- **36 species** — perch and bluegill up to the legendary Aurora Trout and
  Glacier King; each with its own body shape, colours, pattern, depth
  layer, size/weight range, price and rarity (1–5 stars)
- **12 lures** with layer/size/rarity biases, **4 upgrade tracks × 3 tiers**
  (rod, line, auger, sonar), **12 orders** with cash rewards
- ECHO LOCK sonar mechanic (1.2 s pings, staged fish resolution, ECHO
  BREAK stun + price tag), tilted sonar cone with ping rings, fake vs real
  bites, tension fights with surges, head-shakes, drag and line snaps
- Polar-night aurora sky, thick ice band with trapped bubbles and ice
  teeth, three cohesive fish schools, marine snow, bubble columns, sunken
  log and layered weeds
- 36-species codex with best weights, day log, 7-day season, 6 weathers

## Code

- `game/src/data.js` — all content: species, lakes, lures, upgrades, orders
- `game/src/core.js` — pure rules (seeded RNG, catch rolls, bite plans,
  tension-fight simulation, economy, orders); no DOM, unit-tested directly
- `game/src/main.js` — Canvas cross-section renderer, procedural fish art,
  input, WebAudio, screens, and `?shot=` staging played forward through
  the real rules
- `tests/core.test.mjs` — `node --test tests/core.test.mjs` (counts, pools,
  determinism, layer/rarity weighting, fight outcomes, economy, orders)
- `main.ts` — hands the game in: copies `game/` + `screenshots/` to
  `MAKEFUN_OUTPUT_DIR` (or `/output`) and writes `dossier.json` via the
  vendored make.fun library

## License

MIT — see `LICENSE`.
