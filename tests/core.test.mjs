// BLACKICE SONAR core tests: node --test tests/core.test.mjs
// Drives the exact data/core modules the browser runs (no DOM in either).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SPECIES, LAKES, LURES, UPGRADES, UPGRADE_KEYS, ORDERS, COUNTS,
} from '../game/src/data.js';
import {
  makeRng, hashSeed, speciesForLake, rollCatch, bitePlan, priceFor,
  createFight, fightStep, fishPull, newSeason, gearOf, buyUpgrade, buyLure,
  travelTo, checkOrders, recordCatch, dayTotals, weatherForDay, layerOfDepth,
  createEcho, echoStep, echoStage, applyEchoBreak, tagEchoFish, ECHO_PING_SEC,
} from '../game/src/core.js';

test('honest counts: 6 lakes, 36 species, 12 lures, 12 orders', () => {
  assert.equal(COUNTS.lakes, 6);
  assert.equal(COUNTS.species, 36);
  assert.equal(COUNTS.lures, 12);
  assert.equal(COUNTS.orders, 12);
  assert.equal(new Set(SPECIES.map((s) => s.name)).size, 36, 'species names unique');
  for (const key of UPGRADE_KEYS) assert.equal(UPGRADES[key].tiers.length, 3, `${key} has 3 tiers`);
});

test('every species is catchable somewhere; every lake has a real pool', () => {
  for (const sp of SPECIES) {
    assert.ok(sp.lakes.length >= 1, `${sp.name} lives in a lake`);
    for (const l of sp.lakes) assert.ok(l >= 0 && l < 6);
    assert.ok(sp.cmMax > sp.cmMin && sp.kgMax > 0 && sp.ppk > 0);
    assert.ok(sp.rarity >= 1 && sp.rarity <= 5);
    assert.ok(sp.layer >= 0 && sp.layer <= 3);
  }
  LAKES.forEach((lake, i) => {
    const pool = speciesForLake(i);
    assert.ok(pool.length >= 8, `${lake.name} pool ${pool.length}`);
  });
  // the two legendaries exist and are lake-gated
  const legends = SPECIES.filter((s) => s.rarity === 5);
  assert.equal(legends.length, 2);
  assert.ok(legends.every((s) => s.lakes.every((l) => l >= 4)));
});

test('seeded RNG is deterministic and bounded', () => {
  const a = makeRng(hashSeed('blackice-1'));
  const b = makeRng(hashSeed('blackice-1'));
  for (let i = 0; i < 200; i++) {
    const v = a.next();
    assert.equal(v, b.next());
    assert.ok(v >= 0 && v < 1);
  }
  const c = makeRng(hashSeed('other-seed'));
  assert.notEqual(c.next(), makeRng(hashSeed('blackice-1')).next());
});

test('rollCatch: fish belong to the lake, sizes and prices are sane', () => {
  const rng = makeRng(42);
  for (let lake = 0; lake < 6; lake++) {
    for (let i = 0; i < 300; i++) {
      const f = rollCatch(rng, lake, LURES[i % 12], i % 4);
      assert.ok(f.species.lakes.includes(lake), `${f.species.name} in lake ${lake}`);
      assert.ok(f.cm >= f.species.cmMin - 0.1 && f.cm <= f.species.cmMax + 0.1);
      assert.ok(f.kg > 0 && f.kg <= f.species.kgMax * 1.01);
      assert.ok(f.price >= 2);
      assert.equal(f.price, priceFor(f.species, f.kg));
    }
  }
});

test('rollCatch determinism: same seed, same creel', () => {
  const run = () => {
    const rng = makeRng(hashSeed('creel'));
    return Array.from({ length: 25 }, (_, i) => {
      const f = rollCatch(rng, 2, LURES[5], i % 4);
      return `${f.species.name}:${f.kg}:${f.price}`;
    }).join('|');
  };
  assert.equal(run(), run());
});

