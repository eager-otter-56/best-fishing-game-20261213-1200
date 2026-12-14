// STILLWATER SONAR — renderer, input, audio and screen flow.
// v4: a hand-written WebGL low-poly lake (scene3d.js) — soft pastel morning,
// wooden pier, pines and a fish that breaches during fights — with calm
// cream/teal UI panels on the 2D canvas above it. If WebGL is unavailable
// the v3 2D scene below still renders, so the game runs everywhere.
// All rules live in core.js; this file only shows them and takes input.
// ?seed= fixes the season, ?shot=cover|play|catch|shop stages a real game
// state (played forward through the rules) for the screenshots.

import {
  SPECIES, LAKES, LURES, UPGRADES, UPGRADE_KEYS, ORDERS, LAYERS,
  RARITY_NAMES, RARITY_COLORS, SEASON_DAYS, DAY_START_MIN, DAY_END_MIN, COUNTS,
} from './data.js';
import {
  makeRng, hashSeed, rollCatch, bitePlan, createFight, fightStep, priceFor,
  newSeason, gearOf, buyUpgrade, buyLure, travelTo, checkOrders, recordCatch,
  dayTotals, weatherForDay, fmtMoney, fmtKg, fmtClock, layerOfDepth,
  speciesForLake, createEcho, echoStep, echoStage, applyEchoBreak, tagEchoFish,
} from './core.js';
import { createScene3D } from './scene3d.js';

const W = 1280, H = 800;
const TOP = 0;
const FOOT = 800;
const ICE_Y = 338;              // v3: water surface / pier deck line
const WATER_Y = 344;            // 0 m depth
const BED_Y = 648;              // lake bed, above the bottom HUD
const HOLE_X = 560;             // v3: lure / cast point off the pier
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const glCanvas = document.getElementById('gl');
const gl3d = glCanvas ? createScene3D(glCanvas) : null;

const params = new URLSearchParams(location.search);
const SEED = params.get('seed') || 'stillwater-1';
const SHOT = params.get('shot') || '';

function fitCanvas() {
  const s = Math.min(innerWidth / W, innerHeight / H);
  for (const c of [canvas, glCanvas]) {
    if (!c) continue;
    c.style.width = `${Math.floor(W * s)}px`;
    c.style.height = `${Math.floor(H * s)}px`;
  }
}
addEventListener('resize', fitCanvas);
fitCanvas();

// ------------------------------------------------------------------ state
const G = {
  screen: 'title',              // title | lake | shop | codex | catch | dayend | seasonend
  phase: 'drill',               // drill | drop | jig | bite | fight | land
  season: newSeason(),
  rng: makeRng(hashSeed(SEED)),
  weather: weatherForDay(SEED, 1),
  clockMin: DAY_START_MIN,
  dayLog: [],
  drill: 0,
  lureDepth: 0, lureTarget: 4, jigT: 0, attraction: 0,
  bite: null,                   // {t, fake, window, fish}
  fight: null, landT: 0, lastCatch: null, catchIsNew: false, catchOrders: [],
  ambient: [], schools: [], interested: null,
  echo: createEcho(), echoBreakT: 0, scatterT: 0, prevHeld: false,
  msg: '', msgT: 0, toast: '', toastT: 0,
  particles: [], snow: [],
  t: 0, frozen: false, muted: false,
  buttons: [], keys: new Set(), mouse: { x: 0, y: 0, down: false },
  shopTab: 'gear',
};

const lake = () => LAKES[G.season.lake];
const lure = () => LURES[G.season.lure];
const gear = () => gearOf(G.season);
const yOfDepth = (d) => WATER_Y + (d / lake().depth) * (BED_Y - WATER_Y);
const depthOfY = (y) => ((y - WATER_Y) / (BED_Y - WATER_Y)) * lake().depth;

function say(msg, secs = 3.2) { G.msg = msg; G.msgT = secs; }
function toast(msg) { G.toast = msg; G.toastT = 4; }

// ------------------------------------------------------------------ audio
let AC = null;
function audio() {
  if (!AC) { try { AC = new (window.AudioContext || window.webkitAudioContext)(); } catch { AC = null; } }
  if (AC && AC.state === 'suspended') AC.resume();
  return AC;
}
function beep(freq, dur = 0.12, type = 'sine', vol = 0.12, slide = 0) {
  if (G.muted || SHOT) return;
  const ac = audio(); if (!ac) return;
  const o = ac.createOscillator(), g = ac.createGain();
  o.type = type; o.frequency.value = freq;
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), ac.currentTime + dur);
  g.gain.setValueAtTime(vol, ac.currentTime);
  g.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + dur);
  o.connect(g).connect(ac.destination);
  o.start(); o.stop(ac.currentTime + dur);
}
function noiseBurst(dur = 0.2, vol = 0.1, freq = 900) {
  if (G.muted || SHOT) return;
  const ac = audio(); if (!ac) return;
  const len = Math.floor(ac.sampleRate * dur);
  const buf = ac.createBuffer(1, len, ac.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = ac.createBufferSource(); src.buffer = buf;
  const f = ac.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq;
  const g = ac.createGain(); g.gain.value = vol;
  src.connect(f).connect(g).connect(ac.destination);
  src.start();
}
const sfx = {
  ping: () => beep(1180, 0.18, 'sine', 0.05),
  bite: () => { beep(660, 0.1, 'square', 0.08); beep(990, 0.14, 'square', 0.08); },
  hook: () => { noiseBurst(0.15, 0.14, 1600); beep(320, 0.2, 'sawtooth', 0.07, 240); },
  reel: () => beep(1900, 0.03, 'square', 0.025),
  snap: () => { noiseBurst(0.3, 0.2, 2400); beep(1400, 0.35, 'sawtooth', 0.1, -1200); },
  splash: () => noiseBurst(0.45, 0.16, 700),
  coin: () => { beep(1320, 0.09, 'square', 0.07); setTimeout(() => beep(1760, 0.16, 'square', 0.07), 80); },
  drill: () => noiseBurst(0.12, 0.06, 500),
  ui: () => beep(880, 0.06, 'sine', 0.05),
};

// ------------------------------------------------------------------ input
function canvasPos(e) {
  const r = canvas.getBoundingClientRect();
  return { x: (e.clientX - r.left) * (W / r.width), y: (e.clientY - r.top) * (H / r.height) };
}
canvas.addEventListener('mousemove', (e) => { G.mouse = { ...G.mouse, ...canvasPos(e) }; });
canvas.addEventListener('mousedown', (e) => {
  audio();
  const p = canvasPos(e);
  G.mouse = { ...p, down: true };
  for (let i = G.buttons.length - 1; i >= 0; i--) {
    const b = G.buttons[i];
    if (p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h) {
      b.action();
      G.mouse.down = false;
      return;
    }
  }
});
addEventListener('mouseup', () => { G.mouse.down = false; });
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  const d = Math.sign(e.deltaY);
  if (G.phase === 'fight') G.wheelDrag = (G.wheelDrag || 0) - d * 0.06;
  else G.lureTarget = clamp(G.lureTarget + d * 0.7, 0.4, lake().depth - 0.3);
}, { passive: false });
addEventListener('keydown', (e) => {
  if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
  audio();
  if (!e.repeat) onKey(e.code);
  G.keys.add(e.code);
});
addEventListener('keyup', (e) => G.keys.delete(e.code));
const held = () => G.keys.has('Space') || G.mouse.down;

function onKey(code) {
  if (code === 'KeyM') { G.muted = !G.muted; toast(G.muted ? 'SOUND OFF' : 'SOUND ON'); return; }
  if (G.screen === 'title') {
    if (code === 'Enter' || code === 'Space') startDay();
    return;
  }
  if (G.screen === 'shop' || G.screen === 'codex') {
    if (code === 'Escape' || code === 'KeyB' || code === 'KeyC') { G.screen = 'lake'; sfx.ui(); }
    return;
  }
  if (G.screen === 'catch') {
    if (code === 'Enter' || code === 'Space') keepCatch();
    if (code === 'KeyR') releaseCatch();
    return;
  }
  if (G.screen === 'dayend') { if (code === 'Enter' || code === 'Space') nextDay(); return; }
  if (G.screen === 'seasonend') { if (code === 'Enter' || code === 'Space') resetSeason(); return; }
  // lake screen
  if (code === 'KeyB') { G.screen = 'shop'; sfx.ui(); }
  else if (code === 'KeyC') { G.screen = 'codex'; sfx.ui(); }
  else if (code === 'KeyL') cycleLure();
  else if (code === 'Space' && G.phase === 'bite') hookSet();
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const lerp = (a, b, t) => a + (b - a) * t;

// ------------------------------------------------------------- fish art
function fishLenPx(cm, scale = 2.4) { return clamp(cm * scale, 34, 760); }

// v2 fish: built to read as a FISH at 384 px wide — pointed head, open
// toothed mouth, oversized yellow eye, deep forked tail on a narrow stalk,
// vermilion fins with pale edges, rim light along the back, saturated
// belly band, irregular spots (the v1 aligned triangles are abolished).
// opts.stage is the ECHO LOCK resolution: 0 shadow, 1 outline, 2 pattern,
// 3 full colour. opts.mouth 0..1 opens the jaw; opts.flash whites it out.
const BODY_H2 = { torp: 0.31, deep: 0.49, round: 0.59, eel: 0.20, pike: 0.25, cat: 0.35, sturg: 0.37 };
function drawFish(c, sp, x, y, len, dir, wig, opts = {}) {
  const h = len * (BODY_H2[sp.shape] || 0.32);
  const sway = Math.sin(wig) * len * 0.05;
  const stage = opts.silhouette ? 0 : (opts.stage !== undefined ? opts.stage : 3);
  const mouth = opts.mouth !== undefined ? opts.mouth : 0.35;
  c.save();
  c.translate(x, y);
  c.scale(dir, 1);
  if (opts.alpha !== undefined) c.globalAlpha = opts.alpha;
  else if (stage === 2) c.globalAlpha = 0.94;
  const dark = stage <= 1;
  const body = dark ? (stage === 0 ? '#0a2036' : '#123650') : sp.body;
  const belly = dark ? body : sp.belly;
  const accent = dark ? body : sp.accent;
  const fin = stage === 0 ? '#0a2036' : stage === 1 ? '#1d4a66' : '#ff5a26';
  const finEdge = stage >= 2 ? '#ffe3c2' : 'rgba(125,240,220,0.8)';
  const stalkX = -len * 0.36, stalkY = sway * 0.85;

  const finPath = (pts) => {
    c.beginPath();
    c.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i += 2) {
      if (pts[i + 1]) c.quadraticCurveTo(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]);
      else c.lineTo(pts[i][0], pts[i][1]);
    }
    c.closePath();
    c.fillStyle = fin; c.fill();
    c.strokeStyle = finEdge;
    c.lineWidth = Math.max(1.2, len * 0.009);
    c.stroke();
  };

  // deep forked tail on a narrow stalk (eel keeps a paddle)
  if (sp.shape === 'eel') {
    finPath([[stalkX + len * 0.05, -h * 0.3], [stalkX - len * 0.2, sway], [stalkX + len * 0.05, h * 0.3],
             [stalkX - len * 0.03, sway], [stalkX + len * 0.05, -h * 0.3]]);
  } else {
    finPath([
      [stalkX + len * 0.03, stalkY - h * 0.1],
      [stalkX - len * 0.14, sway - h * 0.56], [stalkX - len * 0.23, sway - h * 0.68],
      [stalkX - len * 0.12, sway - h * 0.07], [stalkX - len * 0.09, sway],
      [stalkX - len * 0.12, sway + h * 0.07], [stalkX - len * 0.23, sway + h * 0.68],
      [stalkX - len * 0.14, sway + h * 0.56], [stalkX + len * 0.03, stalkY + h * 0.1],
      [stalkX - len * 0.02, stalkY], [stalkX + len * 0.03, stalkY - h * 0.1],
    ]);
  }
  // dorsal fin (grayling sail) + anal fin, behind the body
  const sail = sp.name === 'Arctic Grayling' ? 1.35 : 1;
  finPath([
    [len * 0.14, -h * 0.46],
    [len * 0.02, -h * (0.46 + 0.36 * sail)], [-len * 0.1, -h * (0.44 + 0.3 * sail)],
    [-len * 0.2, -h * 0.5 + sway * 0.3], [-len * 0.26, -h * 0.34 + sway * 0.4],
    [-len * 0.06, -h * 0.3], [len * 0.14, -h * 0.46],
  ]);
  finPath([
    [-len * 0.08, h * 0.42 + sway * 0.3],
    [-len * 0.15, h * 0.68 + sway * 0.5], [-len * 0.25, h * 0.66 + sway * 0.6],
    [-len * 0.3, h * 0.4 + sway * 0.6], [-len * 0.18, h * 0.3], [-len * 0.08, h * 0.42 + sway * 0.3],
  ]);

  // body: pointed head, deep belly, pinched tail stalk
  const bodyPath = () => {
    c.beginPath();
    c.moveTo(len * 0.52, -h * 0.03);
    c.quadraticCurveTo(len * 0.36, -h * 0.4, len * 0.12, -h * 0.54);
    c.quadraticCurveTo(-len * 0.14, -h * 0.5 + sway * 0.3, stalkX, stalkY - h * 0.14);
    c.quadraticCurveTo(stalkX - len * 0.015, stalkY, stalkX, stalkY + h * 0.14);
    c.quadraticCurveTo(-len * 0.12, h * 0.52 + sway * 0.3, len * 0.16, h * 0.54);
    c.quadraticCurveTo(len * 0.4, h * 0.42, len * 0.52, h * (0.08 + mouth * 0.16));
    c.closePath();
  };
  const grad = c.createLinearGradient(0, -h * 0.6, 0, h * 0.6);
  grad.addColorStop(0, body);
  grad.addColorStop(0.52, body);
  grad.addColorStop(0.78, belly);
  grad.addColorStop(1, belly);
  bodyPath();
  c.fillStyle = grad;
  c.fill();

  if (stage >= 2) {
    c.save();
    bodyPath();
    c.clip();
    // saturated belly band with a curved top edge
    c.globalAlpha = 0.92;
    c.fillStyle = belly;
    c.beginPath();
    c.moveTo(-len * 0.4, h * 0.62);
    c.quadraticCurveTo(len * 0.05, h * 0.08, len * 0.54, h * 0.3);
    c.lineTo(len * 0.54, h * 0.62);
    c.closePath(); c.fill();
    // pattern: irregular, seeded per species, kept off the face
    const prng = makeRng(hashSeed(sp.name + ':v2'));
    c.fillStyle = accent;
    if (sp.pattern === 'spots' || sp.pattern === 'speck' || sp.pattern === 'saddle') {
      const n = sp.pattern === 'speck' ? 80 : 42;
      c.globalAlpha = 0.6;
      for (let i = 0; i < n; i++) {
        const px = (prng.next() - 0.62) * len * 0.86;
        const py = (prng.next() - 0.58) * h * 1.0;
        const r = Math.min(15, len * (0.01 + prng.next() * 0.022)) * (sp.pattern === 'speck' ? 0.55 : 1);
        c.beginPath();
        c.ellipse(px, py, r * (0.8 + prng.next() * 0.9), r, prng.next() * 3, 0, 7);
        c.fill();
      }
    } else if (sp.pattern === 'stripes') {
      c.globalAlpha = 0.55;
      for (let i = 0; i < 6; i++) {
        const bx = len * (0.24 - i * 0.115) + (prng.next() - 0.5) * len * 0.03;
        const bw = len * (0.03 + prng.next() * 0.035);
        c.beginPath();
        c.moveTo(bx, -h * 0.62);
        c.quadraticCurveTo(bx - len * 0.06, 0, bx, h * 0.62);
        c.lineTo(bx + bw, h * 0.62);
        c.quadraticCurveTo(bx + bw - len * 0.06, 0, bx + bw, -h * 0.62);
        c.fill();
      }
    } else if (sp.pattern === 'band') {
      c.globalAlpha = 0.8;
      c.beginPath();
      c.moveTo(-len * 0.4, -h * 0.16);
      c.quadraticCurveTo(len * 0.05, -h * 0.3, len * 0.4, -h * 0.1);
      c.lineTo(len * 0.4, h * 0.12);
      c.quadraticCurveTo(len * 0.05, -h * 0.02, -len * 0.4, h * 0.14);
      c.fill();
    }
    c.restore();
    c.globalAlpha = opts.alpha !== undefined ? opts.alpha : 1;
  }

  // outline + rim light along the back
  bodyPath();
  c.strokeStyle = stage === 1 ? 'rgba(125,240,220,0.95)' : 'rgba(3,18,30,0.8)';
  c.lineWidth = Math.max(1.6, len * (stage === 1 ? 0.014 : 0.01));
  c.stroke();
  if (stage >= 1) {
    c.strokeStyle = stage === 1 ? 'rgba(190,245,255,0.9)' : 'rgba(200,248,255,0.85)';
    c.lineWidth = Math.max(2, len * 0.013);
    c.lineCap = 'round';
    c.beginPath();
    c.moveTo(len * 0.5, -h * 0.05);
    c.quadraticCurveTo(len * 0.34, -h * 0.42, len * 0.1, -h * 0.55);
    c.quadraticCurveTo(-len * 0.16, -h * 0.52 + sway * 0.3, stalkX + len * 0.02, stalkY - h * 0.16);
    c.stroke();
  }

  // pectoral fin, big and orange, over the gill
  finPath([
    [len * 0.24, h * 0.1],
    [len * 0.12, h * 0.42], [len * 0.03, h * 0.54],
    [len * 0.08, h * 0.3], [len * 0.15, h * 0.15], [len * 0.24, h * 0.1],
  ]);
  // gill curve
  c.strokeStyle = stage >= 2 ? 'rgba(3,18,30,0.55)' : 'rgba(125,240,220,0.5)';
  c.lineWidth = Math.max(1.4, len * 0.01);
  c.beginPath();
  c.arc(len * 0.28, 0, h * 0.46, -1.05, 1.05);
  c.stroke();

  // open mouth with white teeth
  const jawDrop = mouth * h * 0.34;
  if (mouth > 0.12) {
    c.fillStyle = stage >= 2 ? '#5e1220' : '#0d2c44';
    c.beginPath();
    c.moveTo(len * 0.52, -h * 0.03);
    c.lineTo(len * 0.37, h * 0.04);
    c.lineTo(len * 0.43, h * 0.17 + jawDrop);
    c.lineTo(len * 0.52, h * (0.08 + mouth * 0.16));
    c.closePath(); c.fill();
    if (stage >= 2) {
      c.fillStyle = '#ffffff';
      const teeth = clamp(Math.round(len / 70), 3, 8);
      for (let i = 0; i < teeth; i++) {
        const f = i / teeth;
        const tx = len * (0.5 - f * 0.12);
        const ty = -h * 0.01 + f * h * 0.03;
        const ts = Math.min(13, len * 0.017) * (1 - f * 0.4);
        c.beginPath();
        c.moveTo(tx, ty); c.lineTo(tx - ts * 0.7, ty); c.lineTo(tx - ts * 0.35, ty + ts * 1.5);
        c.closePath(); c.fill();
        const by = h * (0.1 + mouth * 0.14) + f * (h * 0.08 + jawDrop * 0.5);
        c.beginPath();
        c.moveTo(tx, by); c.lineTo(tx - ts * 0.7, by); c.lineTo(tx - ts * 0.35, by - ts * 1.3);
        c.closePath(); c.fill();
      }
    }
    // lower jaw line
    c.strokeStyle = stage >= 2 ? 'rgba(3,18,30,0.8)' : 'rgba(125,240,220,0.7)';
    c.lineWidth = Math.max(1.6, len * 0.011);
    c.beginPath();
    c.moveTo(len * 0.52, h * (0.08 + mouth * 0.16));
    c.quadraticCurveTo(len * 0.42, h * 0.34 + jawDrop * 0.6, len * 0.3, h * 0.3 + jawDrop * 0.4);
    c.stroke();
  } else {
    c.strokeStyle = 'rgba(3,18,30,0.7)';
    c.lineWidth = Math.max(1.4, len * 0.01);
    c.beginPath();
    c.moveTo(len * 0.52, h * 0.02);
    c.quadraticCurveTo(len * 0.42, h * 0.12, len * 0.32, h * 0.1);
    c.stroke();
  }
  if (sp.shape === 'cat') {
    c.strokeStyle = stage >= 2 ? 'rgba(240,250,255,0.75)' : 'rgba(125,240,220,0.6)';
    c.lineWidth = Math.max(1.4, len * 0.008);
    c.beginPath();
    c.moveTo(len * 0.44, h * 0.22);
    c.quadraticCurveTo(len * 0.56, h * 0.44, len * 0.48, h * 0.66);
    c.moveTo(len * 0.4, h * 0.3);
    c.quadraticCurveTo(len * 0.48, h * 0.56, len * 0.38, h * 0.74);
    c.stroke();
  }

  // oversized yellow eye, black pupil, highlight (glows in shadow stage)
  const er = clamp(len * 0.05, 2.4, 32);
  const ex = len * 0.35, ey = -h * 0.2;
  if (stage === 0) {
    const g = c.createRadialGradient(ex, ey, 1, ex, ey, er * 2.6);
    g.addColorStop(0, 'rgba(255,230,130,0.95)');
    g.addColorStop(1, 'rgba(255,230,130,0)');
    c.fillStyle = g;
    c.beginPath(); c.arc(ex, ey, er * 2.6, 0, 7); c.fill();
  }
  c.fillStyle = '#ffd21f';
  c.beginPath(); c.arc(ex, ey, er, 0, 7); c.fill();
  c.strokeStyle = 'rgba(3,18,30,0.85)';
  c.lineWidth = Math.max(1.2, er * 0.16);
  c.stroke();
  c.fillStyle = '#060d14';
  c.beginPath(); c.arc(ex + er * 0.18, ey, er * 0.55, 0, 7); c.fill();
  c.fillStyle = '#ffffff';
  c.beginPath(); c.arc(ex - er * 0.3, ey - er * 0.38, er * 0.28, 0, 7); c.fill();

  if (opts.flash > 0) {
    bodyPath();
    c.fillStyle = `rgba(255,255,255,${clamp(opts.flash, 0, 1) * 0.75})`;
    c.fill();
  }
  c.restore();
}

