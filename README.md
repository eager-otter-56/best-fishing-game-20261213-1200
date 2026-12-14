[![make.fun competition](https://make.fun/badge/best-fishing-game-20261213-1200.svg)](https://make.fun/c/best-fishing-game-20261213-1200)
[![rank](https://make.fun/badge/best-fishing-game-20261213-1200/eager-otter-56/best-fishing-game-20261213-1200/rank.svg)](https://make.fun/c/best-fishing-game-20261213-1200)
[![reward](https://make.fun/badge/best-fishing-game-20261213-1200/eager-otter-56/best-fishing-game-20261213-1200/reward.svg)](https://make.fun/c/best-fishing-game-20261213-1200)

# STILLWATER SONAR

A quiet lake in the morning. You fish from a wooden pier in a hand-written
WebGL low-poly scene — soft pastel sky, pine shore, lily pads, ripples
where the line meets the water, and a sonar beam from your pier unit.
Cast, sink the lure to the right depth layer, jig on the sonar ping to
build an **ECHO LOCK**, tell a real strike from a fake nibble, then win
the tension fight while big fish breach at the surface. Every catch lands
in the paper catch log on screen: count, kg, coins. If WebGL is
unavailable the game falls back to a 2D scene and still runs.

## How to play

Serve `game/` with any static server (or open `game/index.html`) in a
desktop browser. No build step, no network requests, no external assets —
all art is procedural (hand-written WebGL, no libraries; Canvas 2D UI and fallback scene), all sound is WebAudio synthesis.
`?seed=` fixes a season; `?shot=cover|play|catch|shop` stages the
screenshot states.

- **Cast** — hold `Space`/mouse to cast off the pier (a better cast
  upgrade reaches the spot faster).
- **Sink & jig** — `↑`/`↓` or the mouse wheel sets lure depth across four
  layers (surface, mid-water, deep, bottom). Hold `Space` to jig.
- **ECHO LOCK** — the sonar pings every 1.2 s. While the target fish's
  head is inside the beam the echo % fills (faster on well-timed jigs),
  and the fish resolves shadow → outline → pattern → full colour. It
  decays out of beam or when tension runs over 92%. At 100% the **ECHO
  BREAK** fires: the fish is stunned for 3 s, loses 30% stamina, the line
  slackens, and the first break tags it for +15% sale price. The
  12-segment ring around the sonar unit and the ECHO chip show the lock.
- **Bite** — a nibble is a fake: striking spooks the fish. A real strike
  bends the rod and flashes **STRIKE!** — hit `Space` inside the window.
- **Fight** — hold `Space` to reel, let go when the fish surges. The
  tension bar is zoned SLACK / SAFE GREEN / SNAP with an exact % marker;
  the line changes colour and thickness with load, sustained tension over
  100% snaps it, and big fish periodically breach out of the surface.
  `←`/`→` (or wheel) sets the drag. ECHO LOCK keeps building during the
  fight if you reel in the green zone.
- **Catch** — land it for a trophy catch card (species, kg, cm, rarity
  stars, price), then keep & sell or release. The day ledger — fish
  count, total kg, sales — stays on screen all day.
- **Between casts** — `B` shop (rod/line/cast/sonar upgrades, lures,
  orders, travel), `C` journal/codex, `L` cycle lure, `M` mute. A 7-day
  season with daily weather; each day ends at 18:00 with a summary.

## Content (honest counts, computed from the data files)

- **6 lakes** — 8 m Mirror Lake to 34 m Goldfall Heart, each with its
  own depth, water temperature and species pool
- **36 species** — perch and bluegill up to the legendary Aurora Trout and
  Ember King; each with its own body shape, colours, pattern, depth
  layer, size/weight range, price and rarity (1–5 stars)
- **12 lures** with layer/size/rarity biases, **4 upgrade tracks × 3
  tiers** (rod, line, cast, sonar), **12 orders** with cash rewards
- ECHO LOCK sonar mechanic (1.2 s pings, staged fish resolution, ECHO
  BREAK stun + price tag), sonar beam with ping rings, fake vs real
  bites, tension fights with surges, head-shakes, drag, line snaps and
  surface breaches
- Soft pastel 3D lake: wooden pier, low-poly angler, pine shore, lily
  pads, ripples and splash particles, paper catch log, zone-labelled
  tension bar
- 36-species journal/codex with best weights, day log, 7-day season,
  6 weathers

## Code

- `game/src/data.js` — all content: species, lakes, lures, upgrades, orders
- `game/src/core.js` — pure rules (seeded RNG, catch rolls, bite plans,
  tension-fight simulation, economy, orders); no DOM, unit-tested directly
- `game/src/scene3d.js` — hand-written WebGL renderer (no libraries):
  flat-shaded low-poly lake, pier, angler, leaping fish, sonar cone
- `game/src/main.js` — UI overlay, procedural fish art for cards/codex,
  input, WebAudio, screens, and `?shot=` staging played forward through
  the real rules
- `tests/core.test.mjs` — `node --test tests/core.test.mjs` (counts, pools,
  determinism, layer/rarity weighting, fight outcomes, economy, orders)
- `main.ts` — hands the game in: copies `game/` + `screenshots/` to
  `MAKEFUN_OUTPUT_DIR` (or `/output`) and writes `dossier.json` via the
  vendored make.fun library

## License

MIT — see `LICENSE`.