test('layer matching and rarity lures shift the roll', () => {
  const sample = (lure, layer) => {
    const rng = makeRng(7);
    let rare = 0, bottom = 0;
    for (let i = 0; i < 4000; i++) {
      const f = rollCatch(rng, 5, lure, layer);
      if (f.species.rarity >= 4) rare++;
      if (f.species.layer === 3) bottom++;
    }
    return { rare, bottom };
  };
  const plain = sample(LURES[0], 0);
  const king = sample(LURES[10], 3);        // King Spoon: bottom, big, rare
  assert.ok(king.rare > plain.rare * 2, `rare ${king.rare} vs ${plain.rare}`);
  assert.ok(king.bottom > plain.bottom * 2, `bottom ${king.bottom} vs ${plain.bottom}`);
});

test('bitePlan: matched layer bites faster and fakes less', () => {
  const weather = { bite: 1 };
  const avg = (match) => {
    const rng = makeRng(99);
    let sec = 0, fakes = 0;
    for (let i = 0; i < 2000; i++) {
      const p = bitePlan(rng, LURES[0], weather, match);
      sec += p.seconds; if (p.fake) fakes++;
    }
    return { sec: sec / 2000, fakes };
  };
  const m = avg(true), u = avg(false);
  assert.ok(m.sec < u.sec);
  assert.ok(m.fakes < u.fakes);
});

function simulateFight(kg, lineKg, rodStat, policy, seed = 5) {
  const sp = SPECIES.find((s) => s.name === 'Northern Pike');
  const f = createFight({ species: sp, cm: 80, kg, price: 100 },
    { lineKg, rodStat }, 12);
  const rng = makeRng(seed);
  for (let i = 0; i < 60 * 240 && !f.done; i++) {
    fightStep(f, policy(f), 1 / 60, rng);
  }
  return f;
}
const sensible = (f) => ({ reeling: f.tension < 86 && f.surgeT <= 0, dragDelta: 0 });
const neverLetGo = () => ({ reeling: true, dragDelta: 0 });
const neverReel = () => ({ reeling: false, dragDelta: 0 });

test('fight: sensible hands land a fish the line can hold', () => {
  const f = simulateFight(3, 9, 1.35, sensible);
  assert.equal(f.done, 'landed');
  assert.ok(f.time < 120, `landed in ${f.time.toFixed(1)}s`);
});

test('fight: never letting go snaps a light line on a heavy fish', () => {
  const f = simulateFight(11, 4, 1.0, neverLetGo);
  assert.equal(f.done, 'snapped');
});

test('fight: never reeling never lands the fish', () => {
  const f = simulateFight(2, 9, 1.35, neverReel);
  assert.notEqual(f.done, 'landed');
});

test('fight: tension responds to hands, drag and surges', () => {
  const sp = SPECIES[0];
  const mk = () => createFight({ species: sp, cm: 40, kg: 5, price: 50 },
    { lineKg: 9, rodStat: 1.35 }, 12);
  const rng = makeRng(3);
  const reel = mk(), slack = mk();
  for (let i = 0; i < 120; i++) {
    fightStep(reel, { reeling: true, dragDelta: 0 }, 1 / 60, rng);
    fightStep(slack, { reeling: false, dragDelta: 0 }, 1 / 60, rng);
  }
  assert.ok(reel.tension > slack.tension + 15, `${reel.tension} vs ${slack.tension}`);
  assert.ok(reel.dist < slack.dist);
  // higher drag = higher tension for the same hands
  const lo = mk(), hi = mk();
  lo.drag = 0.1; hi.drag = 0.9;
  for (let i = 0; i < 120; i++) {
    fightStep(lo, { reeling: true, dragDelta: 0 }, 1 / 60, rng);
    fightStep(hi, { reeling: true, dragDelta: 0 }, 1 / 60, rng);
  }
  assert.ok(hi.tension > lo.tension);
  // a tired fish pulls less
  const fresh = mk(), tired = mk();
  tired.stamina = 5;
  assert.ok(fishPull(tired) < fishPull(fresh) * 0.7);
});