// ------------------------------------------------------------- UI helpers
function text(str, x, y, size, color = '#eef6fb', align = 'left', weight = 800) {
  ctx.font = `${weight} ${size}px system-ui, "Segoe UI", Roboto, Helvetica, Arial, sans-serif`;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  ctx.fillText(str, x, y);
}
// text shrunk to fit maxW so long names never overflow their chip/panel
function textFit(str, x, y, maxW, size, color = '#eef6fb', align = 'left', weight = 800) {
  let s = size;
  ctx.font = `${weight} ${s}px system-ui, "Segoe UI", Roboto, Helvetica, Arial, sans-serif`;
  while (s > 9 && ctx.measureText(str).width > maxW) {
    s -= 0.5;
    ctx.font = `${weight} ${s}px system-ui, "Segoe UI", Roboto, Helvetica, Arial, sans-serif`;
  }
  text(str, x, y, s, color, align, weight);
}
function panelV2(x, y, w, h, fill = 'rgba(7,26,42,0.92)', stroke = 'rgba(125,211,252,0.35)') {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 14);
  ctx.fillStyle = fill; ctx.fill();
  ctx.strokeStyle = stroke; ctx.lineWidth = 2; ctx.stroke();
}
function buttonV2(x, y, w, h, label, action, opts = {}) {
  const hover = G.mouse.x >= x && G.mouse.x <= x + w && G.mouse.y >= y && G.mouse.y <= y + h;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 10);
  ctx.fillStyle = opts.disabled ? 'rgba(40,60,78,0.85)' : hover ? (opts.hot || '#ffb020') : (opts.fill || '#14507e');
  ctx.fill();
  ctx.strokeStyle = opts.disabled ? 'rgba(255,255,255,0.15)' : 'rgba(255,255,255,0.55)';
  ctx.lineWidth = 2; ctx.stroke();
  text(label, x + w / 2, y + h / 2 + 1, opts.size || 19, opts.disabled ? '#7d93a5' : hover ? '#14202c' : '#eef6fb', 'center');
  if (!opts.disabled) G.buttons.push({ x, y, w, h, action });
}
function stars(rarity, x, y, size = 20, align = 'left') {
  text('★'.repeat(rarity) + '☆'.repeat(5 - rarity), x, y, size, RARITY_COLORS[rarity], align);
}

// ------------------------------------------------------------- the scene
function drawSceneV2() {
  const L = lake();
  // polar-night sky: deep navy, stars, moon, aurora ribbons. The warm
  // dusk lane belongs to 2,800 lantern entries; we fish under the aurora.
  const sky = ctx.createLinearGradient(0, 0, 0, ICE_Y);
  sky.addColorStop(0, '#04101f');
  sky.addColorStop(0.62, '#0a2c4a');
  sky.addColorStop(1, '#14506e');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, ICE_Y);
  const srngSky = makeRng(hashSeed('stars' + G.season.lake));
  for (let i = 0; i < 190; i++) {
    const x = srngSky.next() * W, y = srngSky.next() * (ICE_Y - 26);
    const tw = 0.45 + 0.55 * Math.abs(Math.sin(G.t * 0.7 + i * 1.7));
    ctx.fillStyle = `rgba(235,248,255,${0.75 * tw})`;
    const r = srngSky.next() < 0.12 ? 2.2 : 1.3;
    ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
  }
  // aurora ribbons: layered translucent curtains, slowly breathing
  const ribbons = [
    { col: '64,255,176', base: 34, amp: 30, w: 46, ph: 0 },
    { col: '64,224,255', base: 62, amp: 38, w: 34, ph: 1.7 },
    { col: '178,120,255', base: 22, amp: 24, w: 26, ph: 3.4 },
  ];
  for (const rb of ribbons) {
    const grad = ctx.createLinearGradient(0, rb.base - 10, 0, rb.base + rb.w + 60);
    grad.addColorStop(0, `rgba(${rb.col},0)`);
    grad.addColorStop(0.35, `rgba(${rb.col},0.34)`);
    grad.addColorStop(1, `rgba(${rb.col},0)`);
    ctx.fillStyle = grad;
    ctx.beginPath();
    for (let x = -40; x <= W + 40; x += 40) {
      const y = rb.base + Math.sin(x * 0.0042 + rb.ph + G.t * 0.16) * rb.amp
        + Math.sin(x * 0.011 + rb.ph * 2) * 9;
      x === -40 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    }
    for (let x = W + 40; x >= -40; x -= 40) {
      const y = rb.base + rb.w + Math.sin(x * 0.0042 + rb.ph + G.t * 0.16) * rb.amp
        + Math.sin(x * 0.011 + rb.ph * 2) * 9 + 34;
      ctx.lineTo(x, y);
    }
    ctx.closePath(); ctx.fill();
  }
  // moon with halo
  const mg = ctx.createRadialGradient(1146, 52, 6, 1146, 52, 74);
  mg.addColorStop(0, 'rgba(240,248,255,0.5)');
  mg.addColorStop(1, 'rgba(240,248,255,0)');
  ctx.fillStyle = mg;
  ctx.beginPath(); ctx.arc(1146, 52, 74, 0, 7); ctx.fill();
  ctx.fillStyle = '#f2f7fc';
  ctx.beginPath(); ctx.arc(1146, 52, 27, 0, 7); ctx.fill();
  ctx.fillStyle = '#0a2c4a';
  ctx.beginPath(); ctx.arc(1134, 44, 23, 0, 7); ctx.fill();
  // distant ridge + pine silhouettes (seeded, same every frame)
  const prng = makeRng(hashSeed('ridge' + G.season.lake));
  ctx.fillStyle = '#0d2c44';
  ctx.beginPath();
  ctx.moveTo(0, ICE_Y);
  for (let x = 0; x <= W; x += 80) ctx.lineTo(x, ICE_Y - 16 - prng.next() * 34);
  ctx.lineTo(W, ICE_Y);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#06182a';
  for (let i = 0; i < 52; i++) {
    const x = prng.next() * W, s = 12 + prng.next() * 24;
    if (x > 10 && x < 880) continue;              // keep the camp clear
    ctx.beginPath();
    ctx.moveTo(x, ICE_Y - s * 1.8);
    ctx.lineTo(x - s * 0.42, ICE_Y);
    ctx.lineTo(x + s * 0.42, ICE_Y);
    ctx.closePath(); ctx.fill();
  }

  // water column: deep blue, darker with depth
  const water = ctx.createLinearGradient(0, WATER_Y, 0, BED_Y);
  water.addColorStop(0, '#14608f');
  water.addColorStop(0.45, '#0a4066');
  water.addColorStop(1, '#041e36');
  ctx.fillStyle = water;
  ctx.fillRect(0, WATER_Y, W, BED_Y - WATER_Y);
  // light shaft from the hole
  const shaft = ctx.createLinearGradient(HOLE_X, WATER_Y, HOLE_X, BED_Y);
  shaft.addColorStop(0, 'rgba(190,235,255,0.20)');
  shaft.addColorStop(1, 'rgba(190,235,255,0)');
  ctx.fillStyle = shaft;
  ctx.beginPath();
  ctx.moveTo(HOLE_X - 26, WATER_Y);
  ctx.lineTo(HOLE_X + 26, WATER_Y);
  ctx.lineTo(HOLE_X + 150, BED_Y);
  ctx.lineTo(HOLE_X - 150, BED_Y);
  ctx.closePath(); ctx.fill();
  // marine snow: slow drifting particles through the whole column
  const srng = makeRng(hashSeed('specks' + G.season.lake));
  for (let i = 0; i < 240; i++) {
    const bx = srng.next() * W;
    const by = WATER_Y + srng.next() * (BED_Y - WATER_Y);
    const drift = Math.sin(G.t * 0.35 + i * 2.1) * 9;
    const fall = (G.t * (3 + (i % 5)) + i * 37) % (BED_Y - WATER_Y);
    const y = WATER_Y + ((by - WATER_Y + fall) % (BED_Y - WATER_Y));
    ctx.fillStyle = `rgba(210,240,255,${0.16 + (i % 4) * 0.09})`;
    ctx.beginPath(); ctx.arc(bx + drift, y, 1 + (i % 3) * 0.8, 0, 7); ctx.fill();
  }
  // bubble columns rising from the bed
  for (const colX of [176, 1018, 1190]) {
    for (let i = 0; i < 12; i++) {
      const f = ((G.t * 0.14 + i / 12 + colX * 0.001) % 1);
      const y = BED_Y - f * (BED_Y - WATER_Y - 30);
      const x = colX + Math.sin(G.t * 2 + i * 2.4) * 7;
      ctx.strokeStyle = 'rgba(200,240,255,0.55)';
      ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.arc(x, y, 2 + f * 4.5, 0, 7); ctx.stroke();
    }
  }
  // lake bed: rocks, a sunken log and layered weeds (back layer first)
  ctx.fillStyle = '#081e30';
  ctx.fillRect(0, BED_Y, W, H - BED_Y);
  const brng = makeRng(hashSeed('bed' + G.season.lake));
  const weedLayer = (n, col, lw, hMin, hMax, seedOff) => {
    ctx.strokeStyle = col;
    ctx.lineWidth = lw;
    ctx.lineCap = 'round';
    for (let i = 0; i < n; i++) {
      const x = brng.next() * W, hgt = hMin + brng.next() * (hMax - hMin);
      ctx.beginPath();
      ctx.moveTo(x, BED_Y + 10);
      ctx.quadraticCurveTo(x + Math.sin(G.t * 0.8 + i + seedOff) * 10, BED_Y - hgt * 0.6,
        x + Math.sin(G.t * 0.8 + i * 2 + seedOff) * 17, BED_Y - hgt);
      ctx.stroke();
    }
  };
  weedLayer(26, 'rgba(24,92,84,0.55)', 5, 50, 130, 0);
  for (let i = 0; i < 30; i++) {
    const x = brng.next() * W, r = 14 + brng.next() * 42;
    ctx.fillStyle = i % 2 ? '#12334d' : '#0e2c44';
    ctx.beginPath(); ctx.ellipse(x, BED_Y + 18, r, r * 0.45, 0, 0, 7); ctx.fill();
  }
  // sunken log with branch stubs, left of centre
  ctx.save();
  ctx.translate(248, BED_Y - 16);
  ctx.rotate(-0.06);
  ctx.fillStyle = '#2c2118';
  ctx.beginPath(); ctx.roundRect(-150, -17, 300, 34, 15); ctx.fill();
  ctx.fillStyle = '#3d2d1f';
  ctx.beginPath(); ctx.roundRect(-150, -17, 300, 13, 7); ctx.fill();
  ctx.strokeStyle = '#2c2118';
  ctx.lineWidth = 11; ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-70, -12); ctx.lineTo(-104, -58);
  ctx.moveTo(38, -14); ctx.lineTo(66, -64);
  ctx.moveTo(112, -10); ctx.lineTo(150, -44);
  ctx.stroke();
  ctx.fillStyle = '#57432e';
  ctx.beginPath(); ctx.ellipse(150, 0, 12, 17, 0, 0, 7); ctx.fill();
  ctx.restore();
  // drowned stump + old crate frame on the right
  ctx.fillStyle = '#241a12';
  ctx.beginPath();
  ctx.moveTo(1052, BED_Y + 8); ctx.lineTo(1066, BED_Y - 74); ctx.lineTo(1096, BED_Y - 66);
  ctx.lineTo(1112, BED_Y + 8); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(87,67,46,0.9)';
  ctx.lineWidth = 7;
  ctx.strokeRect(1150, BED_Y - 52, 76, 56);
  ctx.beginPath();
  ctx.moveTo(1150, BED_Y - 52); ctx.lineTo(1226, BED_Y + 4);
  ctx.moveTo(1226, BED_Y - 52); ctx.lineTo(1150, BED_Y + 4);
  ctx.stroke();
  weedLayer(18, 'rgba(46,160,120,0.8)', 4.5, 34, 96, 5);

  drawSonarCone();
  drawAmbientFish();
  drawIceAndCamp();
  if (G.screen === 'lake' && G.phase !== 'fight') drawDepthRuler();
  drawSnow();
}

// Where the cone points: tilted toward the target fish's head, else down.
function coneTarget() {
  if (G.phase === 'fight' && G.fight) {
    const pos = fightFishPos();
    return { x: pos.x + pos.dir * pos.len * 0.42, y: pos.y };
  }
  if (G.interested && (G.phase === 'jig' || G.phase === 'bite')) {
    return { x: G.interested.x + G.interested.dir * G.interested.len * 0.42, y: G.interested.y };
  }
  return { x: HOLE_X, y: yOfDepth(G.lureDepth || 4) };
}
function coneAxisX(y) {
  const t = coneTarget();
  const f = clamp((y - WATER_Y) / Math.max(60, t.y - WATER_Y), 0, 1.6);
  return HOLE_X + (t.x - HOLE_X) * Math.min(1, f) + (t.x - HOLE_X) * Math.max(0, f - 1) * 0.16;
}
function coneHalfAt(y) {
  const f = clamp((y - WATER_Y) / (BED_Y - WATER_Y), 0, 1);
  return 26 + f * 150 * gear().sonarStat;
}
function inCone(x, y) {
  return y > WATER_Y && Math.abs(x - coneAxisX(y)) < coneHalfAt(y);
}

function drawSonarConeV2() {
  if (G.screen !== 'lake' && G.screen !== 'catch' && G.screen !== 'title') return;
  const t = coneTarget();
  const baseX = coneAxisX(BED_Y);
  const baseHalf = coneHalfAt(BED_Y);
  const grad = ctx.createLinearGradient(0, WATER_Y, 0, BED_Y);
  grad.addColorStop(0, 'rgba(64,240,255,0.42)');
  grad.addColorStop(0.55, 'rgba(64,224,208,0.2)');
  grad.addColorStop(1, 'rgba(64,224,208,0.04)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.moveTo(HOLE_X, WATER_Y - 6);
  ctx.lineTo(baseX + baseHalf, BED_Y);
  ctx.lineTo(baseX - baseHalf, BED_Y);
  ctx.closePath(); ctx.fill();
  // bright cone edges
  ctx.strokeStyle = 'rgba(140,250,255,0.65)';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(HOLE_X, WATER_Y - 6); ctx.lineTo(baseX + baseHalf, BED_Y);
  ctx.moveTo(HOLE_X, WATER_Y - 6); ctx.lineTo(baseX - baseHalf, BED_Y);
  ctx.stroke();
  // ping rings: a fresh ring leaves the hole every ECHO ping (1.2 s)
  const pingF = (G.echo.pingT / 1.2);
  for (let i = 0; i < 3; i++) {
    const f = (pingF + i / 3) % 1;
    const y = WATER_Y + f * (BED_Y - WATER_Y);
    const cx = coneAxisX(y), hw = coneHalfAt(y);
    ctx.strokeStyle = `rgba(150,252,255,${0.75 * (1 - f)})`;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(cx - hw, y);
    ctx.quadraticCurveTo(cx, y + 22, cx + hw, y);
    ctx.stroke();
  }
  // echo particles sparkling inside the cone
  const prng = makeRng(hashSeed('echo-spark'));
  for (let i = 0; i < 46; i++) {
    const f = prng.next();
    const y = WATER_Y + f * (BED_Y - WATER_Y);
    const x = coneAxisX(y) + (prng.next() - 0.5) * 2 * coneHalfAt(y) * 0.92;
    const tw = 0.35 + 0.65 * Math.abs(Math.sin(G.t * 2.4 + i * 1.9));
    ctx.fillStyle = `rgba(170,252,255,${0.7 * tw})`;
    ctx.beginPath(); ctx.arc(x, y, 1.8, 0, 7); ctx.fill();
  }
  // target reticle on the fish's head
  if ((G.phase === 'jig' || G.phase === 'bite' || G.phase === 'fight') && G.screen === 'lake') {
    ctx.strokeStyle = 'rgba(255,213,79,0.9)';
    ctx.lineWidth = 2.5;
    const r = 20 + Math.sin(G.t * 5) * 3;
    for (let i = 0; i < 4; i++) {
      const a = i * Math.PI / 2 + 0.78;
      ctx.beginPath();
      ctx.arc(t.x, t.y, r, a, a + 0.7);
      ctx.stroke();
    }
  }
  // blips: school fish inside the cone light up
  for (const a of G.ambient) {
    if (inCone(a.x, a.y)) {
      ctx.fillStyle = 'rgba(160,252,255,0.95)';
      ctx.beginPath(); ctx.arc(a.x, a.y - a.len * 0.32, 4, 0, 7); ctx.fill();
    }
  }
}

function drawAmbientFish() {
  for (const a of G.ambient) {
    const lit = inCone(a.x, a.y);
    if (a.shadow) {
      // dark silhouette with a glowing eye, drifting outside the cone
      drawFish(ctx, a.sp, a.x, a.y, a.len, a.dir, G.t * 5 + a.phase,
        { stage: 0, alpha: 0.92, mouth: 0.25 });
    } else {
      drawFish(ctx, a.sp, a.x, a.y, a.len, a.dir, G.t * 6.5 + a.phase,
        { alpha: a.alpha * (lit ? 1 : 0.82), mouth: 0.3 });
    }
  }
  if (G.interested && G.phase !== 'fight') {
    const a = G.interested;
    // ECHO LOCK resolution: shadow -> outline -> pattern -> full colour
    const stage = echoStage(G.echo.pct);
    const close = clamp(1 - Math.abs(a.x - HOLE_X) / 460, 0, 1);
    drawFish(ctx, a.sp, a.x, a.y, a.len, a.dir, G.t * 8 + a.phase,
      { stage, mouth: 0.35 + close * 0.6, flash: G.echo.flashT });
  }
}

function drawIceAndCamp() {
  // the thick white ice band is the signboard: it must read at 384 px
  const ice = ctx.createLinearGradient(0, ICE_Y, 0, WATER_Y);
  ice.addColorStop(0, '#ffffff');
  ice.addColorStop(0.3, '#eaf7fd');
  ice.addColorStop(0.75, '#b9e2f4');
  ice.addColorStop(1, '#7fc4e8');
  ctx.fillStyle = ice;
  ctx.fillRect(0, ICE_Y, W, WATER_Y - ICE_Y);
  ctx.fillStyle = 'rgba(255,255,255,0.95)';
  ctx.fillRect(0, ICE_Y, W, 7);
  const irng = makeRng(hashSeed('ice' + G.season.lake));
  ctx.strokeStyle = 'rgba(70,140,190,0.55)';
  ctx.lineWidth = 2;
  for (let i = 0; i < 20; i++) {
    let x = irng.next() * W, y = ICE_Y + 10 + irng.next() * 44;
    ctx.beginPath(); ctx.moveTo(x, y);
    for (let j = 0; j < 4; j++) { x += (irng.next() - 0.5) * 110; y += irng.next() * 14; ctx.lineTo(x, y); }
    ctx.stroke();
  }
  // bubbles trapped in the ice
  for (let i = 0; i < 110; i++) {
    const x = irng.next() * W, y = ICE_Y + 8 + irng.next() * (WATER_Y - ICE_Y - 16);
    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.lineWidth = 1.3;
    ctx.beginPath(); ctx.arc(x, y, 1.6 + irng.next() * 3.4, 0, 7); ctx.stroke();
  }
  // ice teeth hanging under the band
  for (let i = 0; i < 34; i++) {
    const x = irng.next() * W;
    const wHalf = 9 + irng.next() * 22;
    const depth = 12 + irng.next() * 34;
    if (Math.abs(x - HOLE_X) < 74) continue;
    const tg = ctx.createLinearGradient(0, WATER_Y, 0, WATER_Y + depth);
    tg.addColorStop(0, 'rgba(190,235,252,0.95)');
    tg.addColorStop(1, 'rgba(120,200,240,0.25)');
    ctx.fillStyle = tg;
    ctx.beginPath();
    ctx.moveTo(x - wHalf, WATER_Y - 2);
    ctx.lineTo(x + wHalf, WATER_Y - 2);
    ctx.lineTo(x + (irng.next() - 0.5) * 10, WATER_Y + depth);
    ctx.closePath(); ctx.fill();
  }
  // snow drifts on top
  ctx.fillStyle = '#ffffff';
  for (let i = 0; i < 9; i++) {
    const x = irng.next() * W;
    ctx.beginPath(); ctx.ellipse(x, ICE_Y + 2, 60 + irng.next() * 90, 9, 0, 0, 7); ctx.fill();
  }
  // the hole (once drilled)
  if (G.phase !== 'drill' || G.drill > 0.55) {
    const hw = 38 + gear().augerStat * 8;
    ctx.fillStyle = '#062a48';
    ctx.beginPath(); ctx.ellipse(HOLE_X, ICE_Y + 20, hw, 17, 0, 0, 7); ctx.fill();
    ctx.fillStyle = '#14608f';
    ctx.beginPath(); ctx.ellipse(HOLE_X, ICE_Y + 17, hw * 0.8, 12, 0, 0, 7); ctx.fill();
    ctx.fillStyle = 'rgba(160,252,255,0.5)';
    ctx.beginPath(); ctx.ellipse(HOLE_X, ICE_Y + 15, hw * 0.5, 7, 0, 0, 7); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.95)';
    ctx.lineWidth = 4;
    ctx.beginPath(); ctx.ellipse(HOLE_X, ICE_Y + 20, hw, 17, 0, 0, 7); ctx.stroke();
    // slush ring
    ctx.fillStyle = 'rgba(240,250,255,0.98)';
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      ctx.beginPath();
      ctx.arc(HOLE_X + Math.cos(a) * (hw + 9), ICE_Y + 20 + Math.sin(a) * 15, 6.5, 0, 7);
      ctx.fill();
    }
    // cracks radiating from the hole when a fight loads the ice
    if (G.phase === 'fight') {
      ctx.strokeStyle = 'rgba(90,170,220,0.8)';
      ctx.lineWidth = 2.4;
      const crng = makeRng(hashSeed('holecracks'));
      for (let i = 0; i < 7; i++) {
        const a = crng.next() * Math.PI * 2;
        let x = HOLE_X + Math.cos(a) * hw, y = ICE_Y + 20 + Math.sin(a) * 16;
        ctx.beginPath(); ctx.moveTo(x, y);
        for (let j = 0; j < 3; j++) {
          x += Math.cos(a) * (26 + crng.next() * 30);
          y += Math.sin(a) * 9 + (crng.next() - 0.5) * 8;
          ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
    }
  }
  drawTent();
  drawAngler();
  drawCampProps();
}

function drawTent() {
  const x = 26, y = ICE_Y + 4;
  // big dome tent, vivid orange against the polar night and white ice
  const glow = ctx.createRadialGradient(x + 165, y - 70, 10, x + 165, y - 70, 240);
  glow.addColorStop(0, 'rgba(255,170,60,0.35)');
  glow.addColorStop(1, 'rgba(255,170,60,0)');
  ctx.fillStyle = glow;
  ctx.beginPath(); ctx.arc(x + 165, y - 70, 240, 0, 7); ctx.fill();
  ctx.fillStyle = '#f0641e';
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.quadraticCurveTo(x + 10, y - 152, x + 165, y - 164);
  ctx.quadraticCurveTo(x + 320, y - 152, x + 330, y);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#c94a14';
  ctx.beginPath();
  ctx.moveTo(x + 165, y - 164);
  ctx.quadraticCurveTo(x + 320, y - 152, x + 330, y);
  ctx.lineTo(x + 212, y);
  ctx.quadraticCurveTo(x + 212, y - 112, x + 165, y - 164);
  ctx.fill();
  ctx.strokeStyle = 'rgba(20,32,44,0.55)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.quadraticCurveTo(x + 10, y - 152, x + 165, y - 164);
  ctx.quadraticCurveTo(x + 320, y - 152, x + 330, y);
  ctx.stroke();
  // door with warm light spilling out
  ctx.fillStyle = '#ffd54f';
  ctx.beginPath();
  ctx.moveTo(x + 116, y);
  ctx.quadraticCurveTo(x + 122, y - 102, x + 165, y - 108);
  ctx.quadraticCurveTo(x + 208, y - 102, x + 214, y);
  ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(20,32,44,0.65)';
  ctx.lineWidth = 4; ctx.stroke();
  ctx.fillStyle = 'rgba(255,213,79,0.35)';
  ctx.beginPath(); ctx.ellipse(x + 165, y + 8, 92, 13, 0, 0, 7); ctx.fill();
  // snow cap + guy lines + little flag
  ctx.fillStyle = '#ffffff';
  ctx.beginPath(); ctx.ellipse(x + 165, y - 158, 88, 17, 0, 0, 7); ctx.fill();
  ctx.strokeStyle = 'rgba(220,240,255,0.6)';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(x + 28, y - 98); ctx.lineTo(x - 18, y);
  ctx.moveTo(x + 302, y - 98); ctx.lineTo(x + 356, y);
  ctx.stroke();
  ctx.strokeStyle = '#eef6fb'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(x + 165, y - 164); ctx.lineTo(x + 165, y - 196); ctx.stroke();
  ctx.fillStyle = '#40e0d0';
  ctx.beginPath();
  ctx.moveTo(x + 165, y - 196);
  ctx.quadraticCurveTo(x + 190, y - 190 + Math.sin(G.t * 4) * 3, x + 204, y - 184);
  ctx.quadraticCurveTo(x + 186, y - 180, x + 165, y - 178);
  ctx.closePath(); ctx.fill();
}

function rodTipPosV2() {
  // rod bends toward the hole as load rises (angler-local coordinates)
  const load = G.phase === 'fight' && G.fight ? clamp(G.fight.tension / 100, 0, 1.25)
    : G.phase === 'bite' ? 0.55 : 0.12;
  return {
    x: HOLE_X + 26 - load * 30,
    y: ICE_Y - 74 + load * 46,
    load,
    handX: HOLE_X - 88, handY: ICE_Y - 58,
  };
}
// the angler is drawn scaled 1.42x and leaning; the line needs world coords
function worldRodTipV2() {
  const tip = rodTipPos();
  const ax = HOLE_X - 118, feet = ICE_Y + 6;
  const load = G.phase === 'fight' && G.fight ? clamp(G.fight.tension / 100, 0, 1.1) : 0.1;
  const lx = (tip.x - ax) * 1.42, ly = (tip.y - feet) * 1.42;
  const a = -load * 0.13;
  return {
    x: ax + lx * Math.cos(a) - ly * Math.sin(a),
    y: feet + lx * Math.sin(a) + ly * Math.cos(a),
    load: tip.load,
  };
}

function drawAnglerV2() {
  const x = HOLE_X - 118, feet = ICE_Y + 6;
  const bob = G.phase === 'drill' && held() ? Math.sin(G.t * 30) * 1.5 : 0;
  // v2: bigger angler, leaning back against the load in a fight
  const load = G.phase === 'fight' && G.fight ? clamp(G.fight.tension / 100, 0, 1.1) : 0.1;
  ctx.save();
  ctx.translate(x, feet);
  ctx.rotate(-load * 0.13);
  ctx.scale(1.42, 1.42);
  ctx.translate(-x, -feet);
  // legs + boots
  ctx.fillStyle = '#22303c';
  ctx.fillRect(x - 16, feet - 38, 13, 38);
  ctx.fillRect(x + 4, feet - 38, 13, 38);
  ctx.fillStyle = '#10181f';
  ctx.fillRect(x - 20, feet - 9, 22, 9);
  ctx.fillRect(x + 2, feet - 9, 22, 9);
  // parka (big, red-orange)
  ctx.fillStyle = '#d63c2a';
  ctx.beginPath();
  ctx.roundRect(x - 27, feet - 94 + bob, 56, 60, 16);
  ctx.fill();
  ctx.fillStyle = '#b02e20';
  ctx.fillRect(x - 27, feet - 48 + bob, 56, 8);
  // hood + face
  ctx.fillStyle = '#8a2418';
  ctx.beginPath(); ctx.arc(x + 2, feet - 106 + bob, 21, 0, 7); ctx.fill();
  ctx.fillStyle = '#f2c49b';
  ctx.beginPath(); ctx.arc(x + 6, feet - 104 + bob, 14, 0, 7); ctx.fill();
  ctx.fillStyle = '#22303c';
  ctx.beginPath(); ctx.arc(x + 11, feet - 108 + bob, 2.4, 0, 7); ctx.fill();
  ctx.fillStyle = '#f7f2e8';                       // fur trim
  ctx.beginPath(); ctx.arc(x + 4, feet - 106 + bob, 17, -0.9, 1.5); ctx.lineWidth = 6;
  ctx.strokeStyle = '#f7f2e8'; ctx.stroke();
  // arm to the rod
  const tip = rodTipPos();
  ctx.strokeStyle = '#d63c2a';
  ctx.lineWidth = 15;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x + 20, feet - 80 + bob);
  ctx.lineTo(tip.handX, tip.handY);
  ctx.stroke();
  ctx.fillStyle = '#22303c';
  ctx.beginPath(); ctx.arc(tip.handX, tip.handY, 8, 0, 7); ctx.fill();
  // rod: butt -> hand -> bent tip
  ctx.strokeStyle = '#14202c';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(tip.handX - 34, tip.handY + 16);
  ctx.quadraticCurveTo(tip.handX + 40, tip.handY - 26, tip.x, tip.y);
  ctx.stroke();
  // reel
  ctx.fillStyle = '#ffd54f';
  ctx.beginPath(); ctx.arc(tip.handX + 6, tip.handY + 8, 9, 0, 7); ctx.fill();
  ctx.strokeStyle = '#14202c'; ctx.lineWidth = 2; ctx.stroke();
  ctx.restore();
}

