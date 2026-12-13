// BLACKICE SONAR — pure rules. No DOM, no timers: every random draw comes
// from a seeded RNG passed in, so the same seed replays the same season and
// the node tests can drive the exact code the browser runs.

import { SPECIES, LAKES, LURES, UPGRADES, ORDERS, WEATHERS } from './data.js';

// ------------------------------------------------------------------- RNG
export function hashSeed(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function makeRng(seed) {
  let a = (typeof seed === 'string' ? hashSeed(seed) : seed >>> 0) || 1;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    range: (lo, hi) => lo + next() * (hi - lo),
    int: (lo, hi) => lo + Math.floor(next() * (hi - lo + 1)),
    pick: (arr) => arr[Math.floor(next() * arr.length)],
    chance: (p) => next() < p,
  };
}

// --------------------------------------------------------------- species
export function speciesForLake(lakeIdx) {
  return SPECIES.filter((s) => s.lakes.includes(lakeIdx));
}

const RARITY_WEIGHT = [0, 100, 42, 15, 4.5, 1.1];

// Weight of one species in the bite roll: rarity base, how well the lure's
// depth layer matches the species' layer, and the lure's rarity boost.
export function speciesWeight(sp, lure, lureLayer) {
  let w = RARITY_WEIGHT[sp.rarity];
  const d = Math.abs(sp.layer - lureLayer);
  w *= d === 0 ? 3.2 : d === 1 ? 1.0 : 0.22;
  if (lure.layer >= 0 && lure.layer === sp.layer) w *= 1.8;
  w *= Math.pow(1 + lure.rare * 6, sp.rarity - 1);
  return w;
}

export function priceFor(sp, kg) {
  const rarityMult = [0, 1, 1.25, 1.7, 2.1, 2.9][sp.rarity];
  return Math.max(2, Math.round(kg * sp.ppk * rarityMult));
}

// Roll the fish that takes the lure. cm is skewed small; a big-size lure
// shifts the roll up. kg follows the cube of length against the species max.
export function rollCatch(rng, lakeIdx, lure, lureLayer) {
  const pool = speciesForLake(lakeIdx);
  let total = 0;
  const weights = pool.map((sp) => {
    const w = speciesWeight(sp, lure, lureLayer);
    total += w;
    return w;
  });
  let roll = rng.next() * total;
  let sp = pool[pool.length - 1];
  for (let i = 0; i < pool.length; i++) {
    roll -= weights[i];
    if (roll <= 0) { sp = pool[i]; break; }
  }
  const skew = Math.pow(rng.next(), lure.size > 0 ? 1.15 : lure.size < 0 ? 2.2 : 1.7);
  const cm = Math.round((sp.cmMin + (sp.cmMax - sp.cmMin) * skew) * 10) / 10;
  const kg = Math.round(sp.kgMax * Math.pow(cm / sp.cmMax, 3) * 100) / 100;
  return { species: sp, cm, kg: Math.max(0.05, kg), price: priceFor(sp, Math.max(0.05, kg)) };
}

// How long until something bites, and whether the first touch is a fake.
// Better layer match + livelier weather = faster, more honest bites.
export function bitePlan(rng, lure, weather, layerMatch) {
  const base = rng.range(2.6, 6.5);
  const seconds = Math.max(1.2, base / (weather.bite * (layerMatch ? 1.5 : 0.75) * (1 + lure.rare)));
  const fakeProb = Math.max(0.12, 0.42 - lure.rare - (layerMatch ? 0.1 : 0));
  return { seconds, fake: rng.chance(fakeProb) };
}

// -------------------------------------------------------------- ECHO LOCK
// The signature mechanic. The sonar pings every 1.2 s. While the target
// fish's head is inside the cone the echo fills — faster on a well-timed
// jig — and it decays out of cone or when tension runs too hot. At 100%
// the ECHO BREAK fires: the fish is stunned, loses stamina, the line
// slackens, and the first break tags it for +15% sale price. The echo
// percentage also drives how resolved the fish looks: shadow, outline,
// pattern, full colour.
export const ECHO_PING_SEC = 1.2;