test('fight determinism: same seed and policy, same outcome', () => {
  const a = simulateFight(6, 9, 1.35, sensible, 123);
  const b = simulateFight(6, 9, 1.35, sensible, 123);
  assert.equal(a.done, b.done);
  assert.equal(a.time, b.time);
  assert.equal(a.tension, b.tension);
});

test('echo lock: fills in cone, decays out, pings every 1.2 s', () => {
  const e = createEcho();
  let pings = 0;
  for (let i = 0; i < 60 * 4; i++) {
    const ev = echoStep(e, { inCone: true, jigging: true, jigPulse: i % 72 === 0, tension: 40 }, 1 / 60);
    pings += ev.filter((x) => x === 'ping').length;
  }
  assert.equal(pings, Math.floor(4 / ECHO_PING_SEC));
  assert.ok(e.pct > 45, `locked to ${e.pct.toFixed(0)}% in 4 s of jigging`);
  const before = e.pct;
  for (let i = 0; i < 60 * 3; i++) echoStep(e, { inCone: false, jigging: false, tension: 40 }, 1 / 60);
  assert.ok(e.pct < before - 15, 'decays out of cone');
  // hot tension blurs the echo even inside the cone
  const hot = createEcho(); hot.pct = 80;
  const calm = createEcho(); calm.pct = 80;
  for (let i = 0; i < 60; i++) {
    echoStep(hot, { inCone: true, jigging: false, tension: 120 }, 1 / 60);
    echoStep(calm, { inCone: true, jigging: false, tension: 50 }, 1 / 60);
  }
  assert.ok(hot.pct < calm.pct, `hot ${hot.pct.toFixed(0)} < calm ${calm.pct.toFixed(0)}`);
  assert.deepEqual([0, 24, 25, 54, 55, 84, 85, 100].map(echoStage),
    [0, 0, 1, 1, 2, 2, 3, 3], 'shadow/outline/pattern/full stages');
});

test('echo break: stuns, drains stamina, slackens, tags +15% once', () => {
  const sp = SPECIES.find((s) => s.name === 'Glacier King');
  const fish = { species: sp, cm: 168, kg: 24.6, price: 2000 };
  const f = createFight(fish, { lineKg: 18, rodStat: 1.8 }, 20);
  f.stamina = 80; f.tension = 88; f.surgeT = 1;
  const e = createEcho();
  e.pct = 99.5;
  const ev = echoStep(e, { inCone: true, jigging: true, jigPulse: true, tension: 60 }, 1 / 60);
  assert.ok(ev.includes('break'));
  assert.equal(e.breaks, 1);
  assert.ok(e.pct < 100 && e.stunT > 2.9, 'lock partially holds, fish stunned');
  assert.equal(applyEchoBreak(f, e), true, 'first break tags');
  assert.equal(fish.price, 2300, '+15% sale price');
  assert.equal(f.stamina, 56, 'stamina -30%');
  assert.ok(f.tension <= 38, 'tension forced down');
  assert.equal(f.surgeT, 0);
  assert.equal(applyEchoBreak(f, e), false, 'tag only once per fish');
  assert.equal(fish.price, 2300);
  // stunned fish barely pulls and cannot surge
  const rng = makeRng(11);
  f.tension = 30;
  for (let i = 0; i < 120; i++) fightStep(f, { reeling: false, dragDelta: 0 }, 1 / 60, rng);
  assert.ok(f.tension < 45, `stunned tension stays low (${f.tension.toFixed(0)})`);
  assert.equal(f.surgeT, 0);
  // jig-phase tag is also once-only
  const e2 = createEcho();
  const f2 = { price: 100 };
  assert.equal(tagEchoFish(f2, e2), true);
  assert.equal(f2.price, 115);
  assert.equal(tagEchoFish(f2, e2), false);
  assert.equal(f2.price, 115);
});