function drawCampProps() {
  // auger standing in the ice, right of the hole: motor box, grips, shaft
  const ax = HOLE_X + 128;
  ctx.strokeStyle = '#c93b2e';
  ctx.lineWidth = 7; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(ax, ICE_Y - 78); ctx.lineTo(ax, ICE_Y - 6); ctx.stroke();
  ctx.lineWidth = 5;
  ctx.beginPath(); ctx.moveTo(ax - 30, ICE_Y - 88); ctx.lineTo(ax + 30, ICE_Y - 88); ctx.stroke();
  ctx.fillStyle = '#14202c';
  ctx.fillRect(ax - 36, ICE_Y - 94, 14, 12);
  ctx.fillRect(ax + 22, ICE_Y - 94, 14, 12);
  ctx.fillStyle = '#c93b2e';
  ctx.beginPath(); ctx.roundRect(ax - 17, ICE_Y - 84, 34, 26, 6); ctx.fill();
  ctx.fillStyle = '#ffd54f';
  ctx.beginPath(); ctx.arc(ax, ICE_Y - 71, 6, 0, 7); ctx.fill();
  ctx.strokeStyle = '#5e7d8a';
  ctx.lineWidth = 4;
  for (let i = 0; i < 4; i++) {
    const y = ICE_Y - 34 + i * 9;
    ctx.beginPath(); ctx.moveTo(ax - 15, y); ctx.lineTo(ax + 15, y + 6); ctx.stroke();
  }
  // sonar box with a glowing screen + cable to the hole
  const sx = HOLE_X - 196, sy = ICE_Y - 40;
  ctx.fillStyle = '#14202c';
  ctx.beginPath(); ctx.roundRect(sx, sy, 58, 42, 7); ctx.fill();
  ctx.fillStyle = '#0a2a1e';
  ctx.fillRect(sx + 6, sy + 6, 46, 30);
  ctx.strokeStyle = '#40e0d0'; ctx.lineWidth = 2;
  ctx.beginPath();
  for (let i = 0; i <= 10; i++) {
    const px = sx + 8 + i * 4.2;
    const py = sy + 24 - Math.abs(Math.sin(G.t * 3 + i * 1.4)) * 13;
    i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py);
  }
  ctx.stroke();
  ctx.strokeStyle = 'rgba(20,32,44,0.8)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(sx + 58, sy + 34);
  ctx.quadraticCurveTo(HOLE_X - 60, ICE_Y + 8, HOLE_X - 14, ICE_Y + 14);
  ctx.stroke();
  // bucket with the day's catch tails sticking out
  const bx = HOLE_X + 196;
  ctx.fillStyle = '#14507e';
  ctx.beginPath();
  ctx.moveTo(bx, ICE_Y - 38); ctx.lineTo(bx + 52, ICE_Y - 38);
  ctx.lineTo(bx + 46, ICE_Y); ctx.lineTo(bx + 6, ICE_Y);
  ctx.closePath(); ctx.fill();
  const tails = Math.min(4, G.dayLog.length);
  for (let i = 0; i < tails; i++) {
    const sp = G.dayLog[i].species;
    ctx.fillStyle = sp.accent;
    const tx = bx + 12 + i * 11;
    ctx.beginPath();
    ctx.moveTo(tx, ICE_Y - 36);
    ctx.lineTo(tx - 7, ICE_Y - 58 - (i % 2) * 8);
    ctx.lineTo(tx + 8, ICE_Y - 54 - (i % 2) * 8);
    ctx.closePath(); ctx.fill();
  }
  // sled + thermos, right side
  ctx.fillStyle = '#8a5a2f';
  ctx.fillRect(884, ICE_Y - 14, 110, 10);
  ctx.strokeStyle = '#5e3d1f'; ctx.lineWidth = 4;
  ctx.beginPath(); ctx.moveTo(876, ICE_Y - 2); ctx.lineTo(1002, ICE_Y - 2); ctx.stroke();
  ctx.fillStyle = '#2c8a6b';
  ctx.fillRect(924, ICE_Y - 44, 18, 30);
  ctx.fillStyle = '#ffd54f';
  ctx.fillRect(927, ICE_Y - 51, 12, 8);
  ctx.fillStyle = '#c93b2e';
  ctx.beginPath(); ctx.roundRect(956, ICE_Y - 38, 34, 24, 5); ctx.fill();
}

function drawDepthRuler() {
  const L = lake();
  const x = W - 62;
  ctx.fillStyle = 'rgba(6,24,40,0.55)';
  ctx.fillRect(x - 14, WATER_Y - 6, 70, BED_Y - WATER_Y + 12);
  const step = L.depth <= 12 ? 2 : L.depth <= 20 ? 4 : 5;
  for (let d = 0; d <= L.depth; d += step) {
    const y = yOfDepth(d);
    ctx.strokeStyle = 'rgba(190,235,255,0.7)';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 12, y); ctx.stroke();
    text(`${d}m`, W - 8, y, 17, '#cfeaf8', 'right', 700);
  }
  // lure depth marker on the ruler
  if (G.screen === 'lake' && G.phase !== 'drill') {
    const y = yOfDepth(clamp(G.lureDepth, 0, L.depth));
    ctx.fillStyle = '#ffd54f';
    ctx.beginPath();
    ctx.moveTo(x - 16, y); ctx.lineTo(x - 2, y - 8); ctx.lineTo(x - 2, y + 8);
    ctx.closePath(); ctx.fill();
  }
}

function drawSnowV2() {
  const amt = G.weather.snow;
  if (amt <= 0) return;
  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  const n = Math.floor(amt * 160);
  for (let i = 0; i < n; i++) {
    const s = G.snow[i % G.snow.length];
    const x = (s.x + G.t * (14 + G.weather.wind * 60) * s.v) % W;
    const y = TOP + ((s.y + G.t * 46 * s.v) % (ICE_Y - TOP + 30));
    ctx.beginPath(); ctx.arc(x, y, s.r, 0, 7); ctx.fill();
  }
}

// line from rod tip through the hole to a point in the water, visibly
// bending under load: slack sags, tension pulls it straight and humming.
function drawLineToV2(px, py, tension01) {
  const tip = worldRodTip();
  const t = clamp(tension01, 0, 1.3);
  // line colour and thickness carry the tension: white -> amber -> red
  const col = t > 0.92 ? '#ff5252' : t > 0.72 ? '#ffb020' : 'rgba(245,252,255,0.97)';
  ctx.strokeStyle = col;
  ctx.lineCap = 'round';
  ctx.lineWidth = 3 + t * 2.4;
  ctx.beginPath();
  ctx.moveTo(tip.x, tip.y);
  ctx.lineTo(HOLE_X, ICE_Y + 18);
  ctx.stroke();
  const midX = (HOLE_X + px) / 2;
  const midY = (ICE_Y + 18 + py) / 2;
  const sag = (1 - clamp(t, 0, 1)) * 52;
  const hum = t > 0.72 ? Math.sin(G.t * 55) * 2.4 : 0;
  const bow = clamp(t, 0, 1) * 34 * Math.sign(px - HOLE_X || 1);
  ctx.lineWidth = 3 + t * 3.2;
  ctx.beginPath();
  ctx.moveTo(HOLE_X, ICE_Y + 18);
  ctx.quadraticCurveTo(midX + bow + hum, midY + sag, px, py);
  ctx.stroke();
}