export function createEcho() {
  return {
    pct: 0,          // 0..100 lock strength
    pingT: 0,        // seconds since the last ping
    pings: 0,        // total pings fired (drives the ring animation)
    breaks: 0,       // ECHO BREAKs landed on this fish
    tagged: false,   // +15% price tag already applied (once per fish)
    stunT: 0,        // seconds of stun remaining
    flashT: 0,       // seconds of break-flash remaining (rendering)
  };
}

// 0 shadow · 1 outline · 2 pattern · 3 full colour
export function echoStage(pct) {
  return pct < 25 ? 0 : pct < 55 ? 1 : pct < 85 ? 2 : 3;
}

// Advance the echo dt seconds. input: {inCone, jigging, jigPulse, tension}.
// jigPulse is the edge of a jig stroke (the well-timed tap). Returns event
// strings: 'ping' when a ping fires, 'break' when the lock hits 100%.
export function echoStep(e, input, dt) {
  const events = [];
  e.pingT += dt;
  if (e.pingT >= ECHO_PING_SEC) {
    e.pingT -= ECHO_PING_SEC;
    e.pings += 1;
    events.push('ping');
    if (input.inCone) e.pct += 3;            // a clean return off the fish
  }
  if (input.inCone) {
    e.pct += dt * (input.jigging ? 8.5 : 5);
    if (input.jigPulse) e.pct += 5;          // jigged right on the echo
  } else {
    e.pct -= dt * 7;                          // the fish slips the cone
  }
  if ((input.tension || 0) > 92) e.pct -= dt * 11;   // a screaming line blurs it
  e.stunT = Math.max(0, e.stunT - dt);
  e.flashT = Math.max(0, e.flashT - dt);
  e.pct = Math.min(100, Math.max(0, e.pct));
  if (e.pct >= 100) {
    e.breaks += 1;
    e.stunT = 3;
    e.flashT = 0.9;
    e.pct = 35;                               // lock partially holds after
    events.push('break');
  }
  return events;
}

// Apply an ECHO BREAK to a live fight: stun, stamina -30%, tension forced
// down, and the once-per-fish +15% price tag. Returns true if tagged now.
export function applyEchoBreak(fight, echo) {
  fight.stunT = Math.max(fight.stunT || 0, 3);
  fight.stamina = Math.max(0, fight.stamina * 0.7);
  fight.tension = Math.min(fight.tension, 38);
  fight.surgeT = 0;
  fight.shakeT = 0;
  fight.nextSurge = Math.max(fight.nextSurge, 3.2);
  if (!echo.tagged) {
    echo.tagged = true;
    fight.fish.price = Math.round(fight.fish.price * 1.15);
    return true;
  }
  return false;
}

// Tag a not-yet-hooked fish (break during the jig): same +15%, once.
export function tagEchoFish(fish, echo) {
  if (echo.tagged) return false;
  echo.tagged = true;
  fish.price = Math.round(fish.price * 1.15);
  return true;
}

// ------------------------------------------------------------------ fight
// The tension fight. tension is % of line strength; over 100 the line is
// living on borrowed time. Reeling gains line and raises tension; letting
// go lets the drag slip (tension falls, a surging fish takes line back).
// Drag (0..1, player-set) trades reel speed against tension.
export function createFight(fish, gear, startDist) {
  return {
    fish,                       // {species, cm, kg, price}
    lineKg: gear.lineKg,
    rodStat: gear.rodStat,
    dist: startDist,            // metres of line still out
    startDist,
    stamina: 100,
    tension: 12,
    drag: 0.5,
    overstress: 0,
    surgeT: 0,                  // seconds of surge remaining
    nextSurge: 2.2,
    shakeT: 0,
    nextShake: 1.4,
    stunT: 0,                   // ECHO BREAK stun: no surges, weak pull
    time: 0,
    done: null,                 // 'landed' | 'snapped' | 'escaped'
  };
}

