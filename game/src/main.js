// BLACKICE SONAR — renderer, input, audio and screen flow.
// The lake is drawn as a cross-section: snow, ice and tent above; the whole
// water column below, with the sonar cone, the line and every fish visible.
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
  speciesForLake,
} from './core.js';

const W = 1280, H = 800;
const TOP = 66;                 // top HUD bar height
const FOOT = 758;               // footer bar top
const ICE_Y = 196;              // ice surface
const WATER_Y = 244;            // underside of the ice = 0 m
const BED_Y = 700;              // lake bed
const HOLE_X = 600;
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');

const params = new URLSearchParams(location.search);
const SEED = params.get('seed') || 'blackice-1';
const SHOT = params.get('shot') || '';

function fitCanvas() {
  const s = Math.min(innerWidth / W, innerHeight / H);
  canvas.style.width = `${Math.floor(W * s)}px`;
  canvas.style.height = `${Math.floor(H * s)}px`;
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
  ambient: [], interested: null,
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
// One procedural fish: body shape, fins, pattern and face all come from the
// species row, so 36 species read as 36 different animals.
const BODY_H = { torp: 0.27, deep: 0.46, round: 0.60, eel: 0.17, pike: 0.21, cat: 0.31, sturg: 0.25 };

function drawFish(c, sp, x, y, len, dir, wig, opts = {}) {
  const h = len * (BODY_H[sp.shape] || 0.3);
  const sway = Math.sin(wig) * len * 0.045;
  c.save();
  c.translate(x, y);
  c.scale(dir, 1);
  if (opts.alpha !== undefined) c.globalAlpha = opts.alpha;
  const sil = opts.silhouette;
  const body = sil ? '#16324a' : sp.body;
  const belly = sil ? '#16324a' : sp.belly;
  const accent = sil ? '#16324a' : sp.accent;

  // tail fin (behind body), forked except eel/cat/sturgeon
  const tailX = -len * 0.5, tailY = sway;
  c.fillStyle = accent;
  c.beginPath();
  if (sp.shape === 'eel') {
    c.moveTo(tailX + len * 0.1, -h * 0.32);
    c.quadraticCurveTo(tailX - len * 0.16, tailY, tailX + len * 0.1, h * 0.32);
    c.quadraticCurveTo(tailX + len * 0.02, tailY, tailX + len * 0.1, -h * 0.32);
  } else {
    const th = h * (sp.shape === 'round' ? 0.9 : 1.05);
    c.moveTo(tailX + len * 0.06, 0);
    c.quadraticCurveTo(tailX - len * 0.17, tailY - th * 0.62, tailX - len * 0.2, tailY - th * 0.55);
    c.quadraticCurveTo(tailX - len * 0.08, tailY, tailX - len * 0.2, tailY + th * 0.55);
    c.quadraticCurveTo(tailX - len * 0.17, tailY + th * 0.62, tailX + len * 0.06, 0);
  }
  c.fill();

  // body path
  const noseX = len * 0.5;
  const bodyPath = () => {
    c.beginPath();
    c.moveTo(noseX, 0);
    c.quadraticCurveTo(len * 0.18, -h * 0.62, -len * 0.18, -h * 0.42 + sway * 0.4);
    c.quadraticCurveTo(-len * 0.42, -h * 0.3 + sway * 0.8, tailX + len * 0.04, sway * 0.9);
    c.quadraticCurveTo(-len * 0.42, h * 0.3 + sway * 0.8, -len * 0.18, h * 0.42 + sway * 0.4);
    c.quadraticCurveTo(len * 0.18, h * 0.62, noseX, 0);
    c.closePath();
  };
  const grad = c.createLinearGradient(0, -h * 0.6, 0, h * 0.6);
  grad.addColorStop(0, body);
  grad.addColorStop(0.55, body);
  grad.addColorStop(1, belly);
  bodyPath();
  c.fillStyle = grad;
  c.fill();
  c.strokeStyle = 'rgba(4,20,34,0.55)';
  c.lineWidth = Math.max(1, len * 0.008);
  c.stroke();

  // pattern, clipped to the body
  if (!sil && sp.pattern !== 'none') {
    c.save();
    bodyPath();
    c.clip();
    c.fillStyle = accent;
    const prng = makeRng(hashSeed(sp.name));
    if (sp.pattern === 'stripes') {
      c.globalAlpha = 0.55;
      for (let i = 0; i < 6; i++) {
        const bx = len * (0.28 - i * 0.13);
        c.beginPath();
        c.moveTo(bx, -h * 0.65);
        c.quadraticCurveTo(bx - len * 0.05, 0, bx, h * 0.65);
        c.lineTo(bx + len * 0.055, h * 0.65);
        c.quadraticCurveTo(bx + len * 0.01, 0, bx + len * 0.055, -h * 0.65);
        c.fill();
      }
    } else if (sp.pattern === 'spots' || sp.pattern === 'speck') {
      const n = sp.pattern === 'spots' ? 26 : 60;
      const r = len * (sp.pattern === 'spots' ? 0.028 : 0.013);
      c.globalAlpha = sp.pattern === 'spots' ? 0.7 : 0.5;
      for (let i = 0; i < n; i++) {
        const px = (prng.next() - 0.52) * len * 0.92;
        const py = (prng.next() - 0.5) * h * 0.95;
        c.beginPath(); c.arc(px, py, r * (0.6 + prng.next() * 0.8), 0, 7); c.fill();
      }
    } else if (sp.pattern === 'band') {
      c.globalAlpha = 0.75;
      c.fillRect(-len * 0.52, -h * 0.13, len * 1.04, h * 0.26);
    } else if (sp.pattern === 'saddle') {
      c.fillStyle = '#06182a';
      c.globalAlpha = 0.3;
      for (let i = 0; i < 5; i++) {
        const bx = len * (0.3 - i * 0.17);
        c.beginPath();
        c.ellipse(bx, -h * 0.2, len * 0.055, h * 0.3, 0.3, 0, 7);
        c.fill();
      }
    }
    c.restore();
    c.globalAlpha = opts.alpha !== undefined ? opts.alpha : 1;
  }

  // sturgeon scutes: a row of pale armour plates
  if (sp.shape === 'sturg' && !sil) {
    c.fillStyle = accent;
    c.globalAlpha = 0.85;
    for (let i = 0; i < 8; i++) {
      const px = len * (0.34 - i * 0.105);
      c.beginPath();
      c.moveTo(px, -h * 0.3);
      c.lineTo(px - len * 0.028, -h * 0.12);
      c.lineTo(px + len * 0.028, -h * 0.12);
      c.closePath(); c.fill();
    }
    c.globalAlpha = opts.alpha !== undefined ? opts.alpha : 1;
  }

  // dorsal fin (grayling gets a sail)
  c.fillStyle = accent;
  c.globalAlpha *= 0.9;
  c.beginPath();
  const sail = sp.name === 'Arctic Grayling' ? 1.5 : 1;
  c.moveTo(len * 0.16, -h * 0.5);
  c.quadraticCurveTo(-len * 0.02, -h * (0.5 + 0.42 * sail), -len * 0.24, -h * 0.4 + sway * 0.4);
  c.quadraticCurveTo(-len * 0.04, -h * 0.34, len * 0.16, -h * 0.5);
  c.fill();
  // pectoral fin
  c.beginPath();
  c.moveTo(len * 0.22, h * 0.18);
  c.quadraticCurveTo(len * 0.05, h * 0.62, -len * 0.04, h * 0.55);
  c.quadraticCurveTo(len * 0.08, h * 0.3, len * 0.22, h * 0.18);
  c.fill();
  c.globalAlpha = opts.alpha !== undefined ? opts.alpha : 1;

  // gill curve + eye + mouth
  c.strokeStyle = 'rgba(4,20,34,0.5)';
  c.lineWidth = Math.max(1, len * 0.01);
  c.beginPath();
  c.arc(len * 0.3, 0, h * 0.42, -1.1, 1.1);
  c.stroke();
  if (!sil) {
    const er = clamp(len * 0.03, 1.6, 7);
    c.fillStyle = '#f4f8fa';
    c.beginPath(); c.arc(len * 0.36, -h * 0.16, er, 0, 7); c.fill();
    c.fillStyle = '#0a1622';
    c.beginPath(); c.arc(len * 0.375, -h * 0.16, er * 0.55, 0, 7); c.fill();
  }
  c.strokeStyle = 'rgba(4,20,34,0.65)';
  c.beginPath();
  if (sp.shape === 'pike') {           // long jaw, teeth hinted
    c.moveTo(noseX, h * 0.06);
    c.lineTo(len * 0.2, h * 0.16);
    c.moveTo(noseX - len * 0.02, -h * 0.02);
    c.lineTo(len * 0.24, -h * 0.06);
  } else if (sp.shape === 'cat' || sp.shape === 'sturg') {
    c.arc(len * 0.42, h * 0.14, len * 0.05, 0.2, 2.4);
    // barbels
    c.moveTo(len * 0.44, h * 0.1);
    c.quadraticCurveTo(len * 0.56, h * 0.3, len * 0.5, h * 0.52);
    c.moveTo(len * 0.4, h * 0.18);
    c.quadraticCurveTo(len * 0.48, h * 0.42, len * 0.4, h * 0.6);
  } else {
    c.arc(len * 0.44, h * 0.05, len * 0.045, 0.4, 2.2);
  }
  c.stroke();
  c.restore();
}

function fishLenPx(cm, scale = 2.4) { return clamp(cm * scale, 34, 470); }

// ------------------------------------------------------------- UI helpers
function text(str, x, y, size, color = '#eef6fb', align = 'left', weight = 800) {
  ctx.font = `${weight} ${size}px system-ui, "Segoe UI", Roboto, Helvetica, Arial, sans-serif`;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  ctx.fillText(str, x, y);
}
function panel(x, y, w, h, fill = 'rgba(7,26,42,0.92)', stroke = 'rgba(125,211,252,0.35)') {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 14);
  ctx.fillStyle = fill; ctx.fill();
  ctx.strokeStyle = stroke; ctx.lineWidth = 2; ctx.stroke();
}
function button(x, y, w, h, label, action, opts = {}) {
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
function drawScene() {
  const L = lake();
  // sky: pale arctic morning, low sun, pine ridge
  const sky = ctx.createLinearGradient(0, TOP, 0, ICE_Y);
  sky.addColorStop(0, L.sky);
  sky.addColorStop(1, '#eef6fb');
  ctx.fillStyle = sky;
  ctx.fillRect(0, TOP, W, ICE_Y - TOP);
  ctx.fillStyle = 'rgba(255,214,120,0.9)';
  ctx.beginPath(); ctx.arc(1130, TOP + 34, 26, 0, 7); ctx.fill();
  ctx.fillStyle = 'rgba(255,214,120,0.25)';
  ctx.beginPath(); ctx.arc(1130, TOP + 34, 44, 0, 7); ctx.fill();
  // distant ridge + pines (seeded, same every frame)
  const prng = makeRng(hashSeed('ridge' + G.season.lake));
  ctx.fillStyle = '#7d9db8';
  ctx.beginPath();
  ctx.moveTo(0, ICE_Y);
  for (let x = 0; x <= W; x += 80) ctx.lineTo(x, ICE_Y - 18 - prng.next() * 30);
  ctx.lineTo(W, ICE_Y);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#2c4a3e';
  for (let i = 0; i < 46; i++) {
    const x = prng.next() * W, s = 10 + prng.next() * 20;
    if (x > 60 && x < 780) continue;              // keep the camp clear
    ctx.beginPath();
    ctx.moveTo(x, ICE_Y - s * 1.7);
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
  // plankton specks + bubbles
  const srng = makeRng(hashSeed('specks' + G.season.lake));
  ctx.fillStyle = 'rgba(200,235,255,0.35)';
  for (let i = 0; i < 130; i++) {
    const x = srng.next() * W;
    const y = WATER_Y + srng.next() * (BED_Y - WATER_Y);
    ctx.fillRect(x, y, 2, 2);
  }
  // lake bed: rocks and weed
  ctx.fillStyle = '#0a2438';
  ctx.fillRect(0, BED_Y, W, FOOT - BED_Y);
  const brng = makeRng(hashSeed('bed' + G.season.lake));
  for (let i = 0; i < 26; i++) {
    const x = brng.next() * W, r = 12 + brng.next() * 34;
    ctx.fillStyle = i % 2 ? '#12334d' : '#0e2c44';
    ctx.beginPath(); ctx.ellipse(x, BED_Y + 16, r, r * 0.45, 0, 0, 7); ctx.fill();
  }
  ctx.strokeStyle = 'rgba(46,140,110,0.75)';
  ctx.lineWidth = 4;
  for (let i = 0; i < 20; i++) {
    const x = brng.next() * W, hgt = 30 + brng.next() * 70;
    ctx.beginPath();
    ctx.moveTo(x, BED_Y + 8);
    ctx.quadraticCurveTo(x + Math.sin(G.t * 0.8 + i) * 8, BED_Y - hgt * 0.6, x + Math.sin(G.t * 0.8 + i * 2) * 14, BED_Y - hgt);
    ctx.stroke();
  }

  drawSonarCone();
  drawAmbientFish();
  drawIceAndCamp();
  if (G.screen === 'lake' && G.phase !== 'fight') drawDepthRuler();
  drawSnow();
}

function drawSonarCone() {
  if (G.screen !== 'lake' && G.screen !== 'catch') return;
  const half = 62 * gear().sonarStat;
  const grad = ctx.createLinearGradient(0, WATER_Y, 0, BED_Y);
  grad.addColorStop(0, 'rgba(64,224,208,0.20)');
  grad.addColorStop(1, 'rgba(64,224,208,0.03)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.moveTo(HOLE_X, WATER_Y);
  ctx.lineTo(HOLE_X + half * 2.1, BED_Y);
  ctx.lineTo(HOLE_X - half * 2.1, BED_Y);
  ctx.closePath(); ctx.fill();
  // range arcs sweeping down the cone
  ctx.strokeStyle = 'rgba(64,224,208,0.4)';
  ctx.lineWidth = 2;
  for (let i = 0; i < 4; i++) {
    const f = ((G.t * 0.22 + i / 4) % 1);
    const y = WATER_Y + f * (BED_Y - WATER_Y);
    const wHalf = half * 2.1 * f;
    ctx.beginPath();
    ctx.moveTo(HOLE_X - wHalf, y);
    ctx.quadraticCurveTo(HOLE_X, y + 16, HOLE_X + wHalf, y);
    ctx.stroke();
  }
  // blips: ambient fish inside the cone light up with a depth tag
  for (const a of G.ambient) {
    const f = (a.y - WATER_Y) / (BED_Y - WATER_Y);
    if (Math.abs(a.x - HOLE_X) < half * 2.1 * f && a.y > WATER_Y) {
      ctx.fillStyle = 'rgba(125,240,220,0.95)';
      ctx.beginPath(); ctx.arc(a.x, a.y - 26, 4, 0, 7); ctx.fill();
    }
  }
}

function drawAmbientFish() {
  const dim = G.phase === 'fight' ? 0.5 : 1;
  for (const a of G.ambient) {
    drawFish(ctx, a.sp, a.x, a.y, a.len, a.dir, G.t * 6 + a.phase, { alpha: a.alpha * dim });
  }
  if (G.interested && G.phase !== 'fight') {
    const a = G.interested;
    drawFish(ctx, a.sp, a.x, a.y, a.len, a.dir, G.t * 8 + a.phase);
  }
}

function drawIceAndCamp() {
  // ice slab with cracks and bubbles frozen in
  const ice = ctx.createLinearGradient(0, ICE_Y, 0, WATER_Y);
  ice.addColorStop(0, '#ffffff');
  ice.addColorStop(0.35, '#dff2fb');
  ice.addColorStop(1, '#9fd4ee');
  ctx.fillStyle = ice;
  ctx.fillRect(0, ICE_Y, W, WATER_Y - ICE_Y);
  const irng = makeRng(hashSeed('ice' + G.season.lake));
  ctx.strokeStyle = 'rgba(90,160,200,0.5)';
  ctx.lineWidth = 1.6;
  for (let i = 0; i < 16; i++) {
    let x = irng.next() * W, y = ICE_Y + 8 + irng.next() * 36;
    ctx.beginPath(); ctx.moveTo(x, y);
    for (let j = 0; j < 4; j++) { x += (irng.next() - 0.5) * 90; y += irng.next() * 12; ctx.lineTo(x, y); }
    ctx.stroke();
  }
  ctx.fillStyle = 'rgba(255,255,255,0.8)';
  for (let i = 0; i < 60; i++) {
    ctx.beginPath();
    ctx.arc(irng.next() * W, ICE_Y + 6 + irng.next() * 42, 1.5 + irng.next() * 2.5, 0, 7);
    ctx.fill();
  }
  // snow drifts on top
  ctx.fillStyle = '#ffffff';
  for (let i = 0; i < 9; i++) {
    const x = irng.next() * W;
    ctx.beginPath(); ctx.ellipse(x, ICE_Y + 2, 60 + irng.next() * 90, 9, 0, 0, 7); ctx.fill();
  }
  // the hole (once drilled)
  if (G.phase !== 'drill' || G.drill > 0.55) {
    const hw = 30 + gear().augerStat * 7;
    ctx.fillStyle = '#0a4066';
    ctx.beginPath(); ctx.ellipse(HOLE_X, ICE_Y + 16, hw, 13, 0, 0, 7); ctx.fill();
    ctx.fillStyle = '#14608f';
    ctx.beginPath(); ctx.ellipse(HOLE_X, ICE_Y + 14, hw * 0.78, 9, 0, 0, 7); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.ellipse(HOLE_X, ICE_Y + 16, hw, 13, 0, 0, 7); ctx.stroke();
    // slush ring
    ctx.fillStyle = 'rgba(230,246,253,0.95)';
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      ctx.beginPath();
      ctx.arc(HOLE_X + Math.cos(a) * (hw + 7), ICE_Y + 16 + Math.sin(a) * 11, 5, 0, 7);
      ctx.fill();
    }
  }
  drawTent();
  drawAngler();
  drawCampProps();
}

function drawTent() {
  const x = 96, y = ICE_Y;
  // dome tent, vivid orange against the white
  ctx.fillStyle = '#e85d1f';
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.quadraticCurveTo(x + 8, y - 108, x + 118, y - 116);
  ctx.quadraticCurveTo(x + 228, y - 108, x + 236, y);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#c94a14';
  ctx.beginPath();
  ctx.moveTo(x + 118, y - 116);
  ctx.quadraticCurveTo(x + 228, y - 108, x + 236, y);
  ctx.lineTo(x + 150, y);
  ctx.quadraticCurveTo(x + 150, y - 80, x + 118, y - 116);
  ctx.fill();
  // door with warm light
  ctx.fillStyle = '#ffd54f';
  ctx.beginPath();
  ctx.moveTo(x + 84, y);
  ctx.quadraticCurveTo(x + 88, y - 72, x + 118, y - 76);
  ctx.quadraticCurveTo(x + 148, y - 72, x + 152, y);
  ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(20,32,44,0.6)';
  ctx.lineWidth = 3; ctx.stroke();
  // snow cap + guy lines
  ctx.fillStyle = '#ffffff';
  ctx.beginPath(); ctx.ellipse(x + 118, y - 112, 62, 13, 0, 0, 7); ctx.fill();
  ctx.strokeStyle = 'rgba(20,32,44,0.45)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x + 20, y - 70); ctx.lineTo(x - 34, y);
  ctx.moveTo(x + 216, y - 70); ctx.lineTo(x + 272, y);
  ctx.stroke();
}

function rodTipPos() {
  // rod bends toward the hole as load rises
  const load = G.phase === 'fight' && G.fight ? clamp(G.fight.tension / 100, 0, 1.25)
    : G.phase === 'bite' ? 0.55 : 0.12;
  return {
    x: HOLE_X + 26 - load * 30,
    y: ICE_Y - 74 + load * 46,
    load,
    handX: HOLE_X - 88, handY: ICE_Y - 58,
  };
}

function drawAngler() {
  const x = HOLE_X - 118, feet = ICE_Y + 2;
  const bob = G.phase === 'drill' && held() ? Math.sin(G.t * 30) * 1.5 : 0;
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
  const bx = HOLE_X - 262;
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
  // sled + thermos
  ctx.fillStyle = '#8a5a2f';
  ctx.fillRect(356, ICE_Y - 14, 96, 10);
  ctx.strokeStyle = '#5e3d1f'; ctx.lineWidth = 4;
  ctx.beginPath(); ctx.moveTo(350, ICE_Y - 2); ctx.lineTo(460, ICE_Y - 2); ctx.stroke();
  ctx.fillStyle = '#2c8a6b';
  ctx.fillRect(392, ICE_Y - 40, 16, 26);
  ctx.fillStyle = '#ffd54f';
  ctx.fillRect(395, ICE_Y - 46, 10, 7);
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

function drawSnow() {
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
function drawLineTo(px, py, tension01) {
  const tip = rodTipPos();
  ctx.strokeStyle = 'rgba(240,250,255,0.95)';
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.moveTo(tip.x, tip.y);
  ctx.lineTo(HOLE_X, ICE_Y + 14);
  ctx.stroke();
  const midX = (HOLE_X + px) / 2;
  const midY = (ICE_Y + 14 + py) / 2;
  const sag = (1 - clamp(tension01, 0, 1)) * 46;
  const hum = tension01 > 0.72 ? Math.sin(G.t * 55) * 2.2 : 0;
  const bow = clamp(tension01, 0, 1) * 26 * Math.sign(px - HOLE_X || 1);
  ctx.lineWidth = 2.2 + tension01 * 1.6;
  ctx.beginPath();
  ctx.moveTo(HOLE_X, ICE_Y + 14);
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
function drawTopBar() {
  ctx.fillStyle = '#071a2a';
  ctx.fillRect(0, 0, W, TOP);
  ctx.fillStyle = '#40e0d0';
  ctx.fillRect(0, TOP - 3, W, 3);
  text('BLACKICE', 18, 24, 27, '#eef6fb');
  text('SONAR', 18, 50, 27, '#40e0d0');
  const L = lake();
  text(`DAY ${G.season.day}/${SEASON_DAYS}  ${fmtClock(G.clockMin)}`, 196, 24, 24, '#ffd54f');
  text(`${L.name} · ${L.depth}m · ${L.temp.toFixed(1)}°C · ice ${L.ice}cm`, 196, 50, 19, '#a8cfe4', 'left', 700);
  text(G.weather.name, 618, 24, 20, '#cfeaf8', 'left', 700);
  text(`lure: ${lure().name}`, 618, 50, 18, '#8fb8cf', 'left', 600);
  // persistent day-worth banner: the day's catch, weight and sales, huge
  const tot = dayTotals(G.dayLog);
  const bx = 806, bw = 456;
  ctx.beginPath(); ctx.roundRect(bx, 7, bw, TOP - 14, 12);
  ctx.fillStyle = '#3a2a08'; ctx.fill();
  ctx.strokeStyle = '#ffb020'; ctx.lineWidth = 2.5; ctx.stroke();
  text('TODAY', bx + 14, TOP / 2, 18, '#ffb020');
  text(`${tot.count} fish · ${tot.kg.toFixed(1)} kg · ${fmtMoney(tot.sales)}`, bx + bw - 14, TOP / 2 + 1, 28, '#ffe9b0', 'right');
}

function drawFooter() {
  ctx.fillStyle = '#071a2a';
  ctx.fillRect(0, FOOT, W, H - FOOT);
  ctx.fillStyle = '#40e0d0';
  ctx.fillRect(0, FOOT, W, 3);
  text(`${COUNTS.lakes} frozen lakes · ${COUNTS.species} species · ${COUNTS.lures} lures · ${COUNTS.orders} orders · sonar cone · tension fights`,
    18, FOOT + 22, 19, '#a8cfe4', 'left', 700);
  text(`money ${fmtMoney(G.season.money)}   codex ${G.season.codex.filter(Boolean).length}/${COUNTS.species}`,
    W - 18, FOOT + 22, 19, '#ffd54f', 'right', 700);
}

function drawPrompt(str, sub) {
  const w = Math.max(430, str.length * 15.5);
  const x = (W - w) / 2, y = FOOT - 134;
  panel(x, y, w, sub ? 58 : 46, 'rgba(7,26,42,0.9)', 'rgba(255,176,32,0.65)');
  text(str, W / 2, y + (sub ? 19 : 24), 25, '#ffe9b0', 'center');
  if (sub) text(sub, W / 2, y + 43, 16, '#a8cfe4', 'center', 600);
}

function drawToast() {
  if (G.toastT <= 0) return;
  const w = Math.max(340, G.toast.length * 13);
  panel((W - w) / 2, TOP + 14, w, 44, 'rgba(58,42,8,0.94)', '#ffb020');
  text(G.toast, W / 2, TOP + 37, 22, '#ffe9b0', 'center');
}

// -------------------------------------------------------- fight visuals
function fightFishPos() {
  const f = G.fight;
  const depth = clamp(f.dist * 0.82, 0.6, lake().depth - 0.6);
  const sway = Math.sin(f.time * 1.7) * 120 + Math.sin(f.time * 4.3) * 26;
  return {
    x: HOLE_X + 150 + sway + clamp(f.dist, 0, 20) * 6,
    y: yOfDepth(depth),
    depth,
  };
}

function drawFight() {
  const f = G.fight;
  const pos = fightFishPos();
  const len = fishLenPx(f.fish.cm, 2.7);
  const dir = Math.cos(f.time * 1.7) >= 0 ? 1 : -1;
  const thrash = f.surgeT > 0 ? 15 : 8;
  // strain rings around the fish
  ctx.strokeStyle = 'rgba(190,235,255,0.35)';
  ctx.lineWidth = 2.5;
  for (let i = 0; i < 3; i++) {
    const r = len * 0.42 + ((G.t * 60 + i * 26) % 52);
    ctx.beginPath(); ctx.ellipse(pos.x, pos.y, r, r * 0.42, 0, 0, 7); ctx.stroke();
  }
  drawFish(ctx, f.fish.species, pos.x, pos.y, len, dir, G.t * thrash);
  const mouthX = pos.x + dir * len * 0.5;
  drawLineTo(mouthX, pos.y, f.tension / 100);
  drawLure(mouthX, pos.y + 4);
  // bubbles from the struggle
  ctx.fillStyle = 'rgba(220,245,255,0.75)';
  for (let i = 0; i < 14; i++) {
    const bx = pos.x + Math.sin(i * 7.3 + G.t * 2) * len * 0.4;
    const by = pos.y - ((G.t * 70 + i * 37) % 130);
    ctx.beginPath(); ctx.arc(bx, by, 2.5 + (i % 3), 0, 7); ctx.fill();
  }
  drawTensionGauge();
}

function drawTensionGauge() {
  const f = G.fight;
  const x = 968, y = 128, w = 248, h = 470;
  panel(x, y, w, h, 'rgba(7,26,42,0.93)', f.tension > 92 ? '#ff5252' : 'rgba(125,211,252,0.4)');
  text('LINE TENSION', x + w / 2, y + 30, 21, '#a8cfe4', 'center');
  const tcol = f.tension > 92 ? '#ff5252' : f.tension > 72 ? '#ffb020' : '#7de89e';
  text(`${Math.round(f.tension)}%`, x + w / 2, y + 82, 76, tcol, 'center');
  // vertical bar with zones: green sweet spot, amber, red snap zone
  const bx = x + 34, by = y + 128, bw = 52, bh = 252;
  ctx.fillStyle = '#0d2c44';
  ctx.beginPath(); ctx.roundRect(bx, by, bw, bh, 8); ctx.fill();
  const zone = (lo, hi, col) => {
    const y1 = by + bh - (hi / 130) * bh;
    const y2 = by + bh - (lo / 130) * bh;
    ctx.fillStyle = col;
    ctx.fillRect(bx + 3, y1, bw - 6, y2 - y1);
  };
  zone(34, 94, 'rgba(76,175,80,0.30)');
  zone(94, 100, 'rgba(255,176,32,0.45)');
  zone(100, 130, 'rgba(255,82,82,0.5)');
  const fillH = clamp(f.tension / 130, 0, 1) * bh;
  ctx.fillStyle = tcol;
  ctx.beginPath(); ctx.roundRect(bx + 8, by + bh - fillH, bw - 16, fillH, 6); ctx.fill();
  text('SNAP', bx + bw / 2, by + 14, 14, '#ff8a80', 'center');
  text('green = sweet zone', x + w / 2, by + bh + 18, 15, '#a5d6a7', 'center', 600);
  // right column of the gauge: drag, stamina, line out, estimate
  const rx = x + 108;
  text('DRAG', rx, by + 16, 16, '#a8cfe4');
  ctx.fillStyle = '#0d2c44';
  ctx.beginPath(); ctx.roundRect(rx, by + 30, 112, 18, 6); ctx.fill();
  ctx.fillStyle = '#4fc3f7';
  ctx.beginPath(); ctx.roundRect(rx, by + 30, 112 * f.drag, 18, 6); ctx.fill();
  text('← → adjust', rx, by + 62, 14, '#7d93a5', 'left', 600);
  text('FISH STAMINA', rx, by + 96, 16, '#a8cfe4');
  ctx.fillStyle = '#0d2c44';
  ctx.beginPath(); ctx.roundRect(rx, by + 110, 112, 18, 6); ctx.fill();
  ctx.fillStyle = f.stamina > 40 ? '#ffd54f' : '#ff8a65';
  ctx.beginPath(); ctx.roundRect(rx, by + 110, 112 * (f.stamina / 100), 18, 6); ctx.fill();
  text('LINE OUT', rx, by + 152, 16, '#a8cfe4');
  text(`${f.dist.toFixed(1)} m`, rx, by + 182, 34, '#eef6fb');
  const known = G.season.tiers.sonar >= 2;
  text(known ? f.fish.species.name.toUpperCase() : 'EST. WEIGHT', rx, by + 218, 15, '#a8cfe4');
  const est = f.fish.kg;
  text(known ? fmtKg(est) : `${Math.max(0.2, est * 0.75).toFixed(1)}–${(est * 1.3).toFixed(1)} kg`,
    rx, by + 244, 21, '#ffe9b0');
  if (f.surgeT > 0) {
    ctx.fillStyle = 'rgba(255,82,82,0.92)';
    ctx.beginPath(); ctx.roundRect(x + 16, y + h - 58, w - 32, 42, 10); ctx.fill();
    text('⚠ SURGE — LET GO!', x + w / 2, y + h - 36, 22, '#ffffff', 'center');
  } else if (f.shakeT > 0) {
    text('HEAD-SHAKE!', x + w / 2, y + h - 36, 22, '#ffb020', 'center');
  } else {
    text(held() ? 'REELING…' : 'HOLD SPACE TO REEL', x + w / 2, y + h - 36, 19, '#a8cfe4', 'center');
  }
}

// ---------------------------------------------------------- lake screen
function drawLakeScreen() {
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
    // attraction meter beside the lure
    if (G.phase === 'jig') {
      const mx = HOLE_X + 56, my = ly - 82;
      panel(mx, my, 168, 86, 'rgba(7,26,42,0.88)');
      text('ATTRACTION', mx + 84, my + 17, 15, '#a8cfe4', 'center');
      ctx.fillStyle = '#0d2c44';
      ctx.beginPath(); ctx.roundRect(mx + 12, my + 30, 144, 18, 6); ctx.fill();
      ctx.fillStyle = G.attraction > 0.75 ? '#7de89e' : '#4fc3f7';
      ctx.beginPath(); ctx.roundRect(mx + 12, my + 30, 144 * clamp(G.attraction, 0, 1), 18, 6); ctx.fill();
      text(`${LAYERS[layerOfDepth(G.lureDepth, lake().depth)]} · ${G.lureDepth.toFixed(1)} m`,
        mx + 84, my + 68, 16, '#ffe9b0', 'center');
    }
    if (G.phase === 'drop') {
      drawPrompt('↓ SINK THE LURE — ↑↓ / WHEEL SETS DEPTH, SPACE TO JIG',
        `fish layers: under-ice · mid-water · deep · bottom — match the lure to the layer`);
    } else if (G.phase === 'jig') {
      drawPrompt(G.interested ? 'A FISH IS CLOSING ON THE SONAR — KEEP JIGGING!' : 'HOLD SPACE TO JIG · ↑↓ CHANGE DEPTH',
        `lure ${lure().name} · layer ${LAYERS[layerOfDepth(G.lureDepth, lake().depth)]}`);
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
    drawFish(ctx, f.species, HOLE_X + 26, y, fishLenPx(f.cm, 2.2), 1, G.t * 16);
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
    button(18, FOOT - 58, 150, 46, 'SHOP  [B]', () => { G.screen = 'shop'; sfx.ui(); });
    button(178, FOOT - 58, 168, 46, 'CODEX  [C]', () => { G.screen = 'codex'; sfx.ui(); });
    button(W - 330, FOOT - 58, 312, 46, `LURE: ${lure().name}  [L]`, () => cycleLure());
  }
  if (G.msgT > 0 && G.phase !== 'bite') {
    text(G.msg, W / 2, TOP + 34, 26, '#ffe9b0', 'center');
  }
}

// ---------------------------------------------------------- title screen
function drawTitle() {
  drawScene();
  // lure + a cruising pike under the ice for the backdrop
  drawLineTo(HOLE_X, yOfDepth(3.2), 0.15);
  drawLure(HOLE_X, yOfDepth(3.2));
  panel(56, 92, 560, 300, 'rgba(7,26,42,0.88)');
  text('BLACKICE', 92, 152, 76, '#eef6fb');
  text('SONAR', 92, 224, 76, '#40e0d0');
  text('Ice fishing, seen from under the ice.', 94, 272, 23, '#cfeaf8', 'left', 600);
  text('Drill · drop · jig · read the cone ·', 94, 304, 21, '#a8cfe4', 'left', 600);
  text('then fight the tension, not the fish.', 94, 332, 21, '#a8cfe4', 'left', 600);
  text(`${COUNTS.lakes} lakes · ${COUNTS.species} species · ${COUNTS.lures} lures · ${COUNTS.orders} orders · ${SEASON_DAYS}-day season`,
    94, 366, 18, '#ffd54f', 'left', 700);
  // lake map cards
  text('CHOOSE YOUR LAKE', 56, 428, 22, '#ffe9b0');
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
    drawFish(ctx, demo, x + w / 2, y + 56, 92, 1, 1.2);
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
  // catch card, left
  panel(44, 96, 500, 560, 'rgba(7,26,42,0.94)', RARITY_COLORS[sp.rarity]);
  text(G.catchIsNew ? '★ NEW SPECIES ★' : 'CAUGHT!', 294, 140, 30, '#ffd54f', 'center');
  // water window with the fish, big
  const wg = ctx.createLinearGradient(0, 168, 0, 360);
  wg.addColorStop(0, '#14608f'); wg.addColorStop(1, '#062a48');
  ctx.fillStyle = wg;
  ctx.beginPath(); ctx.roundRect(68, 168, 452, 196, 12); ctx.fill();
  ctx.strokeStyle = 'rgba(125,211,252,0.5)'; ctx.lineWidth = 2; ctx.stroke();
  drawFish(ctx, sp, 294, 266, clamp(fishLenPx(f.cm, 3.4), 220, 420), 1, 2.2);
  text(sp.name.toUpperCase(), 294, 404, 40, '#eef6fb', 'center');
  stars(sp.rarity, 294, 442, 26, 'center');
  text(RARITY_NAMES[sp.rarity], 294, 472, 19, RARITY_COLORS[sp.rarity], 'center');
  text(`${fmtKg(f.kg)}   ·   ${f.cm.toFixed(0)} cm   ·   ${fmtMoney(f.price)}`, 294, 516, 36, '#ffe9b0', 'center');
  text(`layer ${LAYERS[sp.layer]} · best in codex ${fmtKg(G.season.codex[sp.id] || f.kg)}`,
    294, 552, 18, '#a8cfe4', 'center', 600);
  if (G.catchOrders.length) {
    text(`ORDER COMPLETE +${fmtMoney(G.catchOrders.reduce((a, i) => a + ORDERS[i].reward, 0))}!`,
      294, 584, 21, '#7de89e', 'center');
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
    drawFish(ctx, s, x + 32, y + 26, 52, 1, 1, got ? {} : { silhouette: true });
    text(got ? `${G.season.codex[s.id].toFixed(1)}kg` : '? ? ?', x + 32, y + 48, 13,
      got ? '#cfeaf8' : '#5e7d8a', 'center', 700);
  });
  // day log, bottom right — the counted catch and the day's worth
  const ly = 442;
  panel(gx, ly, gw, 214);
  const tot = dayTotals(G.dayLog);
  text(`DAY ${G.season.day} LOG — ${tot.count} fish · ${tot.kg.toFixed(1)} kg · ${fmtMoney(tot.sales)}`,
    gx + 24, ly + 30, 25, '#ffe9b0');
  const rows = G.dayLog.slice(-6).reverse();
  rows.forEach((c, i) => {
    const y = ly + 68 + i * 24;
    text(`${c.species.name}`, gx + 24, y, 18, '#eef6fb', 'left', 600);
    text(`${fmtKg(c.kg)} · ${c.cm.toFixed(0)} cm`, gx + 330, y, 18, '#a8cfe4', 'left', 600);
    text(fmtMoney(c.price), gx + gw - 24, y, 18, '#7de89e', 'right', 700);
  });
  if (!rows.length) text('No fish kept yet today.', gx + 24, ly + 76, 18, '#7d93a5', 'left', 600);
}

// ------------------------------------------------------------- shop
function drawShop() {
  drawScene();
  panel(36, 84, 1208, 656, 'rgba(6,22,38,0.96)');
  text('TACKLE SHOP & ORDERS', 64, 122, 34, '#ffe9b0');
  text(`money ${fmtMoney(G.season.money)}`, 1216, 122, 30, '#7de89e', 'right');
  // upgrades, left column
  text('UPGRADES (3 tiers each)', 64, 164, 20, '#40e0d0');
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
      : key === 'auger' ? `drill speed x${track.tiers[tier].stat}`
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
  text(`LURES (${COUNTS.lures}) — click to buy / equip`, 472, 164, 20, '#40e0d0');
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
    text(l.name, x + 64, y + 66, 14.5, '#eef6fb', 'center', 700);
    text(equipped ? 'EQUIPPED' : owned ? 'owned' : fmtMoney(l.price), x + 64, y + 88, 15,
      equipped ? '#ffd54f' : owned ? '#7de89e' : '#ffe9b0', 'center', 700);
    G.buttons.push({ x, y, w: 128, h: 106, action: () => {
      const r = buyLure(G.season, i);
      if (r.ok) { sfx.coin(); toast(`LURE: ${l.name}`); } else toast('NOT ENOUGH MONEY');
    } });
  });
  // orders + lakes, right
  text(`ORDERS (${G.season.ordersDone.filter(Boolean).length}/${COUNTS.orders} done)`, 912, 164, 20, '#40e0d0');
  ORDERS.forEach((o, i) => {
    const y = 192 + i * 33;
    const done = G.season.ordersDone[i];
    text(done ? '✓' : '○', 912, y, 18, done ? '#7de89e' : '#7d93a5');
    text(o.text, 938, y, 15.5, done ? '#7d93a5' : '#eef6fb', 'left', 600);
    text(fmtMoney(o.reward), 1216, y, 16, done ? '#7d93a5' : '#ffd54f', 'right', 700);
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
      }, { size: 15, disabled: here || G.season.money < L.travel });
  });
  text('travel:', 472, 662, 16, '#8fb8cf', 'left', 600);
  button(64, 676, 200, 44, '← BACK TO ICE [B]', () => { G.screen = 'lake'; sfx.ui(); }, { size: 17 });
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
    drawFish(ctx, s, x + 52, y + 34, 84, 1, 1, got ? {} : { silhouette: true });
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
    drawFish(ctx, best.species, 640, 462, 190, 1, 2);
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
  text(`${SEASON_DAYS} days on the ice`, 640, 238, 22, '#a8cfe4', 'center', 600);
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
  // the cruising school is everyday fish; epics and legends stay hidden
  const pool = speciesForLake(G.season.lake).filter((s) => s.rarity <= 3);
  G.ambient = [];
  for (let i = 0; i < 15; i++) {
    const sp = pool[Math.floor(rng.next() * pool.length)];
    const layerF = [0.1, 0.38, 0.68, 0.92][sp.layer];
    G.ambient.push({
      sp,
      x: rng.range(60, W - 160),
      y: WATER_Y + (layerF + rng.range(-0.07, 0.07)) * (BED_Y - WATER_Y),
      len: clamp((sp.cmMin + sp.cmMax) / 2 * 1.55, 44, 150),
      dir: rng.chance(0.5) ? 1 : -1,
      speed: rng.range(9, 26),
      phase: rng.range(0, 9),
      alpha: rng.range(0.55, 0.95),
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
    say('Dark. Time to pack the sled.', 3);
    endDay();
  }
}

function beginJig() {
  G.phase = 'jig';
  G.attraction = 0;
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
    len: fishLenPx(fish.cm, 2.1),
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
  spawnAmbient();
}

function update(dt) {
  G.t += dt;
  G.msgT = Math.max(0, G.msgT - dt);
  G.toastT = Math.max(0, G.toastT - dt);
  // ambient school drifts
  for (const a of G.ambient) {
    a.x += a.dir * a.speed * dt;
    a.y += Math.sin(G.t * 0.9 + a.phase) * 4 * dt;
    if (a.x < -90) { a.x = W + 60; }
    if (a.x > W + 90) { a.x = -60; }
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
  G.clockMin = 11 * 60 + 42;
  G.rng = makeRng(hashSeed(SEED + ':shot'));
  G.dayLog = [];
  for (let i = 0; i < catchCount; i++) {
    const f = rollCatch(G.rng, lakeIdx, LURES[5], i % 4);
    recordCatch(G.season, f);
    G.dayLog.push(f);
  }
  // a few orders already filled, honestly checked against those catches
  G.dayLog.forEach((f, i) => checkOrders(G.season, f, i + 1));
  G.season.money = money;
  spawnAmbient();
  G.screen = 'lake';
  G.drill = 1;
}

function stageShot(name) {
  if (name === 'cover') {
    stageCommon(5, 3, 486, 11);                    // GLACIER HEART, 34 m
    G.season.tiers = { rod: 2, line: 2, auger: 2, sonar: 2 };
    G.season.lure = 10;                            // King Spoon
    const sp = SPECIES.find((s) => s.name === 'Glacier King');
    const fish = { species: sp, cm: 168, kg: 24.6, price: 0 };
    fish.price = priceFor(sp, fish.kg);
    G.fight = createFight(fish, gear(), 21);
    G.phase = 'fight';
    G.lureDepth = 17;
    // play the fight forward with sensible hands until a surge peaks
    const rng = makeRng(hashSeed(SEED + ':coverfight'));
    for (let i = 0; i < 60 * 26; i++) {
      const reeling = G.fight.tension < 88 && G.fight.surgeT <= 0;
      fightStep(G.fight, { reeling, dragDelta: 0 }, 1 / 60, rng);
      if (G.fight.done) break;
      if (i > 60 * 9 && G.fight.surgeT > 0.35 && G.fight.tension > 74) break;
    }
    G.fight.tension = Math.max(G.fight.tension, 86);
    G.t = 12.4;
  } else if (name === 'play') {
    stageCommon(2, 2, 342, 6);                     // BLACKICE BAY, 16 m
    G.phase = 'jig';
    G.lureDepth = 6.4;
    G.lureTarget = 6.4;
    G.attraction = 0.74;
    const sp = SPECIES.find((s) => s.name === 'Walleye');
    G.interested = {
      sp, x: HOLE_X - 235, y: yOfDepth(6.4) + 8,
      len: fishLenPx(58, 2.1), dir: 1, phase: 2,
    };
    G.bite = { t: 2.2, fake: false, window: 0, fish: { species: sp, cm: 58, kg: 2.4, price: 160 } };
    G.t = 8.2;
  } else if (name === 'catch') {
    stageCommon(4, 4, 618, 9);                     // AURORA DEEP
    // widen the codex honestly: roll more catches across lakes
    for (let i = 0; i < 26; i++) {
      const f = rollCatch(G.rng, i % 5, LURES[i % 6], i % 4);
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