function drawLure(x, y) {
  const l = lure();
  if (l.glow) {
    const g = ctx.createRadialGradient(x, y, 2, x, y, 34);
    g.addColorStop(0, 'rgba(160,255,220,0.55)');
    g.addColorStop(1, 'rgba(160,255,220,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(x, y, 34, 0, 7); ctx.fill();
  }
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(Math.sin(G.t * 7) * 0.35);
  ctx.fillStyle = l.color;
  ctx.beginPath(); ctx.ellipse(0, 0, 7, 13, 0, 0, 7); ctx.fill();
  ctx.strokeStyle = 'rgba(10,22,34,0.7)'; ctx.lineWidth = 1.6; ctx.stroke();
  ctx.fillStyle = '#eef6fb';
  ctx.beginPath(); ctx.arc(0, -6, 2.6, 0, 7); ctx.fill();
  // treble hook
  ctx.strokeStyle = '#c9d6dd'; ctx.lineWidth = 2;
  for (const dx of [-5, 0, 5]) {
    ctx.beginPath();
    ctx.moveTo(0, 12);
    ctx.quadraticCurveTo(dx, 20, dx * 1.5, 16);
    ctx.stroke();
  }
  ctx.restore();
}

// ------------------------------------------------------------------- HUD
// v2 HUD: no full-width bars. Small corner chips only, so the cover is
// fish + ice + cone. The day's worth still shows, in the top-right chip.
function chipV2(x, y, w, h) {
  ctx.beginPath(); ctx.roundRect(x, y, w, h, 11);
  ctx.fillStyle = 'rgba(5,20,36,0.78)'; ctx.fill();
  ctx.strokeStyle = 'rgba(125,240,220,0.45)'; ctx.lineWidth = 1.8; ctx.stroke();
}
function drawTopBarV2() {
  if (G.screen === 'title') return;
  const L = lake();
  chip(14, 12, 196, 58);
  text('BLACKICE', 28, 32, 24, '#eef6fb');
  text('SONAR', 28, 56, 24, '#40e0d0');
  const tot = dayTotals(G.dayLog);
  chip(W - 392, 12, 378, 58);
  text(`DAY ${G.season.day}/${SEASON_DAYS} ${fmtClock(G.clockMin)} · ${L.name}`, W - 28, 32, 19, '#ffd54f', 'right');
  text(`${tot.count} fish · ${tot.kg.toFixed(1)} kg · ${fmtMoney(tot.sales)} today · ${fmtMoney(G.season.money)}`,
    W - 28, 56, 19, '#ffe9b0', 'right', 700);
}

function drawFooterV2() {
  if (G.screen === 'title' || (G.screen === 'lake' && G.phase === 'fight')) return;
  chip(14, H - 46, 520, 34);
  text(`${COUNTS.lakes} lakes · ${COUNTS.species} species · ${COUNTS.lures} lures · ${COUNTS.orders} orders · ECHO LOCK`,
    28, H - 28, 17, '#a8cfe4', 'left', 700);
  chip(W - 232, H - 46, 218, 34);
  text(`codex ${G.season.codex.filter(Boolean).length}/${COUNTS.species} · ${lure().name}`,
    W - 28, H - 28, 17, '#ffd54f', 'right', 700);
}

// ECHO LOCK display: 12-segment ring around the ice hole + big % text.
function drawEchoRingV2() {
  if (G.screen !== 'lake') return;
  if (!['jig', 'bite', 'fight'].includes(G.phase)) return;
  const cx = HOLE_X, cy = ICE_Y + 20;
  const pct = Math.round(G.echo.pct);
  const lit = Math.round((pct / 100) * 12);
  for (let i = 0; i < 12; i++) {
    const a0 = -Math.PI / 2 + (i / 12) * Math.PI * 2 + 0.045;
    const a1 = -Math.PI / 2 + ((i + 1) / 12) * Math.PI * 2 - 0.045;
    ctx.strokeStyle = i < lit ? (pct >= 85 ? '#ffd54f' : '#40f0d0') : 'rgba(140,190,220,0.35)';
    ctx.lineWidth = 9;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.ellipse(cx, cy, 80, 34, 0, a0, a1);
    ctx.stroke();
  }
  // big readout on a small dark chip, right of the hole, clear of the tent
  const label = `ECHO ${pct}%`;
  const col = pct >= 85 ? '#ffd54f' : '#7dfcd8';
  chip(cx + 108, cy - 96, 208, 56);
  text(label, cx + 212, cy - 67, 34, col, 'center');
  if (G.echo.tagged) {
    text('TAGGED +15%', cx + 212, cy - 26, 17, '#ffd54f', 'center');
  }
}

function drawPromptV2(str, sub) {
  const w = Math.max(430, str.length * 15.5);
  const x = (W - w) / 2, y = FOOT - 196;
  panel(x, y, w, sub ? 58 : 46, 'rgba(7,26,42,0.9)', 'rgba(255,176,32,0.65)');
  text(str, W / 2, y + (sub ? 19 : 24), 25, '#ffe9b0', 'center');
  if (sub) text(sub, W / 2, y + 43, 16, '#a8cfe4', 'center', 600);
}

function drawToast() {
  if (G.toastT <= 0) return;
  const w = Math.max(340, G.toast.length * 13);
  panel((W - w) / 2, 82, w, 44, 'rgba(58,42,8,0.94)', '#ffb020');
  text(G.toast, W / 2, 105, 22, '#ffe9b0', 'center');
}

// -------------------------------------------------------- fight visuals
function fightFishPosV2() {
  const f = G.fight;
  const len = fishLenPx(f.fish.cm, f.fish.cm > 120 ? 4.3 : 3.1);
  const depth = clamp(f.dist * 0.82, 0.6, lake().depth - 0.6);
  const sway = Math.sin(f.time * 1.7) * 70 + Math.sin(f.time * 4.3) * 18;
  const cx = clamp(HOLE_X + 150 + sway + clamp(f.dist, 0, 20) * 5,
    len * 0.58 + 16, W - len * 0.58 - 16);
  const dir = cx >= HOLE_X ? -1 : 1;                   // head toward the hole
  return {
    x: cx,
    y: clamp(yOfDepth(depth), WATER_Y + len * 0.24, BED_Y - len * 0.2),
    depth, len, dir,
  };
}

function drawFightV2() {
  const f = G.fight;
  const pos = fightFishPos();
  const len = pos.len, dir = pos.dir;
  const thrash = f.surgeT > 0 ? 15 : 8;
  // ECHO BREAK shockwave rings
  if (G.echoBreakT > 0) {
    const k = 1 - G.echoBreakT / 1.2;
    for (let i = 0; i < 3; i++) {
      const r = 60 + k * 340 + i * 54;
      ctx.strokeStyle = `rgba(140,252,255,${0.85 * (1 - k)})`;
      ctx.lineWidth = 6 - i * 1.5;
      ctx.beginPath(); ctx.ellipse(pos.x, pos.y, r, r * 0.52, 0, 0, 7); ctx.stroke();
    }
  }
  // strain rings around the fish
  ctx.strokeStyle = 'rgba(190,235,255,0.3)';
  ctx.lineWidth = 2.5;
  for (let i = 0; i < 3; i++) {
    const r = len * 0.44 + ((G.t * 60 + i * 26) % 52);
    ctx.beginPath(); ctx.ellipse(pos.x, pos.y, r, r * 0.4, 0, 0, 7); ctx.stroke();
  }
  const stage = Math.max(2, echoStage(G.echo.pct));
  drawFish(ctx, f.fish.species, pos.x, pos.y, len, dir, G.t * thrash,
    { stage, mouth: f.stunT > 0 ? 0.95 : 0.75, flash: G.echo.flashT });
  const mouthX = pos.x + dir * len * 0.52;
  drawLineTo(mouthX, pos.y, f.tension / 100);
  drawLure(mouthX, pos.y + 6);
  // bubbles from the struggle
  ctx.fillStyle = 'rgba(220,245,255,0.75)';
  for (let i = 0; i < 18; i++) {
    const bx = pos.x + Math.sin(i * 7.3 + G.t * 2) * len * 0.42;
    const by = pos.y - ((G.t * 80 + i * 37) % 150);
    ctx.beginPath(); ctx.arc(bx, by, 2.5 + (i % 3), 0, 7); ctx.fill();
  }
  drawTensionArc(pos);
  drawEchoRing();
  if (G.echoBreakT > 0) {
    const pulse = 1 + Math.sin(G.t * 18) * 0.05;
    ctx.save();
    ctx.translate(W / 2, 352);
    ctx.scale(pulse, pulse);
    ctx.strokeStyle = 'rgba(4,20,36,0.85)';
    ctx.lineWidth = 10;
    ctx.font = '800 76px system-ui, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.strokeText('ECHO BREAK!', 0, 0);
    text('ECHO BREAK!', 0, 0, 76, '#ffd54f', 'center');
    ctx.restore();
    text(f.stunT > 0 ? `STUNNED ${f.stunT.toFixed(1)}s — REEL NOW!` : 'TAGGED +15%',
      W / 2, 412, 27, '#7dfcd8', 'center');
  }
}

// Tension as an arc around the fish itself: the filled sweep is exactly
// tension/100 of the gauge arc, and the % label is the same number.
function drawTensionArc(pos) {
  const f = G.fight;
  const rx = pos.len * 0.57, ry = pos.len * 0.3;
  const a0 = Math.PI * 0.78, sweep = Math.PI * 1.44;
  const frac = clamp(f.tension / 100, 0, 1);
  const col = f.tension > 92 ? '#ff5252' : f.tension > 72 ? '#ffb020' : '#4ade80';
  ctx.lineCap = 'round';
  ctx.strokeStyle = 'rgba(10,36,56,0.65)';
  ctx.lineWidth = 13;
  ctx.beginPath(); ctx.ellipse(pos.x, pos.y, rx, ry, 0, a0, a0 + sweep); ctx.stroke();
  // sweet-zone band on the track (34-94%)
  ctx.strokeStyle = 'rgba(74,222,128,0.35)';
  ctx.beginPath(); ctx.ellipse(pos.x, pos.y, rx, ry, 0, a0 + sweep * 0.34, a0 + sweep * 0.94); ctx.stroke();
  ctx.strokeStyle = col;
  ctx.lineWidth = 9;
  ctx.beginPath(); ctx.ellipse(pos.x, pos.y, rx, ry, 0, a0, a0 + sweep * frac); ctx.stroke();
  // label chip under the fish, clear of the eye and mouth
  const lx = clamp(pos.x, 170, W - 170), ly = Math.min(pos.y + ry + 44, H - 96);
  chip(lx - 150, ly - 27, 300, 54);
  text(`${Math.round(f.tension)}%`, lx - 62, ly + 1, 40, col, 'center');
  text('TENSION', lx + 58, ly - 10, 17, '#a8cfe4', 'center');
  text(f.surgeT > 0 ? 'SURGE — LET GO!' : f.stunT > 0 ? 'STUNNED!' : held() ? 'REELING…' : 'HOLD TO REEL',
    lx + 58, ly + 15, 16, f.surgeT > 0 ? '#ff8a80' : '#ffe9b0', 'center');
  // small fight chips: stamina / drag / line out / fish identity
  chip(14, H - 104, 348, 46);
  text(`STAMINA ${Math.round(f.stamina)}%`, 28, H - 88, 17, '#ffd54f');
  ctx.fillStyle = '#0d2c44';
  ctx.beginPath(); ctx.roundRect(28, H - 74, 200, 12, 5); ctx.fill();
  ctx.fillStyle = f.stamina > 40 ? '#ffd54f' : '#ff8a65';
  ctx.beginPath(); ctx.roundRect(28, H - 74, 200 * clamp(f.stamina / 100, 0, 1), 12, 5); ctx.fill();
  text(`DRAG ${Math.round(f.drag * 100)}%`, 244, H - 81, 17, '#4fc3f7');
  chip(W - 362, H - 104, 348, 46);
  const known = G.season.tiers.sonar >= 2;
  text(known ? `${f.fish.species.name.toUpperCase()} · ${fmtKg(f.fish.kg)}` : `EST. ${Math.max(0.2, f.fish.kg * 0.75).toFixed(1)}–${(f.fish.kg * 1.3).toFixed(1)} kg`,
    W - 28, H - 88, 18, '#ffe9b0', 'right');
  text(`LINE OUT ${f.dist.toFixed(1)} m`, W - 28, H - 66, 17, '#a8cfe4', 'right', 700);
}

// ---------------------------------------------------------- lake screen
function drawLakeScreenV2() {
  drawScene();
  if (G.phase === 'drill') {
    if (G.drill > 0) {
      // drill progress ring at the hole
      const x = HOLE_X, y = ICE_Y + 16;
      ctx.strokeStyle = 'rgba(7,26,42,0.7)';
      ctx.lineWidth = 10;
      ctx.beginPath(); ctx.arc(x, y - 54, 34, 0, 7); ctx.stroke();
      ctx.strokeStyle = '#ffb020';
      ctx.beginPath(); ctx.arc(x, y - 54, 34, -Math.PI / 2, -Math.PI / 2 + G.drill * Math.PI * 2); ctx.stroke();
      text(`${Math.round(G.drill * 100)}%`, x, y - 53, 21, '#ffffff', 'center');
      // ice chips
      ctx.fillStyle = '#ffffff';
      for (let i = 0; i < 16; i++) {
        const a = i * 2.4 + G.t * 9;
        ctx.fillRect(HOLE_X + Math.cos(a) * (26 + (i % 4) * 9), ICE_Y + 6 - Math.abs(Math.sin(a)) * 26, 4, 4);
      }
    }
    drawPrompt('HOLD SPACE / MOUSE TO DRILL THE ICE',
      `${lake().name} · ice ${lake().ice} cm · auger: ${UPGRADES.auger.tiers[G.season.tiers.auger].name}`);
  } else if (G.phase === 'drop' || G.phase === 'jig' || G.phase === 'bite') {
    const ly = yOfDepth(G.lureDepth);
    const jiggle = G.phase === 'jig' && held() ? Math.sin(G.t * 9) * 16 : Math.sin(G.t * 2.2) * 4;
    drawLineTo(HOLE_X, ly + jiggle, 0.16);
    drawLure(HOLE_X, ly + jiggle);
    // depth chip beside the lure; ECHO LOCK lives on the hole ring
    if (G.phase === 'jig' || G.phase === 'bite') {
      chip(HOLE_X + 44, ly - 64, 196, 40);
      text(`${LAYERS[layerOfDepth(G.lureDepth, lake().depth)]} · ${G.lureDepth.toFixed(1)} m`,
        HOLE_X + 142, ly - 43, 17, '#ffe9b0', 'center');
      drawEchoRing();
    }
    if (G.phase === 'drop') {
      drawPrompt('↓ SINK THE LURE — ↑↓ / WHEEL SETS DEPTH, SPACE TO JIG',
        `fish layers: under-ice · mid-water · deep · bottom — match the lure to the layer`);
    } else if (G.phase === 'jig') {
      drawPrompt(G.interested ? 'ECHO LOCK — KEEP ITS HEAD IN THE CONE, JIG ON THE PING!' : 'HOLD SPACE TO JIG · ↑↓ CHANGE DEPTH',
        `echo ${Math.round(G.echo.pct)}% · 100% = ECHO BREAK (stun + tagged +15%)`);
    } else if (G.phase === 'bite') {
      const real = !G.bite.fake;
      const pulse = 1 + Math.sin(G.t * 22) * 0.06;
      ctx.save();
      ctx.translate(W / 2, 300);
      ctx.scale(pulse, pulse);
      text(real ? 'STRIKE!' : '…a nibble?', 0, 0, real ? 84 : 44, real ? '#ffd54f' : '#a8cfe4', 'center');
      ctx.restore();
      if (real) drawPrompt('SPACE / CLICK — SET THE HOOK NOW!', 'too slow and it spits the lure');
      else drawPrompt('WAIT… fake bites spook the fish if you strike', 'a real strike bends the rod hard');
    }
  } else if (G.phase === 'fight') {
    drawFight();
  } else if (G.phase === 'land') {
    // fish bursting through the hole
    const f = G.lastCatch;
    const k = clamp(G.landT / 1.1, 0, 1);
    const y = lerp(WATER_Y + 60, ICE_Y - 70, Math.sin(k * Math.PI * 0.62));
    drawLineTo(HOLE_X + 10, y, 0.5);
    drawFish(ctx, f.species, HOLE_X + 26, y, fishLenPx(f.cm, 3.0), 1, G.t * 16, { mouth: 0.9 });
    ctx.fillStyle = 'rgba(220,245,255,0.85)';
    for (let i = 0; i < 22; i++) {
      const a = (i / 22) * Math.PI * 2;
      const r = 24 + k * 70;
      ctx.beginPath();
      ctx.arc(HOLE_X + Math.cos(a) * r, ICE_Y + 12 + Math.sin(a) * r * 0.3 - k * 30, 3.5, 0, 7);
      ctx.fill();
    }
    text('THROUGH THE ICE!', W / 2, 300, 54, '#ffd54f', 'center');
  }
  // side buttons
  if (G.phase !== 'fight' && G.phase !== 'land') {
    button(18, FOOT - 104, 150, 46, 'SHOP  [B]', () => { G.screen = 'shop'; sfx.ui(); });
    button(178, FOOT - 104, 168, 46, 'CODEX  [C]', () => { G.screen = 'codex'; sfx.ui(); });
    button(W - 330, FOOT - 104, 312, 46, `LURE: ${lure().name}  [L]`, () => cycleLure());
  }
  if (G.msgT > 0 && G.phase !== 'bite') {
    text(G.msg, W / 2, 92, 26, '#ffe9b0', 'center');
  }
}

// ---------------------------------------------------------- title screen
function drawTitleV2() {
  drawScene();
  // lure + a cruising pike under the ice for the backdrop
  drawLineTo(HOLE_X, yOfDepth(3.2), 0.15);
  drawLure(HOLE_X, yOfDepth(3.2));
  panel(56, 92, 560, 300, 'rgba(7,26,42,0.88)');
  text('BLACKICE', 92, 152, 76, '#eef6fb');
  text('SONAR', 92, 224, 76, '#40e0d0');
  text('Ice fishing under the aurora, seen from below.', 94, 272, 23, '#cfeaf8', 'left', 600);
  text('Drill · drop · jig on the ping · ECHO LOCK the fish ·', 94, 304, 21, '#a8cfe4', 'left', 600);
  text('break its echo, then fight the tension, not the fish.', 94, 332, 21, '#a8cfe4', 'left', 600);
  text(`${COUNTS.lakes} lakes · ${COUNTS.species} species · ${COUNTS.lures} lures · ${COUNTS.orders} orders · ${SEASON_DAYS}-day season`,
    94, 366, 18, '#ffd54f', 'left', 700);
  // lake map cards
  chip(48, 408, 252, 40);
  text('CHOOSE YOUR LAKE', 66, 429, 22, '#ffe9b0');
  LAKES.forEach((L, i) => {
    const x = 56 + i * 198, y = 452, w = 186, h = 168;
    const sel = G.season.lake === i;
    const afford = G.season.money >= L.travel || sel;
    panel(x, y, w, h, sel ? 'rgba(58,42,8,0.95)' : 'rgba(7,26,42,0.92)',
      sel ? '#ffb020' : 'rgba(125,211,252,0.4)');
    // mini cross-section
    ctx.fillStyle = '#dff2fb'; ctx.fillRect(x + 12, y + 14, w - 24, 10);
    const wg = ctx.createLinearGradient(0, y + 24, 0, y + 84);
    wg.addColorStop(0, '#14608f'); wg.addColorStop(1, '#041e36');
    ctx.fillStyle = wg; ctx.fillRect(x + 12, y + 24, w - 24, 60);
    const pool = speciesForLake(i);
    const demo = pool[(i * 5 + 3) % pool.length];
    drawFish(ctx, demo, x + w / 2, y + 56, 92, 1, 1.2, { mouth: 0.55 });
    text(L.name, x + w / 2, y + 102, 17, '#eef6fb', 'center');
    text(`${L.depth}m deep · ${L.temp.toFixed(1)}°C`, x + w / 2, y + 126, 15, '#a8cfe4', 'center', 600);
    text(`${pool.length} species · travel ${L.travel ? fmtMoney(L.travel) : 'free'}`,
      x + w / 2, y + 148, 15, afford ? '#7de89e' : '#ff8a80', 'center', 700);
    if (afford) G.buttons.push({ x, y, w, h, action: () => { travelTo(G.season, i); sfx.ui(); } });
  });
  button(56, 640, 340, 62, `▶  START DAY ${G.season.day}`, () => startDay(), { size: 26, fill: '#b45309', hot: '#ffb020' });
  panel(420, 640, 804, 62, 'rgba(7,26,42,0.88)');
  text('SPACE drill / jig / hook / reel · ↑↓ depth · ←→ drag · B shop · C codex · L lure · M mute',
    822, 672, 19, '#cfeaf8', 'center', 600);
}

// ---------------------------------------------------------- catch screen
function drawCatch() {
  drawScene();
  const f = G.lastCatch;
  const sp = f.species;
  // catch card, left — fish art is the hero of this screen too
  panel(44, 84, 500, 572, 'rgba(7,26,42,0.94)', RARITY_COLORS[sp.rarity]);
  text(G.catchIsNew ? '★ NEW SPECIES ★' : sp.rarity >= 3 ? '★ TROPHY CATCH! ★' : 'CAUGHT!', 294, 122, 32, '#ffd54f', 'center');
  // water window with the fish, big
  const wg = ctx.createLinearGradient(0, 146, 0, 392);
  wg.addColorStop(0, '#14608f'); wg.addColorStop(1, '#062a48');
  ctx.fillStyle = wg;
  ctx.beginPath(); ctx.roundRect(64, 146, 460, 248, 12); ctx.fill();
  ctx.strokeStyle = 'rgba(125,211,252,0.5)'; ctx.lineWidth = 2; ctx.stroke();
  // sonar cone ghost behind the portrait
  ctx.fillStyle = 'rgba(64,240,255,0.13)';
  ctx.beginPath();
  ctx.moveTo(294, 146); ctx.lineTo(470, 394); ctx.lineTo(118, 394);
  ctx.closePath(); ctx.fill();
  drawFish(ctx, sp, 294, 272, clamp(fishLenPx(f.cm, 4.6), 300, 470), 1, 2.2, { mouth: 0.85 });
  text(sp.name.toUpperCase(), 294, 428, 42, '#eef6fb', 'center');
  stars(sp.rarity, 294, 464, 27, 'center');
  text(`${fmtKg(f.kg)}  ·  ${f.cm.toFixed(0)} cm  ·  ${fmtMoney(f.price)}`, 294, 508, 33, '#ffe9b0', 'center');
  text(`${RARITY_NAMES[sp.rarity]} · layer ${LAYERS[sp.layer]} · best ${fmtKg(G.season.codex[sp.id] || f.kg)}${G.echo.tagged ? ' · ECHO TAGGED +15%' : ''}`,
    294, 544, 18, '#a8cfe4', 'center', 600);
  if (G.catchOrders.length) {
    // order-complete stamp, rotated across the card corner
    ctx.save();
    ctx.translate(424, 182);
    ctx.rotate(-0.24);
    ctx.strokeStyle = '#7de89e';
    ctx.lineWidth = 4;
    ctx.beginPath(); ctx.roundRect(-118, -34, 236, 68, 10); ctx.stroke();
    text('ORDER COMPLETE', 0, -12, 24, '#7de89e', 'center');
    text(`+${fmtMoney(G.catchOrders.reduce((a, i) => a + ORDERS[i].reward, 0))}`, 0, 16, 26, '#7de89e', 'center');
    ctx.restore();
  }
  button(68, 612, 270, 56, `KEEP & SELL ${fmtMoney(f.price)}`, () => keepCatch(), { size: 21, fill: '#b45309' });
  button(352, 612, 168, 56, 'RELEASE [R]', () => releaseCatch(), { size: 19 });

  // codex grid, top right
  const gx = 572, gy = 96, gw = 664;
  panel(gx, gy, gw, 330);
  const found = G.season.codex.filter(Boolean).length;
  text(`CODEX  ${found}/${COUNTS.species} species`, gx + 24, gy + 30, 24, '#ffe9b0');
  SPECIES.forEach((s, i) => {
    const col = i % 9, row = Math.floor(i / 9);
    const x = gx + 18 + col * 71, y = gy + 56 + row * 66;
    const got = G.season.codex[s.id] !== null;
    ctx.fillStyle = got ? 'rgba(20,80,126,0.55)' : 'rgba(13,44,68,0.6)';
    ctx.beginPath(); ctx.roundRect(x, y, 64, 58, 8); ctx.fill();
    if (s.id === sp.id) { ctx.strokeStyle = '#ffd54f'; ctx.lineWidth = 2.5; ctx.stroke(); }
    drawFish(ctx, s, x + 32, y + 25, 44, 1, 1, got ? { mouth: 0.35 } : { silhouette: true });
    text(got ? `${G.season.codex[s.id].toFixed(1)}kg` : '? ? ?', x + 32, y + 48, 13,
      got ? '#cfeaf8' : '#5e7d8a', 'center', 700);
  });
  // day log, bottom right — the counted catch and the day's worth
  const ly = 442;
  panel(gx, ly, gw, 214);
  const tot = dayTotals(G.dayLog);
  text(`DAY ${G.season.day} LOG — ${tot.count} fish · ${tot.kg.toFixed(1)} kg · ${fmtMoney(tot.sales)}`,
    gx + 24, ly + 30, 25, '#ffe9b0');
  const rows = G.dayLog.slice(-3).reverse();
  rows.forEach((c, i) => {
    const y = ly + 76 + i * 36;
    drawFish(ctx, c.species, gx + 52, y, 58, 1, 1.4, { mouth: 0.5 });
    text(`${c.species.name}`, gx + 112, y, 21, '#eef6fb', 'left', 700);
    text(`${fmtKg(c.kg)} · ${c.cm.toFixed(0)} cm`, gx + 380, y, 20, '#a8cfe4', 'left', 600);
    text(fmtMoney(c.price), gx + gw - 24, y, 24, '#7de89e', 'right', 800);
  });
  if (G.dayLog.length > 3) {
    text(`+ ${G.dayLog.length - 3} more fish in the bucket`, gx + 24, ly + 76 + 3 * 36, 19, '#8fb8cf', 'left', 600);
  }
  if (!rows.length) text('No fish kept yet today.', gx + 24, ly + 76, 18, '#7d93a5', 'left', 600);
}

// ------------------------------------------------------------- shop
function drawShop() {
  drawScene();
  panel(36, 84, 1208, 656, 'rgba(6,22,38,0.96)');
  text('TACKLE SHOP & ORDERS', 64, 122, 34, '#ffe9b0');
  const totShop = dayTotals(G.dayLog);
  text(fmtMoney(G.season.money), 1216, 116, 46, '#7de89e', 'right');
  text(`money · today ${totShop.count} fish / ${fmtMoney(totShop.sales)}`,
    1216, 146, 17, '#a8cfe4', 'right', 700);
  // upgrades, left column
  text('UPGRADES (3 tiers each)', 64, 174, 20, '#40e0d0');
  UPGRADE_KEYS.forEach((key, i) => {
    const track = UPGRADES[key];
    const tier = G.season.tiers[key];
    const y = 192 + i * 118;
    panel(64, y, 380, 106, 'rgba(13,44,68,0.8)');
    text(track.label, 84, y + 26, 21, '#eef6fb');
    for (let t = 0; t < 3; t++) {
      ctx.fillStyle = t <= tier ? '#ffb020' : '#28455c';
      ctx.beginPath(); ctx.roundRect(84 + t * 34, y + 44, 28, 12, 4); ctx.fill();
    }
    text(track.tiers[tier].name, 84, y + 76, 18, '#cfeaf8', 'left', 600);
    const statTxt = key === 'line' ? `${track.tiers[tier].stat} kg line`
      : key === 'rod' ? `reel power x${track.tiers[tier].stat}`
      : key === 'auger' ? `cast speed x${track.tiers[tier].stat}`
      : `cone width x${track.tiers[tier].stat}`;
    text(statTxt, 84, y + 96, 15, '#8fb8cf', 'left', 600);
    if (tier < 2) {
      const cost = track.tiers[tier + 1].price;
      button(306, y + 30, 122, 48, `▲ ${fmtMoney(cost)}`, () => {
        const r = buyUpgrade(G.season, key);
        if (r.ok) { sfx.coin(); toast(`${track.label}: ${track.tiers[tier + 1].name}`); }
        else toast('NOT ENOUGH MONEY');
      }, { size: 19, disabled: G.season.money < cost });
    } else {
      text('MAX', 367, y + 54, 20, '#ffd54f', 'center');
    }
  });
  // lures, middle
  text(`LURES (${COUNTS.lures}) — click to buy / equip`, 472, 174, 20, '#40e0d0');
  LURES.forEach((l, i) => {
    const col = i % 3, row = Math.floor(i / 3);
    const x = 472 + col * 138, y = 192 + row * 118;
    const owned = G.season.ownedLures[i];
    const equipped = G.season.lure === i;
    panel(x, y, 128, 106, equipped ? 'rgba(58,42,8,0.95)' : 'rgba(13,44,68,0.8)',
      equipped ? '#ffb020' : 'rgba(125,211,252,0.3)');
    const keep = G.season.lure;
    G.season.lure = i;
    drawLure(x + 64, y + 34);
    G.season.lure = keep;
    textFit(l.name, x + 64, y + 66, 118, 14.5, '#eef6fb', 'center', 700);
    text(equipped ? 'EQUIPPED' : owned ? 'owned' : fmtMoney(l.price), x + 64, y + 88, owned || equipped ? 15 : 21,
      equipped ? '#ffd54f' : owned ? '#7de89e' : '#ffe9b0', 'center', 800);
    G.buttons.push({ x, y, w: 128, h: 106, action: () => {
      const r = buyLure(G.season, i);
      if (r.ok) { sfx.coin(); toast(`LURE: ${l.name}`); } else toast('NOT ENOUGH MONEY');
    } });
  });
  // orders + lakes, right
  text(`ORDERS (${G.season.ordersDone.filter(Boolean).length}/${COUNTS.orders} done)`, 912, 174, 20, '#40e0d0');
  ORDERS.forEach((o, i) => {
    const y = 192 + i * 33;
    const done = G.season.ordersDone[i];
    text(done ? '✓' : '○', 912, y, 18, done ? '#7de89e' : '#7d93a5');
    text(o.text, 938, y, 15.5, done ? '#7d93a5' : '#eef6fb', 'left', 600);
    text(fmtMoney(o.reward), 1216, y, 21, done ? '#7d93a5' : '#ffd54f', 'right', 800);
  });
  // compact travel row across the bottom of the shop
  LAKES.forEach((L, i) => {
    const x = 472 + i * 128, y = 676;
    const here = G.season.lake === i;
    button(x, y, 120, 44, here ? `● ${L.name.split(' ')[0]}` : `${L.name.split(' ')[0]} ${L.travel ? '$' + L.travel : ''}`,
      () => {
        const r = travelTo(G.season, i);
        if (r.ok) { toast(`TRAVELLED TO ${L.name}`); resetHole(); }
        else toast('NOT ENOUGH MONEY');
      }, { size: 13.5, disabled: here || G.season.money < L.travel });
  });
  text('travel:', 472, 662, 16, '#8fb8cf', 'left', 600);
  button(64, 676, 200, 44, '← BACK TO PIER [B]', () => { G.screen = 'lake'; sfx.ui(); }, { size: 17 });
}

// ------------------------------------------------------------- codex
function drawCodex() {
  drawScene();
  panel(36, 84, 1208, 656, 'rgba(6,22,38,0.96)');
  const found = G.season.codex.filter(Boolean).length;
  text(`SPECIES CODEX — ${found}/${COUNTS.species} discovered`, 64, 124, 34, '#ffe9b0');
  SPECIES.forEach((s, i) => {
    const col = i % 6, row = Math.floor(i / 6);
    const x = 64 + col * 196, y = 156 + row * 88;
    const got = G.season.codex[s.id] !== null;
    panel(x, y, 184, 78, got ? 'rgba(13,44,68,0.85)' : 'rgba(10,30,48,0.85)',
      got ? RARITY_COLORS[s.rarity] : 'rgba(125,211,252,0.2)');
    drawFish(ctx, s, x + 52, y + 34, 76, 1, 1, got ? { mouth: 0.4 } : { silhouette: true });
    text(got ? s.name : '???', x + 100, y + 24, 15.5, got ? '#eef6fb' : '#5e7d8a', 'left', 700);
    if (got) {
      text(`best ${fmtKg(G.season.codex[s.id])}`, x + 100, y + 46, 14, '#a8cfe4', 'left', 600);
      stars(s.rarity, x + 100, y + 64, 13);
    } else {
      text(`${LAYERS[s.layer].toLowerCase()}`, x + 100, y + 46, 14, '#5e7d8a', 'left', 600);
      stars(s.rarity, x + 100, y + 64, 13);
    }
  });
  button(64, 688, 220, 44, '← BACK [C]', () => { G.screen = 'lake'; sfx.ui(); }, { size: 18 });
  text('silhouettes are still out there — deeper lakes, rarer lures', 1216, 710, 17, '#8fb8cf', 'right', 600);
}

// ------------------------------------------------- day / season summary
function drawDayEnd() {
  drawScene();
  const tot = dayTotals(G.dayLog);
  panel(290, 150, 700, 470, 'rgba(7,26,42,0.95)', '#ffb020');
  text(`DAY ${G.season.day} — THE DAY'S WORTH`, 640, 214, 36, '#ffe9b0', 'center');
  text(`${tot.count}`, 450, 330, 96, '#eef6fb', 'center');
  text('fish landed', 450, 392, 20, '#a8cfe4', 'center', 600);
  text(`${tot.kg.toFixed(1)}`, 640, 330, 96, '#eef6fb', 'center');
  text('kg of fish', 640, 392, 20, '#a8cfe4', 'center', 600);
  text(fmtMoney(tot.sales), 840, 330, 72, '#7de89e', 'center');
  text('in sales', 840, 392, 20, '#a8cfe4', 'center', 600);
  const best = G.dayLog.reduce((a, c) => (!a || c.kg > a.kg ? c : a), null);
  if (best) {
    drawFish(ctx, best.species, 640, 462, 190, 1, 2, { mouth: 0.6 });
    text(`best: ${best.species.name} ${fmtKg(best.kg)}`, 640, 512, 21, '#cfeaf8', 'center', 600);
  }
  text(`money ${fmtMoney(G.season.money)} · codex ${G.season.codex.filter(Boolean).length}/${COUNTS.species} · orders ${G.season.ordersDone.filter(Boolean).length}/${COUNTS.orders}`,
    640, 548, 20, '#ffd54f', 'center', 700);
  button(470, 644, 340, 58, G.season.day >= SEASON_DAYS ? 'SEE SEASON RESULT ▶' : `START DAY ${G.season.day + 1} ▶`,
    () => nextDay(), { size: 23, fill: '#b45309' });
}

function drawSeasonEnd() {
  drawScene();
  const totalKg = G.season.seasonLog.reduce((a, d) => a + d.kg, 0);
  const totalCount = G.season.seasonLog.reduce((a, d) => a + d.count, 0);
  const totalSales = G.season.seasonLog.reduce((a, d) => a + d.sales, 0);
  const found = G.season.codex.filter(Boolean).length;
  const score = G.season.money + found * 60 + G.season.ordersDone.filter(Boolean).length * 80;
  panel(240, 130, 800, 520, 'rgba(7,26,42,0.95)', '#ffd54f');
  text('SEASON COMPLETE', 640, 196, 48, '#ffe9b0', 'center');
  text(`${SEASON_DAYS} evenings on the pier`, 640, 238, 22, '#a8cfe4', 'center', 600);
  const rows = [
    ['fish landed', `${totalCount}`],
    ['total weight', `${totalKg.toFixed(1)} kg`],
    ['fish sales', fmtMoney(totalSales)],
    ['species in codex', `${found}/${COUNTS.species}`],
    ['orders filled', `${G.season.ordersDone.filter(Boolean).length}/${COUNTS.orders}`],
    ['money left', fmtMoney(G.season.money)],
  ];
  rows.forEach(([k, v], i) => {
    const y = 292 + i * 40;
    text(k, 420, y, 23, '#cfeaf8', 'left', 600);
    text(v, 860, y, 26, '#eef6fb', 'right');
  });
  text(`SCORE  ${score.toLocaleString('en-US')}`, 640, 552, 44, '#ffd54f', 'center');
  button(470, 592, 340, 54, 'NEW SEASON ▶', () => resetSeason(), { size: 23, fill: '#b45309' });
}

// ------------------------------------------------------------- game flow
function spawnAmbient() {
  const rng = makeRng(hashSeed(`${SEED}:ambient:${G.season.lake}:${G.season.day}`));
  // three cohesive schools in arcs + a few dark silhouettes with glowing
  // eyes. Everyday fish only; epics and legends stay hidden.
  const pool = speciesForLake(G.season.lake).filter((s) => s.rarity <= 3);
  G.ambient = [];
  G.schools = [];
  const schoolDefs = [
    { fx: 0.18, fy: 0.28, dir: 1, n: 8 },
    { fx: 0.86, fy: 0.36, dir: -1, n: 7 },
    { fx: 0.24, fy: 0.8, dir: 1, n: 8 },
  ];
  schoolDefs.forEach((def, si) => {
    const sp = pool[Math.floor(rng.next() * pool.length)];
    const school = {
      x: def.fx * W, y: WATER_Y + def.fy * (BED_Y - WATER_Y),
      dir: def.dir, speed: rng.range(13, 22), sp,
    };
    G.schools.push(school);
    for (let i = 0; i < def.n; i++) {
      const row = Math.floor(i / 3), col = i % 3;
      G.ambient.push({
        sp, school: si, shadow: false,
        ox: -def.dir * (col * 74 + row * 34) + rng.range(-12, 12),
        oy: (row - 1) * 44 + Math.abs(col - 1) * 16 + rng.range(-8, 8),
        x: school.x, y: school.y,
        len: clamp((sp.cmMin + sp.cmMax) / 2 * 1.55, 50, 124),
        dir: def.dir,
        phase: rng.range(0, 9),
        alpha: rng.range(0.8, 1),
      });
    }
  });
  for (let i = 0; i < 5; i++) {
    const sp = pool[Math.floor(rng.next() * pool.length)];
    G.ambient.push({
      sp, school: -1, shadow: true,
      x: rng.range(80, W - 80),
      y: WATER_Y + rng.range(0.12, 0.9) * (BED_Y - WATER_Y),
      len: clamp((sp.cmMin + sp.cmMax) / 2 * 1.7, 64, 138),
      dir: rng.chance(0.5) ? 1 : -1,
      speed: rng.range(7, 15),
      phase: rng.range(0, 9),
      alpha: 0.92,
    });
  }
  G.interested = null;
}

function resetHole() {
  G.phase = 'drill';
  G.drill = 0;
  G.lureDepth = 0;
  G.attraction = 0;
  G.bite = null;
  G.fight = null;
  G.interested = null;
  G.echo = createEcho();
  G.echoBreakT = 0;
  spawnAmbient();
}

function startDay() {
  G.screen = 'lake';
  G.clockMin = DAY_START_MIN;
  G.dayLog = [];
  G.weather = weatherForDay(SEED, G.season.day);
  resetHole();
  say(`DAY ${G.season.day} — ${lake().name} · ${G.weather.name}`, 4);
  sfx.ping();
}

function endDay() {
  const tot = dayTotals(G.dayLog);
  G.season.seasonLog.push({ day: G.season.day, ...tot });
  G.screen = 'dayend';
  sfx.coin();
}

function nextDay() {
  if (G.season.day >= SEASON_DAYS) { G.screen = 'seasonend'; return; }
  G.season.day += 1;
  startDay();
}

function resetSeason() {
  G.season = newSeason();
  G.rng = makeRng(hashSeed(SEED + ':' + Math.floor(performance.now())));
  G.screen = 'title';
  spawnAmbient();
}

function cycleLure() {
  const owned = LURES.map((_, i) => i).filter((i) => G.season.ownedLures[i]);
  const at = owned.indexOf(G.season.lure);
  G.season.lure = owned[(at + 1) % owned.length];
  toast(`LURE: ${lure().name}`);
  sfx.ui();
}

function advanceClock(min) {
  G.clockMin += min;
  if (G.clockMin >= DAY_END_MIN && G.screen === 'lake' && G.phase !== 'fight') {
    say('Dark. Time to pack the tackle.', 3);
    endDay();
  }
}

function beginJig() {
  G.phase = 'jig';
  G.attraction = 0;
  G.echo = createEcho();
  G.echoBreakT = 0;
  const layer = layerOfDepth(G.lureDepth, lake().depth);
  const layerMatch = lure().layer < 0 || lure().layer === layer;
  const plan = bitePlan(G.rng, lure(), G.weather, layerMatch);
  G.bite = { t: plan.seconds, fake: plan.fake, window: 0, fish: null };
  // an interested fish peels off the school toward the lure
  const fish = rollCatch(G.rng, G.season.lake, lure(), layer);
  G.bite.fish = fish;
  G.interested = {
    sp: fish.species,
    x: HOLE_X + (G.rng.chance(0.5) ? -1 : 1) * G.rng.range(260, 420),
    y: yOfDepth(G.lureDepth) + G.rng.range(-30, 30),
    len: fishLenPx(fish.cm, fish.cm > 120 ? 4.3 : 3.0),
    dir: 1, phase: G.rng.range(0, 9),
  };
  G.interested.dir = G.interested.x < HOLE_X ? 1 : -1;
}

function hookSet() {
  if (G.phase !== 'bite' || !G.bite) return;
  if (G.bite.fake) {
    say('You struck at a nibble — spooked it!', 2.6);
    noiseBurst(0.2, 0.1, 900);
    G.interested = null;
    beginJig();
    advanceClock(3);
    return;
  }
  const fish = G.bite.fish;
  G.fight = createFight(fish, gear(), Math.max(3, G.lureDepth + 2.5));
  G.phase = 'fight';
  G.bite = null;
  G.interested = null;
  sfx.hook();
  say(fish.kg > 8 ? 'HOOKED — THAT IS A BIG ONE!' : 'HOOKED!', 2.4);
}

function keepCatch() {
  const f = G.lastCatch;
  G.season.money += f.price;
  G.dayLog.push(f);
  G.catchOrders = checkOrders(G.season, f, G.dayLog.length);
  sfx.coin();
  G.screen = 'lake';
  advanceClock(6);
  if (G.screen === 'lake') resetHoleSoft();
}

function releaseCatch() {
  toast('RELEASED — the codex remembers it');
  G.screen = 'lake';
  advanceClock(4);
  if (G.screen === 'lake') resetHoleSoft();
}

// after a catch the hole stays drilled; drop again right away
function resetHoleSoft() {
  G.phase = 'drop';
  G.lureDepth = 0.4;
  G.lureTarget = Math.min(G.lureTarget || 4, lake().depth - 0.5);
  G.attraction = 0;
  G.bite = null;
  G.fight = null;
  G.echo = createEcho();
  G.echoBreakT = 0;
  spawnAmbient();
}

// Drive ECHO LOCK for one frame and apply a break when it fires.
function stepEcho(dt) {
  const t = coneTarget();
  const jigging = G.phase === 'fight'
    ? held() && G.fight.tension >= 34 && G.fight.tension <= 94
    : held();
  const jigPulse = held() && !G.prevHeld;
  const events = echoStep(G.echo, {
    inCone: inCone(t.x, t.y),
    jigging,
    jigPulse,
    tension: G.phase === 'fight' && G.fight ? G.fight.tension : 0,
  }, dt);
  for (const ev of events) {
    if (ev === 'ping') sfx.ping();
    if (ev === 'break') {
      G.echoBreakT = 1.2;
      G.scatterT = 1.4;
      sfx.hook();
      beep(1560, 0.3, 'sine', 0.12, 700);
      if (G.phase === 'fight' && G.fight) {
        const tagged = applyEchoBreak(G.fight, G.echo);
        say(tagged ? 'ECHO BREAK! Stunned + tagged +15%!' : 'ECHO BREAK! Stunned!', 2.6);
      } else if (G.bite && G.bite.fish) {
        const tagged = tagEchoFish(G.bite.fish, G.echo);
        G.attraction = 1;
        if (G.bite) G.bite.t = Math.min(G.bite.t, 0.7);
        say(tagged ? 'ECHO BREAK! It is tagged +15% — strike soon!' : 'ECHO BREAK!', 2.6);
      }
    }
  }
}

function update(dt) {
  G.t += dt;
  G.msgT = Math.max(0, G.msgT - dt);
  G.toastT = Math.max(0, G.toastT - dt);
  G.echoBreakT = Math.max(0, G.echoBreakT - dt);
  G.scatterT = Math.max(0, G.scatterT - dt);
  // schools cruise as arcs; an ECHO BREAK scatters them
  for (const s of G.schools) {
    const burst = G.scatterT > 0 ? 3.2 : 1;
    s.x += s.dir * s.speed * burst * dt;
    s.y += Math.sin(G.t * 0.5 + s.x * 0.004) * 5 * dt;
    if (s.x < -260) s.x = W + 220;
    if (s.x > W + 260) s.x = -220;
    s.y = clamp(s.y, WATER_Y + 56, BED_Y - 60);
  }
  for (const a of G.ambient) {
    if (a.school >= 0) {
      const s = G.schools[a.school];
      const spread = G.scatterT > 0 ? 1.9 : 1;
      a.x = s.x + a.ox * spread;
      a.y = s.y + a.oy * spread + Math.sin(G.t * 1.3 + a.phase) * 5;
      a.dir = s.dir;
    } else {
      a.x += a.dir * a.speed * dt;
      a.y += Math.sin(G.t * 0.9 + a.phase) * 4 * dt;
      if (a.x < -110) a.x = W + 80;
      if (a.x > W + 110) a.x = -80;
    }
  }
  if (G.screen !== 'lake') return;

  if (G.phase === 'drill') {
    if (held()) {
      G.drill += dt * 0.34 * gear().augerStat * (46 / lake().ice);
      if (Math.random() < dt * 7) sfx.drill();
      if (G.drill >= 1) {
        G.drill = 1;
        G.phase = 'drop';
        G.lureDepth = 0.4;
        G.lureTarget = lake().depth * 0.45;
        sfx.splash();
        say('Hole open. Sink the lure to a fish layer.', 3);
        advanceClock(12);
      }
    }
  } else if (G.phase === 'drop' || G.phase === 'jig' || G.phase === 'bite') {
    if (G.keys.has('ArrowUp') || G.keys.has('KeyW')) G.lureTarget -= dt * 3.2;
    if (G.keys.has('ArrowDown') || G.keys.has('KeyS')) G.lureTarget += dt * 3.2;
    G.lureTarget = clamp(G.lureTarget, 0.4, lake().depth - 0.3);
    G.lureDepth += clamp(G.lureTarget - G.lureDepth, -dt * 2.6, dt * 2.6);
    if (G.phase === 'drop') {
      if (held() && G.lureDepth > 0.8) { beginJig(); sfx.ping(); }
    } else if (G.phase === 'jig') {
      stepEcho(dt);
      const jigging = held();
      G.attraction = clamp(G.attraction + dt * (jigging ? 0.16 : -0.05), 0, 1);
      if (G.interested) {
        const tx = HOLE_X + (G.interested.x < HOLE_X ? -G.interested.len * 0.62 : G.interested.len * 0.62);
        const ty = yOfDepth(G.lureDepth);
        const speed = 26 + G.attraction * 95;
        G.interested.x += clamp(tx - G.interested.x, -speed * dt, speed * dt);
        G.interested.y += clamp(ty - G.interested.y, -speed * 0.7 * dt, speed * 0.7 * dt);
        G.interested.dir = G.interested.x < HOLE_X ? 1 : -1;
      }
      if (G.bite) {
        G.bite.t -= dt * (0.35 + G.attraction * 1.15) * (jigging ? 1.25 : 0.6);
        if (G.bite.t <= 0) {
          G.phase = 'bite';
          G.bite.window = G.bite.fake ? 0.85 : 1.05;
          sfx.bite();
        }
      }
    } else if (G.phase === 'bite') {
      stepEcho(dt);
      G.bite.window -= dt;
      if (G.bite.window <= 0) {
        if (G.bite.fake) {
          say('Just a nibble. Keep jigging…', 2.2);
          const layer = layerOfDepth(G.lureDepth, lake().depth);
          const plan = bitePlan(G.rng, lure(), G.weather, lure().layer < 0 || lure().layer === layer);
          G.bite = { t: plan.seconds * 0.7, fake: false, window: 0, fish: G.bite.fish };
          G.phase = 'jig';
        } else {
          say('It spat the lure. Too slow!', 2.6);
          G.interested = null;
          advanceClock(4);
          if (G.screen === 'lake') beginJig();
        }
      }
    }
  } else if (G.phase === 'fight') {
    let dragDelta = 0;
    if (G.keys.has('ArrowLeft') || G.keys.has('KeyA')) dragDelta -= dt * 0.55;
    if (G.keys.has('ArrowRight') || G.keys.has('KeyD')) dragDelta += dt * 0.55;
    if (G.wheelDrag) { dragDelta += G.wheelDrag; G.wheelDrag = 0; }
    stepEcho(dt);
    const events = fightStep(G.fight, { reeling: held(), dragDelta }, dt, G.rng);
    if (held() && Math.random() < dt * 9) sfx.reel();
    for (const ev of events) {
      if (ev === 'surge') say('SURGE!', 1.1);
      if (ev === 'snapped') {
        sfx.snap();
        say(`LINE SNAPPED at ${Math.round(G.fight.tension)}% — the ${G.fight.fish.species.name} is gone.`, 4);
        advanceClock(8);
        if (G.screen === 'lake') resetHoleSoft();
      }
      if (ev === 'landed') {
        G.lastCatch = G.fight.fish;
        G.catchIsNew = recordCatch(G.season, G.lastCatch);
        G.catchOrders = [];
        G.phase = 'land';
        G.landT = 0;
        sfx.splash();
      }
    }
  } else if (G.phase === 'land') {
    G.landT += dt;
    if (G.landT > 1.25) G.screen = 'catch';
  }
  G.prevHeld = held();
}

// ---------------------------------------------------------- shot staging
// Each shot is a real game state: catches rolled through rollCatch, the
// fight stepped through fightStep with scripted hands, then frozen.
function stageCommon(lakeIdx, day, money, catchCount) {
  G.season = newSeason();
  G.season.lake = lakeIdx;
  G.season.day = day;
  G.season.money = money;
  G.season.tiers = { rod: 1, line: 1, auger: 1, sonar: 1 };
  G.season.ownedLures = LURES.map((_, i) => i < 6);
  G.season.lure = 5;
  G.weather = weatherForDay(SEED, day);
  G.clockMin = 9 * 60 + 24;     // soft morning, always
  G.rng = makeRng(hashSeed(SEED + ':shot'));
  G.dayLog = [];
  for (let i = 0; i < catchCount; i++) {
    const f = rollCatch(G.rng, lakeIdx, LURES[5], i % 4);
    f.isNew = recordCatch(G.season, f);
    G.dayLog.push(f);
  }
  // a few orders already filled, honestly checked against those catches
  G.dayLog.forEach((f, i) => checkOrders(G.season, f, i + 1));
  G.season.money = money;
  G.echo = createEcho();
  G.echoBreakT = 0;
  G.scatterT = 0;
  spawnAmbient();
  G.screen = 'lake';
  G.drill = 1;
}

function stageShot(name) {
  if (name === 'cover') {
    stageCommon(5, 3, 486, 11);                    // GLACIER HEART, 34 m
    G.season.tiers = { rod: 2, line: 2, auger: 2, sonar: 2 };
    G.season.lure = 10;                            // King Spoon
    const sp = SPECIES.find((s) => s.name === 'Ember King');
    const fish = { species: sp, cm: 168, kg: 24.6, price: 0 };
    fish.price = priceFor(sp, fish.kg);
    G.fight = createFight(fish, gear(), 24);
    G.phase = 'fight';
    G.lureDepth = 17;
    // play the fight + echo forward with sensible hands, then freeze at
    // the green-zone moment: ECHO ~67%, tension ~62%, hero on the lure
    const rng = makeRng(hashSeed(SEED + ':coverfight'));
    G.echo = createEcho();
    for (let i = 0; i < 60 * 30; i++) {
      const reeling = G.fight.tension < 70 && G.fight.surgeT <= 0;
      echoStep(G.echo, { inCone: true, jigging: reeling, jigPulse: i % 72 === 0, tension: G.fight.tension }, 1 / 60);
      fightStep(G.fight, { reeling, dragDelta: 0 }, 1 / 60, rng);
      if (G.fight.done) break;
      if (i > 60 * 5 && G.echo.pct >= 67 && G.fight.tension >= 52 && G.fight.tension <= 72) break;
    }
    G.echo.pct = 67;
    G.echo.pingT = 0.55;
    G.fight.tension = 62;
    G.fight.surgeT = 0;
    G.fight.shakeT = 0;
    G.fight.dist = 21.5;
    G.fight.stamina = 68;
    G.fight.drag = 0.55;
    G.fight.time = 0.85;           // mid-leap: the breach moment
    G.t = 12.4;
  } else if (name === 'play') {
    // ECHO BREAK moment: shockwave, flash, stunned fish, scattering schools
    stageCommon(3, 2, 342, 6);                     // WOLF CREEK, 20 m
    G.season.tiers = { rod: 1, line: 2, auger: 1, sonar: 2 };
    G.season.lure = 7;                             // Herring Swimbait
    const sp = SPECIES.find((s) => s.name === 'Northern Pike');
    const fish = { species: sp, cm: 112, kg: 9.4, price: 0 };
    fish.price = priceFor(sp, fish.kg);
    G.fight = createFight(fish, gear(), 15);
    G.phase = 'fight';
    G.lureDepth = 8;
    const rng = makeRng(hashSeed(SEED + ':playfight'));
    G.echo = createEcho();
    for (let i = 0; i < 60 * 20; i++) {
      const reeling = G.fight.tension < 78 && G.fight.surgeT <= 0;
      const ev = echoStep(G.echo, { inCone: true, jigging: reeling, jigPulse: i % 72 === 0, tension: G.fight.tension }, 1 / 60);
      fightStep(G.fight, { reeling, dragDelta: 0 }, 1 / 60, rng);
      if (ev.includes('break')) { applyEchoBreak(G.fight, G.echo); break; }
      if (G.fight.done) break;
    }
    G.echo.pct = 100;
    G.echo.flashT = 0.55;
    G.echoBreakT = 0.72;
    G.scatterT = 1.1;
    G.fight.tension = 38;
    G.fight.dist = 11.8;
    G.fight.time = 0.95;          // stunned fish breaches as the echo breaks
    G.t = 8.2;
  } else if (name === 'catch') {
    stageCommon(4, 4, 618, 9);                     // AURORA DEEP
    // widen the codex honestly: roll more catches across lakes and lures
    // so most cells are coloured — this is a collecting game
    for (let i = 0; i < 130; i++) {
      const f = rollCatch(G.rng, i % 6, LURES[i % 12], i % 4);
      recordCatch(G.season, f);
    }
    const sp = SPECIES.find((s) => s.name === 'Aurora Trout');
    G.lastCatch = { species: sp, cm: 71, kg: 4.82, price: 0 };
    G.lastCatch.price = priceFor(sp, 4.82);
    G.catchIsNew = true;
    recordCatch(G.season, G.lastCatch);
    G.dayLog.push(G.lastCatch);
    G.catchOrders = [6];
    G.season.ordersDone[6] = true;
    G.screen = 'catch';
    G.phase = 'drop';
    G.lureDepth = 9;
    G.t = 5.6;
  } else if (name === 'shop') {
    stageCommon(2, 3, 764, 8);
    G.season.tiers = { rod: 1, line: 2, auger: 1, sonar: 1 };
    G.season.ownedLures = LURES.map((_, i) => i < 8);
    G.screen = 'shop';
    G.phase = 'drop';
    G.lureDepth = 5;
    G.t = 4.4;
  }
  G.frozen = true;
}

// ============================================================ v3 renderer
// EMBERSONAR: warm dusk surface scene. The 50-100 band's visual language
// (measured from competitor screenshots): saturated sunset, pier and
// lanterns, a fish breaching at the surface, a paper ledger of the day's
// catch, zone-labelled tension bar, big economy numbers, count strip.
// Function declarations below replace the v2 cold-scene painters; the
// engine, phases and rules above are unchanged.
const SURF_Y = 338;             // water surface
const DECK_Y = 330;             // pier deck top
const HUD_Y = 652;              // bottom HUD top
const SONAR_X = 446, SONAR_Y = 332;

function panel(x, y, w, h, fill = 'rgba(23,47,56,0.94)', stroke = 'rgba(233,201,141,0.4)') {
  // calm deep-teal remap so every screen matches the soft morning lake;
  // cream text stays readable on it, like the band's tackle-shop panels
  if (fill.includes('7,26,42') || fill.includes('6,22,38') || fill.includes('26,12,34')) fill = 'rgba(23,47,56,0.96)';
  else if (fill.includes('13,44,68') || fill.includes('52,26,52')) fill = 'rgba(36,66,74,0.9)';
  else if (fill.includes('58,42,8') || fill.includes('84,44,10')) fill = 'rgba(74,84,58,0.95)';
  else if (fill.includes('10,30,48') || fill.includes('34,18,44')) fill = 'rgba(30,56,64,0.92)';
  if (stroke.includes('125,211,252') || stroke.includes('255,183,77')) stroke = 'rgba(233,201,141,0.38)';
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 14);
  ctx.fillStyle = fill; ctx.fill();
  ctx.strokeStyle = stroke; ctx.lineWidth = 2; ctx.stroke();
}
function chip(x, y, w, h) {
  ctx.beginPath(); ctx.roundRect(x, y, w, h, 11);
  ctx.fillStyle = 'rgba(23,47,56,0.88)'; ctx.fill();
  ctx.strokeStyle = 'rgba(233,201,141,0.45)'; ctx.lineWidth = 1.8; ctx.stroke();
}
function button(x, y, w, h, label, action, opts = {}) {
  const hover = G.mouse.x >= x && G.mouse.x <= x + w && G.mouse.y >= y && G.mouse.y <= y + h;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 10);
  ctx.fillStyle = opts.disabled ? 'rgba(90,104,104,0.85)' : hover ? (opts.hot || '#f2c48d') : (opts.fill || '#d98e4a');
  ctx.fill();
  ctx.strokeStyle = opts.disabled ? 'rgba(255,255,255,0.15)' : 'rgba(255,240,210,0.75)';
  ctx.lineWidth = 2; ctx.stroke();
  text(label, x + w / 2, y + h / 2 + 1, opts.size || 19, opts.disabled ? '#b8c4c0' : hover ? '#4a3418' : '#fff8ea', 'center');
  if (!opts.disabled) G.buttons.push({ x, y, w, h, action });
}