export function fishPull(f) {
  const ratio = f.fish.kg / f.lineKg;
  const tired = 0.42 + 0.58 * (f.stamina / 100);
  return (16 + 48 * ratio) * tired;
}

// Advance the fight dt seconds. input: {reeling:boolean, dragDelta:number}.
// Returns event strings fired this step: 'surge' | 'shake' | 'landed' |
// 'snapped'. Deterministic given the rng stream.
export function fightStep(f, input, dt, rng) {
  const events = [];
  if (f.done) return events;
  f.time += dt;
  f.drag = Math.min(1, Math.max(0, f.drag + (input.dragDelta || 0)));

  // Fish behaviour timers: surges (sustained run) and head-shakes (spikes).
  f.nextSurge -= dt;
  f.nextShake -= dt;
  if (f.nextSurge <= 0 && f.surgeT <= 0) {
    f.surgeT = rng.range(0.8, 1.7);
    f.nextSurge = rng.range(2.4, 4.6) * (0.5 + f.stamina / 130);
    events.push('surge');
  }
  if (f.nextShake <= 0 && f.shakeT <= 0) {
    f.shakeT = rng.range(0.25, 0.5);
    f.nextShake = rng.range(1.1, 2.6);
    events.push('shake');
  }
  const stunned = (f.stunT || 0) > 0;
  if (stunned) {
    f.stunT = Math.max(0, f.stunT - dt);
    f.surgeT = 0;
    f.shakeT = 0;
    f.nextSurge = Math.max(f.nextSurge, 0.8);
    f.nextShake = Math.max(f.nextShake, 0.8);
  }
  const surging = f.surgeT > 0;
  const shaking = f.shakeT > 0;
  f.surgeT = Math.max(0, f.surgeT - dt);
  f.shakeT = Math.max(0, f.shakeT - dt);

  // Tension chases a target set by the fish, the drag and the player's hand.
  let target = fishPull(f);
  if (stunned) target *= 0.45;               // echo-stunned: it barely pulls
  if (surging) target *= 1.5;
  if (shaking) target += 16;
  target += (f.drag - 0.5) * 34;
  target += input.reeling ? 20 : -26;
  target = Math.max(2, target);
  const rate = input.reeling ? 2.6 : 3.4;
  f.tension += (target - f.tension) * Math.min(1, rate * dt);

  // Line in / out.
  if (input.reeling) {
    const reelRate = f.rodStat * (0.5 + 1.05 * f.drag) * (f.tension > 96 ? 0.35 : 1);
    f.dist -= reelRate * dt;
  }
  if (surging) {
    f.dist += (0.9 + f.fish.kg * 0.14) * (1.15 - f.drag) * dt;
  } else if (!input.reeling && f.stamina > 55) {
    f.dist += 0.12 * dt; // a fresh fish sulks away if you give it slack
  }
  f.dist = Math.min(f.startDist + 14, f.dist);

  // Stamina drains fastest in the sweet zone: firm pressure, not maxed.
  if (f.tension >= 34 && f.tension <= 94) {
    const zone = 1 - Math.abs(f.tension - 64) / 60;
    f.stamina -= dt * (2.2 + 5.2 * zone) * (3.2 / (2.2 + f.fish.kg * 0.55));
  } else if (f.tension < 20) {
    f.stamina = Math.min(100, f.stamina + dt * 1.6); // slack line = rest
  }
  f.stamina = Math.max(0, f.stamina);

  // Snap: sustained over-tension kills the line; a huge spike kills it now.
  if (f.tension > 100) f.overstress += dt;
  else f.overstress = Math.max(0, f.overstress - dt * 1.8);
  if (f.tension > 132 || f.overstress > 0.55) {
    f.done = 'snapped';
    events.push('snapped');
    return events;
  }
  if (f.dist <= 0.35) {
    f.dist = 0;
    f.done = 'landed';
    events.push('landed');
  }
  return events;
}