test('economy: upgrades, lures and travel respect money', () => {
  const s = newSeason();
  assert.equal(s.money, 120);
  assert.equal(buyUpgrade(s, 'rod').ok, false, 'rod tier 1 costs 150 > 120');
  assert.equal(s.tiers.rod, 0);
  s.money = 1000;
  assert.equal(buyUpgrade(s, 'rod').ok, true);
  assert.equal(s.tiers.rod, 1);
  assert.equal(s.money, 850);
  assert.equal(buyUpgrade(s, 'rod').ok, true);
  assert.equal(buyUpgrade(s, 'rod').why, 'maxed');
  assert.equal(gearOf(s).rodStat, UPGRADES.rod.tiers[2].stat);
  // lure: buy equips, re-buy is free equip
  const before = s.money;
  assert.equal(buyLure(s, 6).ok, true);
  assert.equal(s.lure, 6);
  assert.equal(s.money, before - LURES[6].price);
  assert.equal(buyLure(s, 6).cost, 0);
  // travel charges once, staying is free
  const m2 = s.money;
  assert.equal(travelTo(s, 3).ok, true);
  assert.equal(s.money, m2 - LAKES[3].travel);
  assert.equal(travelTo(s, 3).cost, 0);
  s.money = 10;
  assert.equal(travelTo(s, 5).ok, false);
  assert.equal(s.lake, 3, 'failed travel does not move you');
});

test('orders: species, weight, count and rarity all pay out once', () => {
  const s = newSeason();
  const perch = SPECIES.find((x) => x.name === 'Yellow Perch');
  const done = checkOrders(s, { species: perch, cm: 30, kg: 0.8, price: 12 }, 1);
  assert.deepEqual(done, [0]);
  assert.equal(s.money, 120 + ORDERS[0].reward);
  assert.deepEqual(checkOrders(s, { species: perch, cm: 30, kg: 0.8, price: 12 }, 2), [],
    'no double payment');
  const king = SPECIES.find((x) => x.name === 'Glacier King');
  const big = checkOrders(s, { species: king, cm: 180, kg: 30, price: 4000 }, 14);
  assert.ok(big.includes(1) && big.includes(5) && big.includes(10), 'weight orders');
  assert.ok(big.includes(2) && big.includes(7), 'count orders');
  assert.ok(big.includes(6) && big.includes(9) && big.includes(11), 'rarity orders');
});

test('codex and day totals', () => {
  const s = newSeason();
  const sp = SPECIES[0];
  assert.equal(recordCatch(s, { species: sp, kg: 0.5 }), true, 'new species');
  assert.equal(recordCatch(s, { species: sp, kg: 0.4 }), false);
  assert.equal(s.codex[sp.id], 0.5, 'keeps the best');
  assert.equal(recordCatch(s, { species: sp, kg: 0.9 }), false);
  assert.equal(s.codex[sp.id], 0.9);
  const tot = dayTotals([
    { kg: 1.25, price: 40 }, { kg: 2.75, price: 90 }, { kg: 0.5, price: 10 },
  ]);
  assert.deepEqual(tot, { count: 3, kg: 4.5, sales: 140 });
});

test('weather is seeded per day; layers map depth sanely', () => {
  assert.equal(weatherForDay('seed', 3), weatherForDay('seed', 3));
  const names = new Set(Array.from({ length: 7 }, (_, i) => weatherForDay('seed', i + 1).name));
  assert.ok(names.size >= 2, 'weather varies across the week');
  assert.equal(layerOfDepth(0.5, 16), 0);
  assert.equal(layerOfDepth(6, 16), 1);
  assert.equal(layerOfDepth(11, 16), 2);
  assert.equal(layerOfDepth(15.5, 16), 3);
});