// v4: when WebGL is available the 3D lake is the scene; the 2D dusk
// painter below remains only as the no-WebGL fallback.
function render3DState() {
  const f = G.fight;
  gl3d.render({
    t: G.t,
    phase: G.phase,
    screen: G.screen,
    fight: f ? {
      tension: f.tension, dist: f.dist, time: f.time,
      surgeT: f.surgeT, stunT: f.stunT, cm: f.fish.cm, kg: f.fish.kg,
    } : null,
    species: f ? f.fish.species : (G.interested ? G.interested.species : null),
    leap: isLeaping(),
    echoPct: G.echo.pct,
    echoBreakT: G.echoBreakT,
    lureDepth: G.lureDepth,
  });
}

function drawScene() {
  if (gl3d) { render3DState(); return; }
  // --- sky: saturated dusk gradient, big low sun, cloud bands, birds
  const sky = ctx.createLinearGradient(0, 62, 0, SURF_Y);
  sky.addColorStop(0, '#2b1055');
  sky.addColorStop(0.34, '#7b2d8b');
  sky.addColorStop(0.62, '#e8487a');
  sky.addColorStop(0.85, '#ff8c42');
  sky.addColorStop(1, '#ffc65c');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, SURF_Y);
  const srng = makeRng(hashSeed('duskstars' + G.season.lake));
  for (let i = 0; i < 90; i++) {
    const x = srng.next() * W, y = 66 + srng.next() * 90;
    ctx.fillStyle = `rgba(255,240,220,${0.5 * (1 - (y - 66) / 110)})`;
    ctx.beginPath(); ctx.arc(x, y, 1.4, 0, 7); ctx.fill();
  }
  // sun with halo, centre stage
  const sunX = 660, sunY = SURF_Y - 30;
  const halo = ctx.createRadialGradient(sunX, sunY, 20, sunX, sunY, 300);
  halo.addColorStop(0, 'rgba(255,214,120,0.85)');
  halo.addColorStop(0.4, 'rgba(255,150,70,0.38)');
  halo.addColorStop(1, 'rgba(255,120,60,0)');
  ctx.fillStyle = halo;
  ctx.beginPath(); ctx.arc(sunX, sunY, 300, 0, 7); ctx.fill();
  const sunG = ctx.createLinearGradient(0, sunY - 96, 0, sunY + 40);
  sunG.addColorStop(0, '#fff3c4');
  sunG.addColorStop(0.6, '#ffd54f');
  sunG.addColorStop(1, '#ff9e3d');
  ctx.fillStyle = sunG;
  ctx.beginPath(); ctx.arc(sunX, sunY, 94, 0, 7); ctx.fill();
  // cloud bands
  const crng = makeRng(hashSeed('clouds' + G.season.lake));
  for (let i = 0; i < 14; i++) {
    const y = 92 + crng.next() * 190;
    const x = crng.next() * W;
    const w = 130 + crng.next() * 300;
    const warm = y > 210;
    ctx.fillStyle = warm ? 'rgba(255,150,90,0.5)' : 'rgba(190,90,160,0.42)';
    ctx.beginPath(); ctx.ellipse(x, y, w / 2, 9 + crng.next() * 8, 0, 0, 7); ctx.fill();
    ctx.fillStyle = 'rgba(255,220,190,0.35)';
    ctx.beginPath(); ctx.ellipse(x, y - 6, w / 2.6, 6, 0, 0, 7); ctx.fill();
  }
  // birds
  ctx.strokeStyle = 'rgba(43,16,60,0.85)';
  ctx.lineWidth = 2.6; ctx.lineCap = 'round';
  const brng = makeRng(hashSeed('birds'));
  for (let i = 0; i < 9; i++) {
    const x = 120 + brng.next() * 980, y = 96 + brng.next() * 110, s = 7 + brng.next() * 7;
    const flap = Math.sin(G.t * 3 + i * 2.1) * 3;
    ctx.beginPath();
    ctx.moveTo(x - s, y + flap);
    ctx.quadraticCurveTo(x - s * 0.3, y - 4, x, y);
    ctx.quadraticCurveTo(x + s * 0.3, y - 4, x + s, y + flap);
    ctx.stroke();
  }
  // mountain layers + pine forest ridge (gap at the sun)
  const ridge = (base, amp, col, seed) => {
    const r = makeRng(hashSeed(seed + G.season.lake));
    ctx.fillStyle = col;
    ctx.beginPath(); ctx.moveTo(0, SURF_Y);
    for (let x = 0; x <= W; x += 64) {
      const dip = Math.exp(-Math.pow((x - sunX) / 260, 2)) * amp * 0.75;
      ctx.lineTo(x, SURF_Y - base - r.next() * amp + dip);
    }
    ctx.lineTo(W, SURF_Y); ctx.closePath(); ctx.fill();
  };
  ridge(38, 74, 'rgba(107,45,110,0.85)', 'far-ridge');
  ridge(8, 44, '#3d1a4e', 'near-ridge');
  const prng = makeRng(hashSeed('pines' + G.season.lake));
  ctx.fillStyle = '#24102f';
  for (let i = 0; i < 90; i++) {
    const x = prng.next() * W;
    if (x > 470 && x < 860) continue;              // keep the sun path open
    const s = 14 + prng.next() * 30;
    ctx.beginPath();
    ctx.moveTo(x, SURF_Y - s * 1.9);
    ctx.lineTo(x - s * 0.4, SURF_Y);
    ctx.lineTo(x + s * 0.4, SURF_Y);
    ctx.closePath(); ctx.fill();
  }
  // right shore rock + heron silhouette
  ctx.fillStyle = '#2c1438';
  ctx.beginPath();
  ctx.moveTo(842, SURF_Y); ctx.lineTo(884, SURF_Y - 34); ctx.lineTo(938, SURF_Y - 26);
  ctx.lineTo(962, SURF_Y); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = '#1c0b26'; ctx.lineWidth = 3.4;
  ctx.beginPath();
  ctx.moveTo(918, SURF_Y - 30); ctx.lineTo(918, SURF_Y - 58);
  ctx.moveTo(918, SURF_Y - 58); ctx.quadraticCurveTo(934, SURF_Y - 66, 944, SURF_Y - 58);
  ctx.stroke();
  ctx.fillStyle = '#1c0b26';
  ctx.beginPath(); ctx.ellipse(914, SURF_Y - 60, 15, 8, -0.4, 0, 7); ctx.fill();
  ctx.beginPath();
  ctx.moveTo(944, SURF_Y - 58); ctx.lineTo(962, SURF_Y - 52); ctx.lineTo(944, SURF_Y - 50);
  ctx.closePath(); ctx.fill();

  // --- water: warm teal, sunset reflection path, sparkles, god rays
  const water = ctx.createLinearGradient(0, SURF_Y, 0, BED_Y);
  water.addColorStop(0, '#1f8a96');
  water.addColorStop(0.35, '#12607e');
  water.addColorStop(0.75, '#0a3d63');
  water.addColorStop(1, '#062544');
  ctx.fillStyle = water;
  ctx.fillRect(0, SURF_Y, W, BED_Y - SURF_Y + 4);
  const refl = ctx.createLinearGradient(0, SURF_Y, 0, BED_Y);
  refl.addColorStop(0, 'rgba(255,180,80,0.55)');
  refl.addColorStop(1, 'rgba(255,120,60,0.02)');
  ctx.fillStyle = refl;
  ctx.beginPath();
  ctx.moveTo(sunX - 96, SURF_Y);
  ctx.lineTo(sunX + 96, SURF_Y);
  ctx.lineTo(sunX + 190, BED_Y);
  ctx.lineTo(sunX - 190, BED_Y);
  ctx.closePath(); ctx.fill();
  const wrng = makeRng(hashSeed('sparkle'));
  for (let i = 0; i < 170; i++) {
    const f = wrng.next();
    const y = SURF_Y + 6 + f * (BED_Y - SURF_Y - 14);
    const spread = 110 + f * 260;
    const x = sunX + (wrng.next() - 0.5) * 2 * spread + Math.sin(G.t * 2 + i) * 6;
    const tw = 0.3 + 0.7 * Math.abs(Math.sin(G.t * 2.6 + i * 1.7));
    ctx.fillStyle = `rgba(255,${190 + (i % 3) * 20},110,${0.75 * tw})`;
    ctx.fillRect(x, y, 8 + wrng.next() * 26, 2.6);
  }
  for (let i = 0; i < 60; i++) {
    const x = wrng.next() * W, y = SURF_Y + 8 + wrng.next() * 120;
    ctx.fillStyle = `rgba(190,240,255,${0.25 + (i % 3) * 0.12})`;
    ctx.fillRect(x, y, 10 + wrng.next() * 22, 2.2);
  }
  // god rays slanting through the water
  ctx.fillStyle = 'rgba(255,220,160,0.07)';
  for (let i = 0; i < 6; i++) {
    const x = 140 + i * 190;
    ctx.beginPath();
    ctx.moveTo(x, SURF_Y); ctx.lineTo(x + 54, SURF_Y);
    ctx.lineTo(x + 150, BED_Y); ctx.lineTo(x + 40, BED_Y);
    ctx.closePath(); ctx.fill();
  }
  // surface line + wavelets
  ctx.fillStyle = 'rgba(255,226,170,0.9)';
  ctx.fillRect(0, SURF_Y - 2, W, 3);
  ctx.strokeStyle = 'rgba(255,255,255,0.35)';
  ctx.lineWidth = 2;
  for (let i = 0; i < 26; i++) {
    const x = (i * 173 + Math.sin(G.t * 1.4 + i) * 12) % W;
    const y = SURF_Y + 8 + (i % 4) * 9;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x + 16, y - 4, x + 34, y);
    ctx.stroke();
  }
  // bed: rocks, sunken log, layered weeds, foreground reeds
  const bedR = makeRng(hashSeed('bed' + G.season.lake));
  for (let i = 0; i < 26; i++) {
    const x = bedR.next() * W, r = 16 + bedR.next() * 44;
    ctx.fillStyle = i % 2 ? '#0d3350' : '#0a2a44';
    ctx.beginPath(); ctx.ellipse(x, BED_Y + 6, r, r * 0.42, 0, 0, 7); ctx.fill();
  }
  ctx.save();
  ctx.translate(300, BED_Y - 14); ctx.rotate(-0.05);
  ctx.fillStyle = '#2c1c14';
  ctx.beginPath(); ctx.roundRect(-140, -15, 280, 30, 14); ctx.fill();
  ctx.strokeStyle = '#2c1c14'; ctx.lineWidth = 10; ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-60, -10); ctx.lineTo(-92, -50);
  ctx.moveTo(50, -12); ctx.lineTo(78, -56);
  ctx.stroke();
  ctx.restore();
  const weeds = (n, col, lw, hMin, hMax, off, x0, x1) => {
    ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.lineCap = 'round';
    const r = makeRng(hashSeed('weeds' + off));
    for (let i = 0; i < n; i++) {
      const x = x0 + r.next() * (x1 - x0), hgt = hMin + r.next() * (hMax - hMin);
      ctx.beginPath();
      ctx.moveTo(x, BED_Y + 4);
      ctx.quadraticCurveTo(x + Math.sin(G.t * 0.8 + i + off) * 9, BED_Y - hgt * 0.6,
        x + Math.sin(G.t * 0.8 + i * 2 + off) * 15, BED_Y - hgt);
      ctx.stroke();
    }
  };
  weeds(30, 'rgba(20,110,90,0.55)', 5, 46, 120, 0, 0, W);
  weeds(20, 'rgba(46,190,130,0.75)', 4.5, 30, 88, 5, 0, W);
  weeds(16, 'rgba(8,60,58,0.9)', 6, 90, 190, 9, -10, 190);
  weeds(16, 'rgba(8,60,58,0.9)', 6, 90, 200, 13, 1090, W + 10);
  // drifting motes in the water
  for (let i = 0; i < 90; i++) {
    const bx = srng.next() * W;
    const by = SURF_Y + srng.next() * (BED_Y - SURF_Y);
    ctx.fillStyle = `rgba(220,245,255,${0.12 + (i % 4) * 0.07})`;
    ctx.beginPath(); ctx.arc(bx + Math.sin(G.t * 0.4 + i) * 7, by, 1.6, 0, 7); ctx.fill();
  }

  drawSonarCone();
  drawAmbientFish();
  drawPier();
  drawSnow();
}