// --------------------------------------------------------------- economy
export function newSeason() {
  return {
    money: 120,
    day: 1,
    lake: 0,
    lure: 0,
    ownedLures: LURES.map((_, i) => i === 0),
    tiers: { rod: 0, line: 0, auger: 0, sonar: 0 },
    codex: SPECIES.map(() => null),       // best kg per species, or null
    ordersDone: ORDERS.map(() => false),
    seasonLog: [],                        // {day, count, kg, sales}
  };
}

export function gearOf(season) {
  return {
    rodStat: UPGRADES.rod.tiers[season.tiers.rod].stat,
    lineKg: UPGRADES.line.tiers[season.tiers.line].stat,
    augerStat: UPGRADES.auger.tiers[season.tiers.auger].stat,
    sonarStat: UPGRADES.sonar.tiers[season.tiers.sonar].stat,
  };
}

// Buy the next tier of an upgrade track. Returns {ok, cost} or {ok:false,why}.
export function buyUpgrade(season, key) {
  const track = UPGRADES[key];
  const next = season.tiers[key] + 1;
  if (next >= track.tiers.length) return { ok: false, why: 'maxed' };
  const cost = track.tiers[next].price;
  if (season.money < cost) return { ok: false, why: 'money', cost };
  season.money -= cost;
  season.tiers[key] = next;
  return { ok: true, cost };
}

export function buyLure(season, idx) {
  if (season.ownedLures[idx]) { season.lure = idx; return { ok: true, cost: 0 }; }
  const cost = LURES[idx].price;
  if (season.money < cost) return { ok: false, why: 'money', cost };
  season.money -= cost;
  season.ownedLures[idx] = true;
  season.lure = idx;
  return { ok: true, cost };
}

export function travelTo(season, lakeIdx) {
  if (lakeIdx === season.lake) return { ok: true, cost: 0 };
  const cost = LAKES[lakeIdx].travel;
  if (season.money < cost) return { ok: false, why: 'money', cost };
  season.money -= cost;
  season.lake = lakeIdx;
  return { ok: true, cost };
}

// Which orders does this catch complete? dayCount = fish landed today
// including this one. Returns indices newly completed; pays rewards in.
export function checkOrders(season, fish, dayCount) {
  const done = [];
  ORDERS.forEach((o, i) => {
    if (season.ordersDone[i]) return;
    let hit = false;
    if (o.kind === 'species') hit = fish.species.name === o.species;
    else if (o.kind === 'weight') hit = fish.kg >= o.kg;
    else if (o.kind === 'count') hit = dayCount >= o.n;
    else if (o.kind === 'rarity') hit = fish.species.rarity >= o.r;
    if (hit) {
      season.ordersDone[i] = true;
      season.money += o.reward;
      done.push(i);
    }
  });
  return done;
}

// Record a kept fish: codex best, returns true if it is a new species.
export function recordCatch(season, fish) {
  const id = fish.species.id;
  const isNew = season.codex[id] === null;
  if (isNew || fish.kg > season.codex[id]) season.codex[id] = fish.kg;
  return isNew;
}

export function dayTotals(log) {
  return {
    count: log.length,
    kg: Math.round(log.reduce((a, c) => a + c.kg, 0) * 10) / 10,
    sales: log.reduce((a, c) => a + c.price, 0),
  };
}

export function weatherForDay(seed, day) {
  const rng = makeRng(hashSeed(`${seed}:weather:${day}`));
  return WEATHERS[Math.floor(rng.next() * WEATHERS.length)];
}

// -------------------------------------------------------------- formatting
export const fmtMoney = (n) => '$' + n.toLocaleString('en-US');
export const fmtKg = (kg) => kg.toFixed(kg < 10 ? 2 : 1) + ' kg';
export function fmtClock(min) {
  const h = Math.floor(min / 60);
  const m = Math.floor(min % 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}
export function layerOfDepth(depthM, lakeDepth) {
  const f = depthM / lakeDepth;
  return f < 0.22 ? 0 : f < 0.55 ? 1 : f < 0.85 ? 2 : 3;
}