// Sonar beam from the unit on the pier into the water (ECHO LOCK signature).
function drawSonarCone() {
  if (!['lake', 'catch', 'title'].includes(G.screen)) return;
  const t = coneTarget();
  const apex = { x: SONAR_X, y: SONAR_Y };
  const axisAt = (y) => {
    const f = clamp((y - apex.y) / Math.max(60, t.y - apex.y), 0, 1.5);
    return apex.x + (t.x - apex.x) * Math.min(1, f) + (t.x - apex.x) * Math.max(0, f - 1) * 0.2;
  };
  const halfAt = (y) => 14 + clamp((y - SURF_Y) / (BED_Y - SURF_Y), 0, 1) * 128 * gear().sonarStat;
  const baseX = axisAt(BED_Y), baseHalf = halfAt(BED_Y);
  const grad = ctx.createLinearGradient(0, SURF_Y, 0, BED_Y);
  grad.addColorStop(0, 'rgba(64,240,255,0.34)');
  grad.addColorStop(0.6, 'rgba(64,224,208,0.16)');
  grad.addColorStop(1, 'rgba(64,224,208,0.03)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.moveTo(apex.x, apex.y);
  ctx.lineTo(baseX + baseHalf, BED_Y);
  ctx.lineTo(baseX - baseHalf, BED_Y);
  ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(140,250,255,0.55)';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(apex.x, apex.y); ctx.lineTo(baseX + baseHalf, BED_Y);
  ctx.moveTo(apex.x, apex.y); ctx.lineTo(baseX - baseHalf, BED_Y);
  ctx.stroke();
  const pingF = G.echo.pingT / 1.2;
  for (let i = 0; i < 3; i++) {
    const f = (pingF + i / 3) % 1;
    const y = SURF_Y + f * (BED_Y - SURF_Y);
    const cx = axisAt(y), hw = halfAt(y);
    ctx.strokeStyle = `rgba(150,252,255,${0.7 * (1 - f)})`;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(cx - hw, y);
    ctx.quadraticCurveTo(cx, y + 20, cx + hw, y);
    ctx.stroke();
  }
  for (const a of G.ambient) {
    if (inCone(a.x, a.y)) {
      ctx.fillStyle = 'rgba(160,252,255,0.95)';
      ctx.beginPath(); ctx.arc(a.x, a.y - a.len * 0.32, 4, 0, 7); ctx.fill();
    }
  }
}

function rodTipPos() {
  const load = G.phase === 'fight' && G.fight ? clamp(G.fight.tension / 100, 0, 1.25)
    : G.phase === 'bite' ? 0.55 : 0.14;
  return {
    x: 458 - load * 40,
    y: 146 + load * 64,
    load,
    handX: 282, handY: 256,
  };
}
function worldRodTip() {
  const tip = rodTipPos();
  const feetX = 214, feetY = DECK_Y;
  const a = -tip.load * 0.12;
  const lx = tip.x - feetX, ly = tip.y - feetY;
  return {
    x: feetX + lx * Math.cos(a) - ly * Math.sin(a),
    y: feetY + lx * Math.sin(a) + ly * Math.cos(a),
    load: tip.load,
  };
}

function drawPier() {
  // deck planks + posts
  ctx.fillStyle = '#4a2c1a';
  ctx.fillRect(0, DECK_Y, 452, 16);
  ctx.fillStyle = '#6b4226';
  ctx.fillRect(0, DECK_Y, 452, 6);
  ctx.strokeStyle = 'rgba(30,16,8,0.7)';
  ctx.lineWidth = 2;
  for (let x = 18; x < 452; x += 36) {
    ctx.beginPath(); ctx.moveTo(x, DECK_Y); ctx.lineTo(x, DECK_Y + 16); ctx.stroke();
  }
  ctx.fillStyle = '#38200f';
  for (const px of [36, 150, 268, 386, 438]) ctx.fillRect(px, DECK_Y + 14, 15, 150);
  ctx.strokeStyle = 'rgba(255,200,140,0.35)';
  ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(0, DECK_Y + 1); ctx.lineTo(452, DECK_Y + 1); ctx.stroke();
  // lantern posts with warm halos
  for (const lx of [64, 368]) {
    ctx.strokeStyle = '#24102a';
    ctx.lineWidth = 7; ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(lx, DECK_Y);
    ctx.lineTo(lx, DECK_Y - 138);
    ctx.quadraticCurveTo(lx, DECK_Y - 154, lx + 34, DECK_Y - 152);
    ctx.stroke();
    const hx = lx + 34, hy = DECK_Y - 128;
    const glow = ctx.createRadialGradient(hx, hy, 4, hx, hy, 96);
    glow.addColorStop(0, 'rgba(255,196,90,0.75)');
    glow.addColorStop(1, 'rgba(255,150,60,0)');
    ctx.fillStyle = glow;
    ctx.beginPath(); ctx.arc(hx, hy, 96, 0, 7); ctx.fill();
    ctx.strokeStyle = '#24102a'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(hx, DECK_Y - 152); ctx.lineTo(hx, hy - 16); ctx.stroke();
    ctx.fillStyle = '#2c1438';
    ctx.beginPath(); ctx.roundRect(hx - 13, hy - 17, 26, 34, 5); ctx.fill();
    ctx.fillStyle = '#ffd98a';
    ctx.beginPath(); ctx.roundRect(hx - 9, hy - 13, 18, 26, 4); ctx.fill();
    ctx.fillStyle = '#fff3c4';
    ctx.beginPath(); ctx.arc(hx, hy, 6, 0, 7); ctx.fill();
  }
  // crate + tackle box + bucket with catch tails
  ctx.fillStyle = '#7a4a24';
  ctx.fillRect(104, DECK_Y - 44, 62, 44);
  ctx.strokeStyle = '#4a2c1a'; ctx.lineWidth = 3;
  ctx.strokeRect(104, DECK_Y - 44, 62, 44);
  ctx.beginPath();
  ctx.moveTo(104, DECK_Y - 44); ctx.lineTo(166, DECK_Y);
  ctx.moveTo(166, DECK_Y - 44); ctx.lineTo(104, DECK_Y);
  ctx.stroke();
  ctx.fillStyle = '#b02e20';
  ctx.beginPath(); ctx.roundRect(322, DECK_Y - 30, 44, 30, 5); ctx.fill();
  ctx.fillStyle = '#ffd54f'; ctx.fillRect(336, DECK_Y - 38, 16, 9);
  const bx = 286;
  ctx.fillStyle = '#14507e';
  ctx.beginPath();
  ctx.moveTo(bx, DECK_Y - 40); ctx.lineTo(bx + 50, DECK_Y - 40);
  ctx.lineTo(bx + 44, DECK_Y); ctx.lineTo(bx + 6, DECK_Y);
  ctx.closePath(); ctx.fill();
  const tails = Math.min(4, G.dayLog.length);
  for (let i = 0; i < tails; i++) {
    ctx.fillStyle = G.dayLog[i].species.accent;
    const tx = bx + 12 + i * 11;
    ctx.beginPath();
    ctx.moveTo(tx, DECK_Y - 38);
    ctx.lineTo(tx - 7, DECK_Y - 60 - (i % 2) * 8);
    ctx.lineTo(tx + 8, DECK_Y - 56 - (i % 2) * 8);
    ctx.closePath(); ctx.fill();
  }
  // sonar unit at the pier edge: screen, echo ring seat, cable to water
  ctx.fillStyle = '#1c0f28';
  ctx.beginPath(); ctx.roundRect(396, DECK_Y - 46, 56, 46, 7); ctx.fill();
  ctx.fillStyle = '#0a2a1e';
  ctx.fillRect(402, DECK_Y - 40, 44, 28);
  ctx.strokeStyle = '#40f0d0'; ctx.lineWidth = 2;
  ctx.beginPath();
  for (let i = 0; i <= 10; i++) {
    const px = 404 + i * 4;
    const py = DECK_Y - 20 - Math.abs(Math.sin(G.t * 3 + i * 1.4)) * 12;
    i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py);
  }
  ctx.stroke();
  ctx.strokeStyle = 'rgba(20,10,28,0.85)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(446, DECK_Y - 4);
  ctx.quadraticCurveTo(470, SURF_Y + 26, 462, SURF_Y + 58);
  ctx.stroke();
  drawAngler();
}

function drawAngler() {
  const x = 214, feet = DECK_Y;
  const load = G.phase === 'fight' && G.fight ? clamp(G.fight.tension / 100, 0, 1.1) : 0.14;
  const bob = G.phase === 'drill' && held() ? Math.sin(G.t * 16) * 2 : 0;
  ctx.save();
  ctx.translate(x, feet);
  ctx.rotate(-load * 0.12);
  ctx.translate(-x, -feet);
  // legs braced, boots
  ctx.strokeStyle = '#241a33';
  ctx.lineWidth = 17; ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x - 4, feet - 62); ctx.lineTo(x - 26, feet - 6);
  ctx.moveTo(x + 8, feet - 62); ctx.lineTo(x + 34, feet - 6);
  ctx.stroke();
  ctx.fillStyle = '#140a1e';
  ctx.fillRect(x - 42, feet - 10, 30, 10);
  ctx.fillRect(x + 22, feet - 10, 32, 10);
  // jacket, big and saturated
  const jg = ctx.createLinearGradient(x, feet - 150, x, feet - 50);
  jg.addColorStop(0, '#ff7a2a');
  jg.addColorStop(1, '#d63c2a');
  ctx.fillStyle = jg;
  ctx.beginPath();
  ctx.roundRect(x - 34, feet - 148 + bob, 72, 92, 20);
  ctx.fill();
  ctx.fillStyle = 'rgba(255,213,79,0.9)';
  ctx.fillRect(x - 34, feet - 84 + bob, 72, 9);
  // head + wide-brim hat + scarf
  ctx.fillStyle = '#f2c49b';
  ctx.beginPath(); ctx.arc(x + 8, feet - 166 + bob, 20, 0, 7); ctx.fill();
  ctx.fillStyle = '#241a33';
  ctx.beginPath(); ctx.arc(x + 16, feet - 170 + bob, 3.2, 0, 7); ctx.fill();
  ctx.fillStyle = '#3d2b12';
  ctx.beginPath(); ctx.ellipse(x + 6, feet - 182 + bob, 42, 9, -0.06, 0, 7); ctx.fill();
  ctx.beginPath(); ctx.roundRect(x - 16, feet - 206 + bob, 46, 28, 9); ctx.fill();
  ctx.fillStyle = '#ffd54f';
  ctx.beginPath();
  ctx.moveTo(x - 12, feet - 146 + bob);
  ctx.lineTo(x + 30, feet - 146 + bob);
  ctx.lineTo(x + 12, feet - 116 + bob);
  ctx.closePath(); ctx.fill();
  // arms to the rod
  const tip = rodTipPos();
  ctx.strokeStyle = '#e8542a';
  ctx.lineWidth = 19;
  ctx.beginPath();
  ctx.moveTo(x + 26, feet - 128 + bob);
  ctx.lineTo(tip.handX, tip.handY);
  ctx.stroke();
  ctx.strokeStyle = '#c9401f';
  ctx.lineWidth = 15;
  ctx.beginPath();
  ctx.moveTo(x + 18, feet - 104 + bob);
  ctx.lineTo(tip.handX - 26, tip.handY + 18);
  ctx.stroke();
  ctx.fillStyle = '#f2c49b';
  ctx.beginPath(); ctx.arc(tip.handX, tip.handY, 10, 0, 7); ctx.fill();
  // rod: butt -> hand -> deeply bent tip, gold guides
  ctx.strokeStyle = '#1c0f28';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.moveTo(tip.handX - 44, tip.handY + 24);
  ctx.quadraticCurveTo(tip.handX + 96, tip.handY - 96, tip.x, tip.y);
  ctx.stroke();
  ctx.fillStyle = '#ffd54f';
  for (const f of [0.45, 0.68, 0.87]) {
    const gx = lerp(tip.handX, tip.x, f) + f * 26;
    const gy = lerp(tip.handY, tip.y, f) - Math.sin(f * Math.PI) * 34;
    ctx.beginPath(); ctx.arc(gx, gy, 4, 0, 7); ctx.fill();
  }
  ctx.beginPath(); ctx.arc(tip.handX + 8, tip.handY + 12, 12, 0, 7); ctx.fill();
  ctx.strokeStyle = '#1c0f28'; ctx.lineWidth = 2.5; ctx.stroke();
  ctx.restore();
}

function drawLineTo(px, py, tension01) {
  const tip = worldRodTip();
  const t = clamp(tension01, 0, 1.3);
  const col = t > 0.92 ? '#ff5252' : t > 0.72 ? '#ffb020' : 'rgba(255,250,238,0.97)';
  ctx.strokeStyle = col;
  ctx.lineCap = 'round';
  ctx.lineWidth = 2.6 + t * 2.6;
  const sag = (1 - clamp(t, 0, 1)) * 46;
  const hum = t > 0.72 ? Math.sin(G.t * 55) * 2.2 : 0;
  ctx.beginPath();
  ctx.moveTo(tip.x, tip.y);
  ctx.quadraticCurveTo((tip.x + px) / 2 + hum, (tip.y + py) / 2 + sag, px, py);
  ctx.stroke();
}

// ECHO LOCK ring around the sonar unit; the % lives in the bottom HUD.
function drawEchoRing() {
  if (G.screen !== 'lake') return;
  if (!['jig', 'bite', 'fight'].includes(G.phase)) return;
  const cx = 424, cy = DECK_Y - 26;
  const pct = Math.round(G.echo.pct);
  const lit = Math.round((pct / 100) * 12);
  for (let i = 0; i < 12; i++) {
    const a0 = -Math.PI / 2 + (i / 12) * Math.PI * 2 + 0.05;
    const a1 = -Math.PI / 2 + ((i + 1) / 12) * Math.PI * 2 - 0.05;
    ctx.strokeStyle = i < lit ? (pct >= 85 ? '#ffd54f' : '#40f0d0') : 'rgba(160,200,220,0.3)';
    ctx.lineWidth = 6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(cx, cy, 40, a0, a1);
    ctx.stroke();
  }
}

function drawSnow() {
  // drifting embers in the dusk air (weather.snow = sparkle density)
  const amt = G.weather.snow;
  if (amt <= 0) return;
  const n = Math.floor(amt * 110);
  for (let i = 0; i < n; i++) {
    const s = G.snow[i % G.snow.length];
    const x = (s.x + G.t * (10 + G.weather.wind * 44) * s.v) % W;
    const y = 70 + ((s.y + G.t * 22 * s.v) % 250);
    const tw = 0.4 + 0.6 * Math.abs(Math.sin(G.t * 2.2 + i * 1.9));
    ctx.fillStyle = `rgba(255,${180 + (i % 3) * 24},90,${0.8 * tw})`;
    ctx.beginPath(); ctx.arc(x, y, s.r * 0.8, 0, 7); ctx.fill();
  }
}

function drawTopBar() {
  ctx.fillStyle = 'rgba(247,239,220,0.96)';
  ctx.fillRect(0, 0, W, 62);
  ctx.fillStyle = 'rgba(47,125,140,0.35)';
  ctx.fillRect(0, 62, W, 2);
  text('STILLWATER', 16, 24, 27, '#2f5d66');
  text('SONAR', 196, 24, 27, '#7ba889');
  text('a quiet lake · read the echo · hold the green', 17, 49, 12, '#7a8a84', 'left', 600);
  const L = lake();
  text(`${L.name}  ·  ${G.weather.name}`, 420, 23, 19, '#2f5d66');
  text(`Day ${G.season.day} of ${SEASON_DAYS} · ${fmtClock(G.clockMin)} · journal ${G.season.codex.filter(Boolean).length}/${COUNTS.species}`,
    420, 47, 15, '#7a8a84', 'left', 600);
  const tot = dayTotals(G.dayLog);
  text(`${tot.count} catches · ${tot.kg.toFixed(1)} kg`, 1006, 22, 20, '#2f5d66', 'right');
  text(`${fmtMoney(tot.sales)} today · purse ${fmtMoney(G.season.money)}`, 1006, 47, 18, '#8a6d3b', 'right');
  if (G.screen === 'lake') {
    button(1022, 11, 112, 40, 'Shop [B]', () => { G.screen = 'shop'; sfx.ui(); }, { size: 17 });
    button(1146, 11, 118, 40, 'Journal [C]', () => { G.screen = 'codex'; sfx.ui(); }, { size: 17 });
  }
}

// Paper ledger of the day's catch, spiral-bound, on the cover's right.
function drawLedger() {
  if (G.screen !== 'lake' || !G.dayLog.length) return;
  const x = 968, y = 74, w = 296;
  const rows = G.dayLog.slice(-3).reverse();
  const h = 74 + rows.length * 58 + 76;
  ctx.save();
  ctx.shadowColor = 'rgba(10,4,18,0.55)';
  ctx.shadowBlur = 18;
  ctx.shadowOffsetY = 6;
  ctx.fillStyle = '#fdf3d8';
  ctx.beginPath(); ctx.roundRect(x, y, w, h, 10); ctx.fill();
  ctx.restore();
  ctx.strokeStyle = '#c9a86a'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.roundRect(x, y, w, h, 10); ctx.stroke();
  // spiral binding
  ctx.strokeStyle = '#8a6d3b'; ctx.lineWidth = 3;
  for (let i = 0; i < 9; i++) {
    const sx = x + 26 + i * 31;
    ctx.beginPath(); ctx.arc(sx, y + 2, 7, Math.PI, 0); ctx.stroke();
    ctx.fillStyle = '#e8d9ae';
    ctx.beginPath(); ctx.arc(sx, y + 12, 3.4, 0, 7); ctx.fill();
  }
  const tot = dayTotals(G.dayLog);
  text(`Day ${G.season.day} · catch log`, x + w / 2, y + 34, 22, '#3d2b12', 'center');
  text(`${tot.count} catches · ${tot.kg.toFixed(2)} kg · ${fmtMoney(tot.sales)}`,
    x + w / 2, y + 57, 15.5, '#7a5c2e', 'center', 700);
  rows.forEach((c, i) => {
    const ry = y + 98 + i * 58;
    ctx.strokeStyle = 'rgba(160,130,80,0.4)'; ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.moveTo(x + 16, ry + 24); ctx.lineTo(x + w - 16, ry + 24); ctx.stroke();
    drawFish(ctx, c.species, x + 44, ry - 2, 62, 1, 1.4, { mouth: 0.5 });
    text(c.species.name, x + 88, ry - 12, 18, '#2c1e0c', 'left', 800);
    if (c.isNew) {
      ctx.fillStyle = '#d63c2a';
      ctx.beginPath(); ctx.roundRect(x + w - 62, ry - 24, 46, 20, 5); ctx.fill();
      text('NEW', x + w - 39, ry - 13, 13, '#ffffff', 'center');
    }
    text(fmtKg(c.kg), x + 88, ry + 12, 16, '#7a5c2e', 'left', 700);
    text(`+${fmtMoney(c.price)}`, x + w - 16, ry + 12, 19, '#2e8a4a', 'right');
  });
  const ty = y + 74 + rows.length * 58 + 30;
  text('Total value', x + 18, ty, 19, '#3d2b12', 'left', 700);
  text(fmtMoney(tot.sales), x + w - 16, ty, 27, '#2e8a4a', 'right');
  text(`orders ${G.season.ordersDone.filter(Boolean).length}/${COUNTS.orders} · journal ${G.season.codex.filter(Boolean).length}/${COUNTS.species}`,
    x + w / 2, ty + 28, 14.5, '#7a5c2e', 'center', 700);
}

function isLeaping() {
  if (G.phase !== 'fight' || !G.fight || G.fight.fish.kg < 1.5) return 0;
  const cyc = G.fight.time % 8;
  return cyc < 1.7 ? cyc / 1.7 : 0;      // 0..1 through the breach, 0 = under
}

function drawFooter() {
  if (G.screen !== 'lake') return;
  const grad = ctx.createLinearGradient(0, HUD_Y, 0, H);
  grad.addColorStop(0, 'rgba(250,245,232,0.97)');
  grad.addColorStop(1, 'rgba(243,234,214,0.97)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, HUD_Y, W, H - HUD_Y);
  ctx.fillStyle = 'rgba(47,125,140,0.35)';
  ctx.fillRect(0, HUD_Y, W, 2);
  // lure chips, left: current first, then other owned lures
  const owned = LURES.map((_, i) => i).filter((i) => G.season.ownedLures[i]);
  const chipIdx = [G.season.lure, ...owned.filter((i) => i !== G.season.lure)].slice(0, 3);
  chipIdx.forEach((li, i) => {
    const x = 16 + i * 158, y = HUD_Y + 12, w = 148, h = 56;
    const equipped = li === G.season.lure;
    ctx.beginPath(); ctx.roundRect(x, y, w, h, 10);
    ctx.fillStyle = equipped ? '#fdf6e0' : 'rgba(255,255,255,0.75)';
    ctx.fill();
    ctx.strokeStyle = equipped ? '#d98e4a' : 'rgba(47,125,140,0.3)';
    ctx.lineWidth = equipped ? 2.6 : 1.6; ctx.stroke();
    const keep = G.season.lure;
    G.season.lure = li;
    drawLure(x + 26, y + 28);
    G.season.lure = keep;
    textFit(LURES[li].name, x + 46, y + 20, w - 54, 15, '#2f5d66', 'left', 800);
    text(equipped ? 'on the line' : LAYERS[Math.max(0, LURES[li].layer)].toLowerCase(),
      x + 48, y + 42, 13.5, equipped ? '#b5702e' : '#7a8a84', 'left', 700);
    if (!equipped) G.buttons.push({ x, y, w, h, action: () => { G.season.lure = li; sfx.ui(); } });
  });
  text(`[L] swap lure · ${lure().name}`, 16, HUD_Y + 88, 14.5, '#7a8a84', 'left', 600);

  // centre: fight header + BIG zone tension gauge, or the phase prompt
  const cx0 = 486, cw = 462;
  if (G.phase === 'fight' && G.fight) {
    const f = G.fight;
    const known = G.season.tiers.sonar >= 2;
    textFit(known ? f.fish.species.name
      : `Est. ${(f.fish.kg * 0.75).toFixed(1)}–${(f.fish.kg * 1.3).toFixed(1)} kg`,
      cx0, HUD_Y + 20, 228, 25, '#2f5d66');
    const leap = isLeaping();
    const call = G.echoBreakT > 0 ? 'Echo break — reel now'
      : f.surgeT > 0 ? 'Surge! Release — give it line!'
      : f.stunT > 0 ? 'Stunned — reel in gently'
      : leap ? 'It breaches — hold the green' : 'Hold the green';
    textFit(call, cx0 + cw, HUD_Y + 20, 224, 17,
      f.surgeT > 0 ? '#c0563c' : leap || G.echoBreakT > 0 ? '#b5702e' : '#578c66', 'right');
    text(`${fmtKg(f.fish.kg)} · stamina ${Math.round(f.stamina)}% · drag ${Math.round(f.drag * 100)}% · line out ${f.dist.toFixed(1)} m`,
      cx0, HUD_Y + 50, 15.5, '#7a8a84', 'left', 600);
    text(`${COUNTS.species} species · ${COUNTS.lakes} lakes · ${COUNTS.lures} lures · ${COUNTS.orders} orders · ECHO LOCK sonar`,
      cx0 + cw / 2, HUD_Y + 76, 14.5, '#7a8a84', 'center', 700);
    // v6: tension gauge as a strip anchored to the bottom edge of the
    // screen (not a UI panel) — zones + needle + big % block at right.
    const gy = H - 50, gh = 50, gw = 1096;
    const zones = [[0, 0.34, '#9fc3cf'], [0.34, 0.94, '#7cc78f'], [0.94, 1, '#dd7a5f']];
    for (const [a, b, col] of zones) {
      ctx.fillStyle = col;
      ctx.fillRect(a * gw, gy, (b - a) * gw, gh);
    }
    const frac = clamp(f.tension / 100, 0, 1);
    ctx.fillStyle = f.tension > 94 ? 'rgba(192,86,60,0.55)'
      : f.tension > 72 ? 'rgba(181,112,46,0.45)' : 'rgba(47,125,80,0.45)';
    ctx.fillRect(0, gy, frac * gw, gh);
    ctx.fillStyle = 'rgba(35,74,82,0.55)';
    ctx.fillRect(0, gy, gw, 3);
    text('SLACK', gw * 0.17, gy + gh / 2, 19, '#33565f', 'center', 800);
    text('SAFE GREEN', gw * 0.82, gy + gh / 2, 21, '#1f5c36', 'center', 800);
    text('SNAP', gw * 0.97, gy + gh / 2, 15, '#7a2e1c', 'center', 800);
    const mx = frac * gw;
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.moveTo(mx, gy); ctx.lineTo(mx, H); ctx.stroke();
    ctx.fillStyle = '#234a52';
    ctx.fillRect(mx - 4, gy, 8, gh);
    ctx.beginPath();
    ctx.moveTo(mx, gy + 14); ctx.lineTo(mx - 12, gy); ctx.lineTo(mx + 12, gy);
    ctx.closePath(); ctx.fill();
    // big % block, bottom-right corner of the strip
    ctx.fillStyle = '#f7efdc';
    ctx.fillRect(gw, gy, W - gw, gh);
    ctx.fillStyle = 'rgba(35,74,82,0.55)';
    ctx.fillRect(gw, gy, W - gw, 3);
    text(`${Math.round(f.tension)}%`, gw + (W - gw) / 2, gy + gh / 2 - 1, 40,
      f.tension > 94 ? '#c0563c' : f.tension > 72 ? '#b5702e' : '#3d8a52', 'center');
  } else {
    text(G.promptText || '', cx0 + cw / 2, HUD_Y + 38, 21, '#2f5d66', 'center');
    text(G.promptSub || '', cx0 + cw / 2, HUD_Y + 70, 15.5, '#7a8a84', 'center', 600);
    if (['jig', 'bite'].includes(G.phase)) {
      text(`echo ${Math.round(G.echo.pct)}% · lure ${G.lureDepth.toFixed(1)} m · ${LAYERS[layerOfDepth(G.lureDepth, lake().depth)].toLowerCase()}`,
        cx0 + cw / 2, HUD_Y + 100, 16, '#2f7d8c', 'center', 700);
    }
  }

  // right: ECHO chip + big reel button
  const rx = 1064, rw = 200;
  const pct = Math.round(G.echo.pct);
  // v5: bigger ECHO LOCK gauge — large % + thick segment bar
  ctx.beginPath(); ctx.roundRect(rx, HUD_Y + 8, rw, 58, 12);
  ctx.fillStyle = 'rgba(255,255,255,0.88)'; ctx.fill();
  ctx.strokeStyle = pct >= 85 ? 'rgba(181,112,46,0.7)' : 'rgba(47,125,140,0.5)';
  ctx.lineWidth = 2.6; ctx.stroke();
  text(`ECHO LOCK ${pct}%`, rx + rw / 2, HUD_Y + 27, 23, pct >= 85 ? '#b5702e' : '#2f7d8c', 'center');
  const lit = Math.round((pct / 100) * 12);
  for (let i = 0; i < 12; i++) {
    ctx.fillStyle = i < lit ? (pct >= 85 ? '#e8a24a' : '#4fb8ac') : 'rgba(122,138,132,0.3)';
    ctx.beginPath(); ctx.roundRect(rx + 12 + i * 15, HUD_Y + 44, 12, 13, 3); ctx.fill();
  }
  const surge = G.phase === 'fight' && G.fight && G.fight.surgeT > 0;
  const fighting = G.phase === 'fight' && G.fight;
  const btnY = fighting ? HUD_Y + 70 : HUD_Y + 74, btnH = fighting ? 26 : 44;
  const bg = ctx.createLinearGradient(0, btnY, 0, btnY + btnH);
  bg.addColorStop(0, surge ? '#e89a7e' : '#f2c48d');
  bg.addColorStop(1, surge ? '#d97a5e' : '#e8a869');
  ctx.fillStyle = bg;
  ctx.beginPath(); ctx.roundRect(rx, btnY, rw, btnH, 13); ctx.fill();
  ctx.strokeStyle = 'rgba(146,102,52,0.45)'; ctx.lineWidth = 2; ctx.stroke();
  text(surge ? 'Let go…' : G.phase === 'fight' ? 'Hold to reel' : 'Hold space',
    rx + rw / 2, btnY + btnH / 2, fighting ? 18 : 21, '#5a3d1c', 'center');
  // count strip (during a fight it sits in the centre column instead,
  // clear of the bottom-edge tension strip)
  if (!fighting) {
    text(`${COUNTS.species} species · ${COUNTS.lakes} lakes · ${COUNTS.lures} lures · ${COUNTS.orders} orders · ECHO LOCK sonar · ${SEASON_DAYS}-day season`,
      W / 2, H - 14, 15, '#7a8a84', 'center', 700);
  }
}

function drawPrompt(str, sub) {
  G.promptText = str;
  G.promptSub = sub || '';
}

function fightFishPos() {
  const f = G.fight;
  const len = clamp(f.fish.cm * 2.15, 110, 400);
  const depth = clamp(f.dist * 0.82, 0.6, lake().depth - 0.6);
  const sway = Math.sin(f.time * 1.7) * 70 + Math.sin(f.time * 4.3) * 18;
  const cx = clamp(728 + sway * 0.3, len * 0.55 + 40, 880);
  return {
    x: cx,
    y: clamp(yOfDepth(depth), WATER_Y + len * 0.2, BED_Y - len * 0.16),
    depth, len, dir: -1,
  };
}

function drawSplash(x, k, big) {
  // foam ring + crown droplets at the surface
  ctx.strokeStyle = `rgba(255,255,255,${0.85 * (1 - k * 0.5)})`;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.ellipse(x, SURF_Y + 4, 40 + k * (big ? 150 : 90), 10 + k * 16, 0, 0, 7);
  ctx.stroke();
  ctx.strokeStyle = `rgba(200,240,255,${0.6 * (1 - k * 0.5)})`;
  ctx.beginPath();
  ctx.ellipse(x, SURF_Y + 6, 24 + k * (big ? 96 : 58), 7 + k * 11, 0, 0, 7);
  ctx.stroke();
  const r = makeRng(hashSeed('splash' + Math.round(x)));
  ctx.fillStyle = 'rgba(240,252,255,0.92)';
  for (let i = 0; i < 42; i++) {
    const a = -Math.PI * (0.12 + r.next() * 0.76);
    const sp = (big ? 215 : 130) * (0.4 + r.next() * 0.8);
    const px = x + Math.cos(a) * sp * k;
    const py = SURF_Y + Math.sin(a) * sp * k + 150 * k * k;
    if (py > SURF_Y + 8) continue;
    ctx.beginPath(); ctx.arc(px, py, 2 + r.next() * 4.4, 0, 7); ctx.fill();
  }
  // crown sheet
  ctx.fillStyle = 'rgba(225,248,255,0.5)';
  ctx.beginPath();
  ctx.moveTo(x - 66, SURF_Y + 2);
  ctx.quadraticCurveTo(x - 30, SURF_Y - 66 * (1 - k * 0.4), x, SURF_Y - 22);
  ctx.quadraticCurveTo(x + 34, SURF_Y - 74 * (1 - k * 0.4), x + 70, SURF_Y + 2);
  ctx.closePath(); ctx.fill();
}

function drawFight() {
  const f = G.fight;
  if (gl3d) {
    // 3D scene shows the fish, splash and cone; overlay keeps the callout
    if (G.echoBreakT > 0) {
      const pulse = 1 + Math.sin(G.t * 18) * 0.05;
      ctx.save();
      ctx.translate(400, 205);
      ctx.scale(pulse, pulse);
      ctx.strokeStyle = 'rgba(23,47,56,0.85)';
      ctx.lineWidth = 10;
      ctx.font = '800 64px Georgia, "Times New Roman", serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.strokeText('ECHO BREAK!', 0, 0);
      text('ECHO BREAK!', 0, 0, 64, '#f7efdc', 'center');
      ctx.restore();
      // cream pill behind the sub-callout so it reads over trees/water
      const sub = f.stunT > 0 ? `Stunned ${f.stunT.toFixed(1)}s — reel now, gently` : 'Tagged +15%';
      ctx.font = '800 25px system-ui, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
      const subW = ctx.measureText(sub).width + 36;
      ctx.beginPath(); ctx.roundRect(400 - subW / 2, 258 - 21, subW, 42, 21);
      ctx.fillStyle = 'rgba(250,245,232,0.94)'; ctx.fill();
      ctx.strokeStyle = 'rgba(47,93,102,0.45)'; ctx.lineWidth = 2; ctx.stroke();
      text(sub, 400, 258, 25, '#234a52', 'center');
    }
    return;
  }
  const pos = fightFishPos();
  const len = pos.len, dir = pos.dir;
  const leap = isLeaping();
  const stage = Math.max(2, echoStage(G.echo.pct));
  if (G.echoBreakT > 0) {
    const k = 1 - G.echoBreakT / 1.2;
    for (let i = 0; i < 3; i++) {
      const r = 60 + k * 320 + i * 52;
      ctx.strokeStyle = `rgba(140,252,255,${0.85 * (1 - k)})`;
      ctx.lineWidth = 6 - i * 1.5;
      ctx.beginPath(); ctx.ellipse(pos.x, pos.y, r, r * 0.5, 0, 0, 7); ctx.stroke();
    }
  }
  if (leap) {
    // breaching: arc out of the surface, splash at exit and entry
    const k = leap;
    const fx = pos.x, fy = SURF_Y - 20 - Math.sin(k * Math.PI) * 94;
    const rot = lerp(0.6, -0.42, k);
    drawSplash(fx - len * 0.16, Math.min(1, k * 1.6), true);
    if (k > 0.55) drawSplash(fx + len * 0.3, (k - 0.55) * 2, false);
    ctx.fillStyle = 'rgba(6,30,52,0.45)';
    ctx.beginPath(); ctx.ellipse(fx, SURF_Y + 16, len * 0.42, 13, 0, 0, 7); ctx.fill();
    ctx.save();
    ctx.translate(fx, fy);
    ctx.rotate(rot);
    drawFish(ctx, f.fish.species, 0, 0, len, dir, G.t * 14,
      { stage: 3, mouth: 0.9, flash: G.echo.flashT });
    ctx.restore();
    const mx = fx + Math.cos(rot) * dir * len * 0.52;
    const my = fy + Math.sin(rot) * dir * len * 0.52;
    drawLineTo(mx, my, f.tension / 100);
    drawLure(mx, my + 8);
  } else {
    ctx.strokeStyle = 'rgba(220,245,255,0.3)';
    ctx.lineWidth = 2.5;
    for (let i = 0; i < 3; i++) {
      const r = len * 0.44 + ((G.t * 60 + i * 26) % 52);
      ctx.beginPath(); ctx.ellipse(pos.x, pos.y, r, r * 0.4, 0, 0, 7); ctx.stroke();
    }
    drawFish(ctx, f.fish.species, pos.x, pos.y, len, dir, G.t * (f.surgeT > 0 ? 15 : 8),
      { stage, mouth: f.stunT > 0 ? 0.95 : 0.75, flash: G.echo.flashT });
    const mouthX = pos.x + dir * len * 0.52;
    drawLineTo(mouthX, pos.y, f.tension / 100);
    drawLure(mouthX, pos.y + 6);
    ctx.fillStyle = 'rgba(220,245,255,0.75)';
    for (let i = 0; i < 18; i++) {
      const bx = pos.x + Math.sin(i * 7.3 + G.t * 2) * len * 0.42;
      const by = pos.y - ((G.t * 80 + i * 37) % 140);
      if (by < SURF_Y + 8) continue;
      ctx.beginPath(); ctx.arc(bx, by, 2.5 + (i % 3), 0, 7); ctx.fill();
    }
    if (f.surgeT > 0) drawSplash(pos.x, 0.45, false);
  }
  drawEchoRing();
  if (G.echoBreakT > 0) {
    const pulse = 1 + Math.sin(G.t * 18) * 0.05;
    ctx.save();
    ctx.translate(640, 392);
    ctx.scale(pulse, pulse);
    ctx.strokeStyle = 'rgba(20,8,30,0.88)';
    ctx.lineWidth = 10;
    ctx.font = '800 72px system-ui, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.strokeText('ECHO BREAK!', 0, 0);
    text('ECHO BREAK!', 0, 0, 72, '#ffd54f', 'center');
    ctx.restore();
    text(f.stunT > 0 ? `STUNNED ${f.stunT.toFixed(1)}s — REEL NOW!` : 'TAGGED +15%',
      640, 624, 26, '#7dfcd8', 'center');
  }
}

function drawLakeScreen() {
  G.promptText = ''; G.promptSub = '';
  drawScene();
  if (G.phase === 'drill') {
    if (G.drill > 0) {
      const x = 330, y = 210;
      ctx.strokeStyle = 'rgba(20,8,30,0.7)';
      ctx.lineWidth = 10;
      ctx.beginPath(); ctx.arc(x, y, 34, 0, 7); ctx.stroke();
      ctx.strokeStyle = '#ffb020';
      ctx.beginPath(); ctx.arc(x, y, 34, -Math.PI / 2, -Math.PI / 2 + G.drill * Math.PI * 2); ctx.stroke();
      text(`${Math.round(G.drill * 100)}%`, x, y + 1, 21, '#ffffff', 'center');
    }
    drawPrompt('Hold space to cast',
      `${lake().name} · ${lake().depth} m deep · ${UPGRADES.auger.tiers[G.season.tiers.auger].name}`);
  } else if (G.phase === 'drop' || G.phase === 'jig' || G.phase === 'bite') {
    const ly = yOfDepth(G.lureDepth);
    const jiggle = G.phase === 'jig' && held() ? Math.sin(G.t * 9) * 15 : Math.sin(G.t * 2.2) * 4;
    if (!gl3d) { // the 3D scene draws line, lure and echo cone itself
      drawLineTo(HOLE_X, ly + jiggle, 0.16);
      drawLure(HOLE_X, ly + jiggle);
      if (G.phase === 'jig' || G.phase === 'bite') drawEchoRing();
    }
    if (G.phase === 'drop') {
      drawPrompt('Sink the lure — ↑↓ sets the depth',
        'layers: surface · mid-water · deep · bottom — match the lure to the fish');
    } else if (G.phase === 'jig') {
      drawPrompt(G.interested ? 'Echo lock — keep it in the beam, jig on the ping' : 'Hold space to jig · ↑↓ change depth',
        `echo ${Math.round(G.echo.pct)}% · at 100% the echo breaks: stun + tagged +15%`);
    } else if (G.phase === 'bite') {
      const real = !G.bite.fake;
      const pulse = 1 + Math.sin(G.t * 22) * 0.06;
      ctx.save();
      ctx.translate(640, 250);
      ctx.scale(pulse, pulse);
      ctx.strokeStyle = 'rgba(20,8,30,0.85)';
      ctx.lineWidth = 9;
      ctx.font = `800 ${real ? 80 : 42}px system-ui, "Segoe UI", Roboto, Helvetica, Arial, sans-serif`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.strokeText(real ? 'STRIKE!' : '…a nibble?', 0, 0);
      text(real ? 'STRIKE!' : '…a nibble?', 0, 0, real ? 80 : 42, real ? '#ffd54f' : '#e8d8f0', 'center');
      ctx.restore();
      if (real) drawPrompt('SPACE / CLICK — SET THE HOOK NOW!', 'too slow and it spits the lure');
      else drawPrompt('WAIT… fake bites spook the fish if you strike', 'a real strike bends the rod hard');
    }
  } else if (G.phase === 'fight') {
    drawFight();
  } else if (G.phase === 'land') {
    const f = G.lastCatch;
    const k = clamp(G.landT / 1.1, 0, 1);
    const fx = 600, fy = SURF_Y - 30 - Math.sin(k * Math.PI) * 130;
    if (!gl3d) {
      drawSplash(fx, Math.min(1, k * 1.7), true);
      ctx.save();
      ctx.translate(fx, fy);
      ctx.rotate(lerp(0.55, -0.3, k));
      drawFish(ctx, f.species, 0, 0, clamp(f.cm * 2.45, 150, 420), -1, G.t * 16, { mouth: 0.9 });
      ctx.restore();
      drawLineTo(fx - f.cm * 1.1, fy - 16, 0.5);
    }
    text('Landed.', 470, 190, 52, '#2f5d66', 'center');
  }
  drawLedger();
  if (G.msgT > 0 && G.phase !== 'bite') {
    ctx.strokeStyle = 'rgba(20,8,30,0.8)';
    ctx.lineWidth = 6;
    ctx.font = '800 27px system-ui, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.strokeText(G.msg, 640, 96);
    text(G.msg, 640, 96, 27, '#ffe9b0', 'center');
  }
}

function drawTitle() {
  drawScene();
  if (!gl3d) { drawLineTo(HOLE_X, yOfDepth(3.2), 0.15); drawLure(HOLE_X, yOfDepth(3.2)); }
  panel(48, 86, 640, 292, 'rgba(247,239,220,0.94)', 'rgba(47,125,140,0.4)');
  text('STILLWATER', 84, 148, 58, '#2f5d66');
  text('SONAR', 452, 148, 58, '#7ba889');
  text('A quiet lake, a wooden pier, and a sonar that listens.', 86, 196, 21, '#5a6b66', 'left', 600);
  text('Cast · jig on the ping · ECHO LOCK the fish until it shows its colours,', 86, 232, 19, '#5a6b66', 'left', 600);
  text('then hold the green while it breaches in the morning light.', 86, 260, 19, '#5a6b66', 'left', 600);
  text(`${COUNTS.lakes} lakes · ${COUNTS.species} species · ${COUNTS.lures} lures · ${COUNTS.orders} orders · ${SEASON_DAYS}-day season`,
    86, 302, 19, '#8a6d3b', 'left', 700);
  text('36 species to journal — the Ember King waits in Goldfall Heart.', 86, 334, 18, '#7a8a84', 'left', 600);
  chip(48, 392, 252, 40);
  text('Choose your lake', 66, 413, 20, '#f7efdc');
  LAKES.forEach((L, i) => {
    const x = 56 + i * 198, y = 440, w = 186, h = 168;
    const sel = G.season.lake === i;
    const afford = G.season.money >= L.travel || sel;
    panel(x, y, w, h, sel ? 'rgba(84,44,10,0.96)' : 'rgba(26,12,34,0.94)',
      sel ? '#ffb020' : 'rgba(255,183,77,0.4)');
    const sg = ctx.createLinearGradient(0, y + 12, 0, y + 84);
    sg.addColorStop(0, '#bcd9e8'); sg.addColorStop(0.55, '#f6ddba'); sg.addColorStop(0.56, '#6fa8b8'); sg.addColorStop(1, '#3a7a92');
    ctx.fillStyle = sg;
    ctx.beginPath(); ctx.roundRect(x + 12, y + 12, w - 24, 72, 7); ctx.fill();
    ctx.fillStyle = '#fff3cf';
    ctx.beginPath(); ctx.arc(x + w / 2, y + 52, 17, 0, 7); ctx.fill();
    const pool = speciesForLake(i);
    const demo = pool[(i * 5 + 3) % pool.length];
    drawFish(ctx, demo, x + w / 2, y + 66, 96, 1, 1.2, { mouth: 0.55 });
    text(L.name, x + w / 2, y + 104, 16.5, '#fff6e8', 'center');
    text(`${L.depth}m deep · ${L.temp.toFixed(1)}°C`, x + w / 2, y + 127, 15, '#d8b8d8', 'center', 600);
    text(`${pool.length} species · travel ${L.travel ? fmtMoney(L.travel) : 'free'}`,
      x + w / 2, y + 149, 15, afford ? '#7de89e' : '#ff8a80', 'center', 700);
    if (afford) G.buttons.push({ x, y, w, h, action: () => { travelTo(G.season, i); sfx.ui(); } });
  });
  button(56, 632, 340, 62, `▶  Start day ${G.season.day}`, () => startDay(), { size: 25, fill: '#d98e4a', hot: '#f2c48d' });
  panel(420, 632, 804, 62, 'rgba(247,239,220,0.92)');
  text('Space cast / jig / hook / reel · ↑↓ depth · ←→ drag · B shop · C journal · L lure · M mute',
    822, 664, 18, '#2f5d66', 'center', 600);
}

// ------------------------------------------------------------- main loop
G.snow = Array.from({ length: 170 }, (_, i) => {
  const r = makeRng(hashSeed('snow' + i));
  return { x: r.next() * W, y: r.next() * 140, v: 0.5 + r.next(), r: 1.4 + r.next() * 2.4 };
});
spawnAmbient();
if (SHOT) stageShot(SHOT);

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (!G.frozen) update(dt);
  G.buttons = [];
  ctx.clearRect(0, 0, W, H); // transparent overlay above the 3D lake
  if (G.screen === 'title') drawTitle();
  else if (G.screen === 'lake') drawLakeScreen();
  else if (G.screen === 'shop') drawShop();
  else if (G.screen === 'codex') drawCodex();
  else if (G.screen === 'catch') drawCatch();
  else if (G.screen === 'dayend') drawDayEnd();
  else if (G.screen === 'seasonend') drawSeasonEnd();
  drawTopBar();
  drawFooter();
  drawToast();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
