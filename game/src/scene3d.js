// STILLWATER SONAR — hand-written WebGL low-poly lake scene (v4).
// No libraries: a tiny flat-shaded triangle renderer with fog, built for a
// soft pastel morning lake — pier, angler, pines, lily pads and a fish that
// breaches during fights. The 2D canvas above it carries all UI panels.
// If WebGL is unavailable createScene3D returns null and the caller falls
// back to the 2D scene, so the game still runs everywhere.

// ------------------------------------------------------------------ maths
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const lerp = (a, b, t) => a + (b - a) * t;

function hexRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}
function shade(hex, k) {
  const c = hexRgb(hex);
  return [clamp(c[0] * k, 0, 1), clamp(c[1] * k, 0, 1), clamp(c[2] * k, 0, 1)];
}
function mixHex(a, b, t) {
  const ca = hexRgb(a), cb = hexRgb(b);
  return [lerp(ca[0], cb[0], t), lerp(ca[1], cb[1], t), lerp(ca[2], cb[2], t)];
}
// deterministic rng so the lake looks the same every load
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// 4x4 matrices, column-major like WebGL expects
function mIdent() { return [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]; }
function mMul(a, b) {
  const o = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++)
    for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return o;
}
function mTrans(x, y, z) { const m = mIdent(); m[12] = x; m[13] = y; m[14] = z; return m; }
function mScale(x, y, z) { const m = mIdent(); m[0] = x; m[5] = y; m[10] = z; return m; }
function mRotX(a) { const c = Math.cos(a), s = Math.sin(a); return [1,0,0,0, 0,c,s,0, 0,-s,c,0, 0,0,0,1]; }
function mRotY(a) { const c = Math.cos(a), s = Math.sin(a); return [c,0,-s,0, 0,1,0,0, s,0,c,0, 0,0,0,1]; }
function mRotZ(a) { const c = Math.cos(a), s = Math.sin(a); return [c,s,0,0, -s,c,0,0, 0,0,1,0, 0,0,0,1]; }
function mPersp(fov, aspect, near, far) {
  const f = 1 / Math.tan(fov / 2), nf = 1 / (near - far);
  return [f / aspect,0,0,0, 0,f,0,0, 0,0,(far + near) * nf,-1, 0,0,2 * far * near * nf,0];
}
function mLook(eye, at, up) {
  let zx = eye[0] - at[0], zy = eye[1] - at[1], zz = eye[2] - at[2];
  let l = Math.hypot(zx, zy, zz); zx /= l; zy /= l; zz /= l;
  let xx = up[1] * zz - up[2] * zy, xy = up[2] * zx - up[0] * zz, xz = up[0] * zy - up[1] * zx;
  l = Math.hypot(xx, xy, xz) || 1; xx /= l; xy /= l; xz /= l;
  const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
  return [xx, yx, zx, 0, xy, yy, zy, 0, xz, yz, zz, 0,
    -(xx * eye[0] + xy * eye[1] + xz * eye[2]),
    -(yx * eye[0] + yy * eye[1] + yz * eye[2]),
    -(zx * eye[0] + zy * eye[1] + zz * eye[2]), 1];
}
function xform(m, p) {
  return [
    m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
    m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
    m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14],
  ];
}

// ------------------------------------------------------- geometry builder
// Collects flat-shaded triangles: position(3) normal(3) colour(4) wave(1).
class Builder {
  constructor() { this.v = []; this.m = mIdent(); this.stack = []; }
  push() { this.stack.push(this.m); }
  pop() { this.m = this.stack.pop(); }
  apply(m) { this.m = mMul(this.m, m); }
  tri(a, b, c, col, alpha = 1, wave = 0) {
    const A = xform(this.m, a), B = xform(this.m, b), C = xform(this.m, c);
    const ux = B[0] - A[0], uy = B[1] - A[1], uz = B[2] - A[2];
    const vx = C[0] - A[0], vy = C[1] - A[1], vz = C[2] - A[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    for (const P of [A, B, C]) this.v.push(P[0], P[1], P[2], nx, ny, nz, col[0], col[1], col[2], alpha, wave);
  }
  quad(a, b, c, d, col, alpha = 1, wave = 0) {
    this.tri(a, b, c, col, alpha, wave); this.tri(a, c, d, col, alpha, wave);
  }
  box(cx, cy, cz, sx, sy, sz, col, alpha = 1) {
    const x0 = cx - sx / 2, x1 = cx + sx / 2, y0 = cy - sy / 2, y1 = cy + sy / 2, z0 = cz - sz / 2, z1 = cz + sz / 2;
    const dk = (k) => [col[0] * k, col[1] * k, col[2] * k];
    this.quad([x0,y1,z0],[x1,y1,z0],[x1,y1,z1],[x0,y1,z1], col, alpha);            // top
    this.quad([x0,y0,z1],[x1,y0,z1],[x1,y0,z0],[x0,y0,z0], dk(0.55), alpha);        // bottom
    this.quad([x0,y0,z1],[x0,y1,z1],[x1,y1,z1],[x1,y0,z1], dk(0.85), alpha);        // front
    this.quad([x1,y0,z0],[x1,y1,z0],[x0,y1,z0],[x0,y0,z0], dk(0.7), alpha);         // back
    this.quad([x0,y0,z0],[x0,y1,z0],[x0,y1,z1],[x0,y0,z1], dk(0.78), alpha);        // left
    this.quad([x1,y0,z1],[x1,y1,z1],[x1,y1,z0],[x1,y0,z0], dk(0.92), alpha);        // right
  }
  cone(cx, cy, cz, r, h, col, seg = 9, alpha = 1) {
    for (let i = 0; i < seg; i++) {
      const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
      const k = 0.82 + 0.18 * Math.cos(a0 - 0.7);
      this.tri([cx + Math.cos(a0) * r, cy, cz + Math.sin(a0) * r],
               [cx + Math.cos(a1) * r, cy, cz + Math.sin(a1) * r],
               [cx, cy + h, cz], [col[0] * k, col[1] * k, col[2] * k], alpha);
    }
  }
  cyl(cx, cy, cz, r, h, col, seg = 9, alpha = 1) {
    for (let i = 0; i < seg; i++) {
      const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
      const k = 0.8 + 0.2 * Math.cos(a0 - 0.7);
      const c = [col[0] * k, col[1] * k, col[2] * k];
      this.quad([cx + Math.cos(a0) * r, cy, cz + Math.sin(a0) * r],
                [cx + Math.cos(a1) * r, cy, cz + Math.sin(a1) * r],
                [cx + Math.cos(a1) * r, cy + h, cz + Math.sin(a1) * r],
                [cx + Math.cos(a0) * r, cy + h, cz + Math.sin(a0) * r], c, alpha);
      this.tri([cx, cy + h, cz],
               [cx + Math.cos(a0) * r, cy + h, cz + Math.sin(a0) * r],
               [cx + Math.cos(a1) * r, cy + h, cz + Math.sin(a1) * r], col, alpha);
    }
  }
  // tapered tube between two points (rod, arms, legs, tree trunks)
  tube(p1, p2, r1, r2, col, seg = 7, alpha = 1) {
    const d = [p2[0] - p1[0], p2[1] - p1[1], p2[2] - p1[2]];
    const dl = Math.hypot(...d) || 1;
    const dn = d.map((v) => v / dl);
    const ref = Math.abs(dn[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
    let u = [dn[1] * ref[2] - dn[2] * ref[1], dn[2] * ref[0] - dn[0] * ref[2], dn[0] * ref[1] - dn[1] * ref[0]];
    const ul = Math.hypot(...u) || 1; u = u.map((v) => v / ul);
    const w = [dn[1] * u[2] - dn[2] * u[1], dn[2] * u[0] - dn[0] * u[2], dn[0] * u[1] - dn[1] * u[0]];
    const ring = (p, r, a) => [
      p[0] + (u[0] * Math.cos(a) + w[0] * Math.sin(a)) * r,
      p[1] + (u[1] * Math.cos(a) + w[1] * Math.sin(a)) * r,
      p[2] + (u[2] * Math.cos(a) + w[2] * Math.sin(a)) * r,
    ];
    for (let i = 0; i < seg; i++) {
      const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
      const k = 0.82 + 0.18 * Math.cos(a0 - 0.7);
      this.quad(ring(p1, r1, a0), ring(p1, r1, a1), ring(p2, r2, a1), ring(p2, r2, a0),
        [col[0] * k, col[1] * k, col[2] * k], alpha);
    }
  }
  sphere(cx, cy, cz, r, col, sy = 1, seg = 10, alpha = 1) {
    const rings = 6;
    for (let j = 0; j < rings; j++) {
      const t0 = (j / rings) * Math.PI, t1 = ((j + 1) / rings) * Math.PI;
      for (let i = 0; i < seg; i++) {
        const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
        const P = (t, a) => [cx + Math.sin(t) * Math.cos(a) * r, cy + Math.cos(t) * r * sy, cz + Math.sin(t) * Math.sin(a) * r];
        const k = 0.85 + 0.15 * Math.cos(a0 - 0.7);
        this.quad(P(t0, a0), P(t0, a1), P(t1, a1), P(t1, a0),
          [col[0] * k, col[1] * k, col[2] * k], alpha);
      }
    }
  }
  disc(cx, cy, cz, r, col, seg = 14, alpha = 1, wave = 0) {
    for (let i = 0; i < seg; i++) {
      const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
      this.tri([cx, cy, cz], [cx + Math.cos(a1) * r, cy, cz + Math.sin(a1) * r],
               [cx + Math.cos(a0) * r, cy, cz + Math.sin(a0) * r], col, alpha, wave);
    }
  }
}

// ------------------------------------------------------------- the lake
// Soft pastel morning palette, measured from the calm end of the field:
// pale sky, sage pines, teal water, warm wood, cream accents.
const PAL = {
  skyTop: '#93c2da', skyMid: '#dfe3cd', skyLow: '#f6ddba',
  sun: '#fff3cf', cloud: '#fdfaf2',
  mtnFar: '#93b4c8', mtnNear: '#6d93a8', shore: '#84a88c',
  pine: '#527d6c', pineDark: '#406457', trunk: '#7a5c42',
  water: '#639fb2', waterDeep: '#4a869c', sparkle: '#d8eef0',
  wood: '#a97a52', woodDark: '#8a6240', woodPale: '#c09a6e',
  rock: '#93a3a8', lily: '#6fae7e', lilyDark: '#578c66', reed: '#7ba889',
  jacket: '#d98e4a', hat: '#8a6240', skin: '#eec39a', trousers: '#4a5d75',
  cream: '#f7efdc', teal: '#2f7d8c',
};

function buildStatic() {
  const b = new Builder();
  const R = rng(20261214);
  // sky backdrop: three soft bands on a far plane
  const skyZ = -34;
  b.quad([-46, 16, skyZ], [46, 16, skyZ], [46, 7.5, skyZ], [-46, 7.5, skyZ], hexRgb(PAL.skyTop));
  b.quad([-46, 7.5, skyZ], [46, 7.5, skyZ], [46, 3.2, skyZ], [-46, 3.2, skyZ], hexRgb(PAL.skyMid));
  b.quad([-46, 3.2, skyZ], [46, 3.2, skyZ], [46, -1, skyZ], [-46, -1, skyZ], hexRgb(PAL.skyLow));
  // sun + halo, upper left
  b.disc(-21, 9.2, skyZ + 0.4, 2.9, mixHex(PAL.sun, PAL.skyMid, 0.4), 24);
  b.disc(-21, 9.2, skyZ + 0.6, 1.7, hexRgb(PAL.sun), 24);
  // clouds: flattened white spheres
  for (const [cx, cy, cz, s] of [[-16, 9.5, -26, 2.6], [-4, 10.6, -28, 3.2], [9, 9.8, -27, 2.4], [18, 11, -29, 3.4], [-22, 7.8, -24, 1.9]]) {
    b.sphere(cx, cy, cz, s, hexRgb(PAL.cloud), 0.34, 12);
    b.sphere(cx + s * 0.75, cy - s * 0.08, cz, s * 0.68, hexRgb(PAL.cloud), 0.36, 12);
    b.sphere(cx - s * 0.8, cy - s * 0.1, cz, s * 0.6, shade(PAL.cloud, 0.96), 0.36, 12);
  }
  // mountain ridges: big soft cones, far then near
  for (const [cx, r, h, col] of [[-24, 13, 7.5, PAL.mtnFar], [-9, 15, 9, PAL.mtnFar], [7, 14, 8, PAL.mtnFar], [21, 12, 6.8, PAL.mtnFar]]) {
    b.cone(cx, -0.4, -25, r, h, hexRgb(col), 7);
    b.cone(cx, h * 0.62, -25, r * 0.34, h * 0.38, hexRgb('#eef4f2'), 7); // snow cap
  }
  for (const [cx, r, h] of [[-18, 10, 4.6], [0, 12, 5.4], [16, 10, 4.4]]) {
    b.cone(cx, -0.4, -19, r, h, hexRgb(PAL.mtnNear), 7);
  }
  // far shore strip + pine forest
  b.box(0, 0.12, -11.5, 64, 0.5, 5.5, hexRgb(PAL.shore));
  for (let i = 0; i < 170; i++) {
    const x = -27 + R() * 54, z = -13.6 + R() * 3.4;
    if (Math.abs(x) < 3 && z > -11) continue;
    const h = 1.5 + R() * 1.9, r = 0.5 + R() * 0.42;
    const col = R() < 0.5 ? PAL.pine : PAL.pineDark;
    b.cyl(x, 0.25, z, 0.07, 0.5, hexRgb(PAL.trunk), 6);
    b.cone(x, 0.55, z, r, h * 0.72, hexRgb(col), 8);
    b.cone(x, 0.55 + h * 0.42, z, r * 0.68, h * 0.6, shade(col, 1.08), 8);
  }
  // side shores so the lake feels enclosed
  b.box(-19, 0.1, -2, 9, 0.45, 22, hexRgb(PAL.shore));
  b.box(20.5, 0.1, -4, 10, 0.45, 20, shade(PAL.shore, 0.96));
  for (let i = 0; i < 26; i++) {
    const left = i < 13;
    const x = left ? -21 + R() * 5 : 17.5 + R() * 6;
    const z = -11 + R() * 15, h = 1.4 + R() * 1.7, r = 0.48 + R() * 0.4;
    const col = R() < 0.5 ? PAL.pine : PAL.pineDark;
    b.cyl(x, 0.25, z, 0.07, 0.5, hexRgb(PAL.trunk), 6);
    b.cone(x, 0.55, z, r, h * 0.72, hexRgb(col), 8);
    b.cone(x, 0.55 + h * 0.42, z, r * 0.68, h * 0.6, shade(col, 1.08), 8);
  }
  // water: subdivided plane, gentle vertex-colour variation, shader waves
  const WX = 30, WZ0 = -14, WZ1 = 15, NX = 44, NZ = 26;
  for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) {
    const x0 = -WX + (i / NX) * WX * 2, x1 = -WX + ((i + 1) / NX) * WX * 2;
    const z0 = WZ0 + (j / NZ) * (WZ1 - WZ0), z1 = WZ0 + ((j + 1) / NZ) * (WZ1 - WZ0);
    const t = clamp((z0 - WZ0) / (WZ1 - WZ0), 0, 1);
    let col = mixHex(PAL.waterDeep, PAL.water, 0.25 + t * 0.75);
    const v = 0.96 + R() * 0.08;
    col = [col[0] * v, col[1] * v, col[2] * v];
    b.quad([x0, 0, z0], [x1, 0, z0], [x1, 0, z1], [x0, 0, z1], col, 1, 1);
  }
  // sparkle flecks on the water
  for (let i = 0; i < 130; i++) {
    const x = -16 + R() * 30, z = -11 + R() * 20, s = 0.09 + R() * 0.2;
    b.quad([x - s, 0.03, z], [x + s, 0.03, z], [x + s * 0.7, 0.03, z + s * 0.3], [x - s * 0.7, 0.03, z + s * 0.3],
      hexRgb(PAL.sparkle), 0.38, 1);
  }
  // lily pads with the odd flower
  for (let i = 0; i < 26; i++) {
    const x = -13 + R() * 19, z = -8.5 + R() * 12;
    if (x > 1.6 && z > 0.6) continue; // keep the pier water clear
    const r = 0.3 + R() * 0.42;
    b.disc(x, 0.045, z, r, hexRgb(R() < 0.5 ? PAL.lily : PAL.lilyDark), 11, 1, 1);
    if (R() < 0.22) b.sphere(x + r * 0.3, 0.14, z, 0.11, hexRgb('#f2c4ce'), 0.8, 8);
  }
  // rocks
  for (const [x, z, r] of [[-8.5, -6, 1.1], [-11, -2.5, 0.8], [8.8, -7.5, 1.3], [12, -3, 0.9], [-5.5, -9.2, 0.7], [3.4, -9.6, 0.85]]) {
    b.sphere(x, r * 0.18, z, r, hexRgb(PAL.rock), 0.55, 8);
    b.sphere(x + r * 0.6, r * 0.1, z + r * 0.3, r * 0.55, shade(PAL.rock, 0.9), 0.5, 8);
  }
  // reeds near shore and pier
  for (let i = 0; i < 70; i++) {
    const nearPier = i >= 46;
    const x = nearPier ? 1.9 + R() * 1.2 : -15 + R() * 30;
    const z = nearPier ? 0.4 + R() * 5.4 : -9.4 + R() * 1.1;
    const h = 0.8 + R() * 0.9;
    b.cone(x, 0, z, 0.045, h, hexRgb(PAL.reed), 5);
    if (R() < 0.3) b.cyl(x, h * 0.72, z, 0.05, 0.24, hexRgb('#8a6240'), 6);
  }
  // foreground left: lily cluster, reeds and a rock so the near water
  // is not empty
  for (const [x, z, r] of [[-9.5, 4.6, 0.62], [-8.4, 5.4, 0.48], [-10.6, 5.8, 0.55], [-7.6, 4.2, 0.4], [-11.8, 4.4, 0.44]]) {
    b.disc(x, 0.05, z, r, hexRgb(PAL.lily), 12, 1, 1);
  }
  b.sphere(-9.2, 0.18, 5.0, 0.14, hexRgb('#f2c4ce'), 0.8, 8);
  for (let i = 0; i < 22; i++) {
    const x = -12.4 + R() * 2.4, z = 3.4 + R() * 3.6, h = 1.1 + R() * 1.1;
    b.cone(x, 0, z, 0.05, h, hexRgb(PAL.reed), 5);
    if (R() < 0.35) b.cyl(x, h * 0.74, z, 0.055, 0.26, hexRgb('#8a6240'), 6);
  }
  b.sphere(-12.6, 0.22, 6.4, 1.15, hexRgb(PAL.rock), 0.55, 8);
  // distant birds: tiny dark chevrons
  for (const [x, y, z, s] of [[-6, 8.8, -24, 0.5], [-4.6, 9.3, -25, 0.4], [3, 9.6, -26, 0.46], [5.2, 9.1, -25, 0.36]]) {
    const bc = hexRgb('#5a707c');
    b.tri([x - s, y, z], [x, y + s * 0.32, z], [x, y - s * 0.1, z], bc);
    b.tri([x, y + s * 0.32, z], [x + s, y, z], [x, y - s * 0.1, z], bc);
  }
  // ---- pier: deck planks, posts, edge beam (foreground right)
  const deckY = 1.12;
  for (let i = 0; i < 9; i++) {
    const z = 1.15 + i * 0.62;
    b.box(6.1, deckY, z, 7.6, 0.16, 0.56, hexRgb(i % 2 ? PAL.wood : PAL.woodPale));
  }
  b.box(6.1, deckY - 0.22, 1.0, 7.6, 0.3, 0.24, hexRgb(PAL.woodDark));
  b.box(6.1, deckY - 0.22, 6.35, 7.6, 0.3, 0.24, hexRgb(PAL.woodDark));
  for (const [x, z] of [[2.6, 1.3], [2.6, 6.1], [6.1, 1.3], [6.1, 6.1], [9.6, 1.3], [9.6, 6.1]]) {
    b.cyl(x, -0.5, z, 0.17, deckY + 0.5, hexRgb(PAL.woodDark), 9);
    b.cyl(x, deckY + 0.08, z, 0.2, 0.1, hexRgb(PAL.wood), 9);
  }
  // crate, bucket, tackle box, sonar unit on the deck
  b.box(8.6, deckY + 0.42, 5.3, 0.95, 0.68, 0.95, hexRgb(PAL.woodPale));
  b.box(8.6, deckY + 0.78, 5.3, 1.0, 0.08, 1.0, hexRgb(PAL.woodDark));
  b.cyl(7.3, deckY + 0.08, 4.5, 0.34, 0.52, hexRgb(PAL.teal), 11);
  b.disc(7.3, deckY + 0.58, 4.5, 0.3, hexRgb('#bfe0e8'), 11);
  b.box(5.9, deckY + 0.3, 5.6, 0.85, 0.44, 0.55, hexRgb('#b5543c'));
  b.box(5.9, deckY + 0.55, 5.6, 0.9, 0.1, 0.6, hexRgb('#9c4630'));
  // sonar unit: little screen on a stand at the pier edge
  b.cyl(3.35, deckY + 0.08, 2.1, 0.05, 0.62, hexRgb('#5a6b72'), 7);
  b.push(); b.apply(mTrans(3.35, deckY + 0.88, 2.1)); b.apply(mRotY(0.65)); b.apply(mRotX(-0.28));
  b.box(0, 0, 0, 0.62, 0.46, 0.09, hexRgb('#3d4a52'));
  b.box(0, 0.01, 0.055, 0.5, 0.34, 0.02, hexRgb('#9fd8d2'));
  b.pop();
  return b.v;
}

// low-poly fish along +x (head at +x), centred at origin, length L
function buildFish(b, L, bodyHex, bellyHex, accentHex, wiggle) {
  const prof = [ // [x/L, radius/L, yOff/L]
    [0.5, 0.014, 0], [0.42, 0.105, 0.01], [0.3, 0.175, 0.015], [0.12, 0.215, 0.01],
    [-0.08, 0.2, 0], [-0.26, 0.15, -0.005], [-0.4, 0.09, 0], [-0.48, 0.045, 0],
  ];
  const seg = 9, body = hexRgb(bodyHex), belly = hexRgb(bellyHex), accent = hexRgb(accentHex);
  const ringPt = (p, a) => {
    const bend = Math.sin((0.5 - p[0]) * 2.4) * wiggle * (0.5 - p[0]) * L * 0.55;
    return [p[0] * L, (p[2] + Math.cos(a) * p[1]) * L, (Math.sin(a) * p[1] * 0.62) * L + bend];
  };
  for (let j = 0; j < prof.length - 1; j++) {
    for (let i = 0; i < seg; i++) {
      const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
      const top = Math.cos((a0 + a1) / 2) > -0.15;
      const col = top ? body : belly;
      b.quad(ringPt(prof[j], a0), ringPt(prof[j], a1), ringPt(prof[j + 1], a1), ringPt(prof[j + 1], a0), col);
    }
  }
  const bendAt = (x) => Math.sin((0.5 - x) * 2.4) * wiggle * (0.5 - x) * L * 0.55;
  // forked tail
  const tx = -0.48 * L, tz = bendAt(-0.48);
  b.tri([tx, 0, tz], [tx - L * 0.24, L * 0.2, tz + wiggle * L * 0.1], [tx - L * 0.17, 0, tz + wiggle * L * 0.06], accent);
  b.tri([tx, 0, tz], [tx - L * 0.17, 0, tz + wiggle * L * 0.06], [tx - L * 0.24, -L * 0.2, tz + wiggle * L * 0.1], accent);
  // dorsal + pectoral fins
  b.tri([L * 0.14, L * 0.16, bendAt(0.14)], [-L * 0.16, L * 0.15, bendAt(-0.16)], [-L * 0.02, L * 0.3, bendAt(-0.02)], accent);
  for (const s of [1, -1]) {
    b.tri([L * 0.24, -L * 0.08, s * L * 0.07], [L * 0.02, -L * 0.2, s * L * 0.17], [L * 0.16, -L * 0.16, s * L * 0.05], accent);
  }
  // eyes
  for (const s of [1, -1]) {
    b.sphere(L * 0.36, L * 0.07, s * L * 0.078, L * 0.04, hexRgb('#22303a'), 1, 7);
    b.sphere(L * 0.375, L * 0.09, s * L * 0.1, L * 0.014, hexRgb('#ffffff'), 1, 6);
  }
}

// ------------------------------------------------------------- renderer
const VS = `
attribute vec3 aPos; attribute vec3 aNorm; attribute vec4 aCol; attribute float aWave;
uniform mat4 uMvp; uniform float uTime; uniform vec3 uCam;
varying vec4 vCol; varying float vFog;
void main() {
  vec3 p = aPos;
  if (aWave > 0.5) p.y += sin(uTime * 1.25 + p.x * 0.75 + p.z * 0.6) * 0.045;
  vec3 n = normalize(aNorm);
  float diff = 0.62 + 0.38 * max(dot(n, normalize(vec3(-0.45, 0.8, 0.55))), 0.0);
  vCol = vec4(aCol.rgb * diff, aCol.a);
  float d = distance(uCam, p);
  vFog = smoothstep(34.0, 72.0, d);
  gl_Position = uMvp * vec4(p, 1.0);
}`;
const FS = `
precision mediump float;
varying vec4 vCol; varying float vFog;
uniform vec3 uFog;
void main() { gl_FragColor = vec4(mix(vCol.rgb, uFog, vFog), vCol.a); }`;
const VS2 = `
attribute vec3 aPos; attribute vec4 aCol;
uniform mat4 uMvp; uniform float uSize;
varying vec4 vCol;
void main() { vCol = aCol; gl_PointSize = uSize; gl_Position = uMvp * vec4(aPos, 1.0); }`;
const FS2 = `
precision mediump float;
varying vec4 vCol;
void main() { gl_FragColor = vCol; }`;

function compile(gl, type, src) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src); gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
  return sh;
}
function program(gl, vs, fs) {
  const pr = gl.createProgram();
  gl.attachShader(pr, compile(gl, gl.VERTEX_SHADER, vs));
  gl.attachShader(pr, compile(gl, gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(pr);
  if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(pr));
  return pr;
}

export function createScene3D(canvas) {
  let gl;
  try {
    gl = canvas.getContext('webgl', { antialias: true, alpha: false }) ||
         canvas.getContext('experimental-webgl');
  } catch { gl = null; }
  if (!gl) return null;
  let prog, prog2;
  try { prog = program(gl, VS, FS); prog2 = program(gl, VS2, FS2); }
  catch { return null; }

  const loc = (pr, n) => gl.getAttribLocation(pr, n);
  const uni = (pr, n) => gl.getUniformLocation(pr, n);
  const A = { pos: loc(prog, 'aPos'), norm: loc(prog, 'aNorm'), col: loc(prog, 'aCol'), wave: loc(prog, 'aWave') };
  const U = { mvp: uni(prog, 'uMvp'), time: uni(prog, 'uTime'), cam: uni(prog, 'uCam'), fog: uni(prog, 'uFog') };
  const A2 = { pos: loc(prog2, 'aPos'), col: loc(prog2, 'aCol') };
  const U2 = { mvp: uni(prog2, 'uMvp'), size: uni(prog2, 'uSize') };

  const staticVerts = new Float32Array(buildStatic());
  const staticBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, staticBuf);
  gl.bufferData(gl.ARRAY_BUFFER, staticVerts, gl.STATIC_DRAW);
  const dynBuf = gl.createBuffer();
  const lineBuf = gl.createBuffer();

  const FOG = hexRgb('#dfe9e4');
  // fixed hero points in world space
  const ANGLER = [4.7, 1.2, 3.1];          // feet on the deck
  const FISH_HOME = [-1.15, 0, -2.05];       // v5: dead centre, closer to camera       // where the line meets the water

  function drawTris(buf, count, mvp, time, cam, blend) {
    gl.useProgram(prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    const stride = 11 * 4;
    gl.enableVertexAttribArray(A.pos); gl.vertexAttribPointer(A.pos, 3, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(A.norm); gl.vertexAttribPointer(A.norm, 3, gl.FLOAT, false, stride, 12);
    gl.enableVertexAttribArray(A.col); gl.vertexAttribPointer(A.col, 4, gl.FLOAT, false, stride, 24);
    gl.enableVertexAttribArray(A.wave); gl.vertexAttribPointer(A.wave, 1, gl.FLOAT, false, stride, 40);
    gl.uniformMatrix4fv(U.mvp, false, mvp);
    gl.uniform1f(U.time, time);
    gl.uniform3fv(U.cam, cam);
    gl.uniform3fv(U.fog, FOG);
    if (blend) { gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false); }
    gl.drawArrays(gl.TRIANGLES, 0, count);
    if (blend) { gl.disable(gl.BLEND); gl.depthMask(true); }
    gl.disableVertexAttribArray(A.pos); gl.disableVertexAttribArray(A.norm);
    gl.disableVertexAttribArray(A.col); gl.disableVertexAttribArray(A.wave);
  }
  function drawPrim(mode, verts, mvp, size) {
    if (!verts.length) return;
    gl.useProgram(prog2);
    gl.bindBuffer(gl.ARRAY_BUFFER, lineBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(A2.pos); gl.vertexAttribPointer(A2.pos, 3, gl.FLOAT, false, 28, 0);
    gl.enableVertexAttribArray(A2.col); gl.vertexAttribPointer(A2.col, 4, gl.FLOAT, false, 28, 12);
    gl.uniformMatrix4fv(U2.mvp, false, mvp);
    gl.uniform1f(U2.size, size || 5);
    gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false);
    gl.drawArrays(mode, 0, verts.length / 7);
    gl.disable(gl.BLEND); gl.depthMask(true);
    gl.disableVertexAttribArray(A2.pos); gl.disableVertexAttribArray(A2.col);
  }

  // angler + bent rod; returns rod tip world position
  function buildAngler(b, lean, bend, t) {
    const [ax, ay, az] = ANGLER;
    const face = Math.atan2(-(FISH_HOME[0] - ax), FISH_HOME[2] - az); // yaw toward water
    b.push(); b.apply(mTrans(ax, ay, az)); b.apply(mRotY(face + Math.PI));
    const jacket = hexRgb(PAL.jacket), trousers = hexRgb(PAL.trousers), skin = hexRgb(PAL.skin);
    // legs + boots (local +z is facing direction after yaw)
    for (const s of [1, -1]) {
      b.tube([s * 0.17, 0.02, s > 0 ? 0.1 : -0.14], [s * 0.19, 0.78, 0], 0.13, 0.15, trousers);
      b.box(s * 0.17, 0.07, (s > 0 ? 0.1 : -0.14) + 0.1, 0.2, 0.14, 0.42, hexRgb('#5a4632'));
    }
    // torso leaning back against the fish
    b.push(); b.apply(mTrans(0, 0.78, 0)); b.apply(mRotX(-lean));
    b.cyl(0, 0, 0, 0.34, 0.78, jacket, 11);
    b.sphere(0, 0.78, 0, 0.34, jacket, 0.55, 11);
    b.box(0, 0.42, 0.3, 0.4, 0.34, 0.14, shade(PAL.jacket, 0.88)); // chest pocket panel
    // head + hat
    b.sphere(0, 1.14, 0.02, 0.27, skin, 1.05, 12);
    b.disc(0, 1.3, 0.02, 0.46, hexRgb(PAL.hat), 14);
    b.cyl(0, 1.3, 0.02, 0.27, 0.24, shade(PAL.hat, 1.08), 12);
    b.cyl(0, 1.3, 0.02, 0.285, 0.09, hexRgb('#b5543c'), 12);
    // arms reaching forward to the rod grip
    const grip = [0.12, 0.62, 0.78];
    b.tube([0.34, 0.72, 0.05], [0.3, 0.5, 0.45], 0.11, 0.1, jacket);
    b.tube([0.3, 0.5, 0.45], grip, 0.1, 0.085, jacket);
    b.tube([-0.34, 0.72, 0.05], [-0.28, 0.44, 0.4], 0.11, 0.1, shade(PAL.jacket, 0.92));
    b.tube([-0.28, 0.44, 0.4], [grip[0] - 0.05, grip[1] - 0.16, grip[2] - 0.34], 0.1, 0.085, shade(PAL.jacket, 0.92));
    b.sphere(grip[0], grip[1], grip[2], 0.11, skin, 1, 8);
    // rod: butt through grip, tip bending down toward the fish
    const butt = [grip[0] - 0.06, grip[1] - 0.24, grip[2] - 0.55];
    const mid = [grip[0] + 0.05, grip[1] + 0.95 - bend * 0.25, grip[2] + 1.55];
    const tip = [grip[0] + 0.08, grip[1] + 1.55 - bend * 0.95, grip[2] + 3.1];
    const rodCol = hexRgb('#6b4a30');
    b.tube(butt, grip, 0.045, 0.04, rodCol, 6);
    b.tube(grip, mid, 0.038, 0.026, rodCol, 6);
    b.tube(mid, tip, 0.026, 0.012, rodCol, 6);
    // reel
    b.cyl(grip[0], grip[1] - 0.2, grip[2] - 0.12, 0.13, 0.09, hexRgb('#8a97a0'), 10);
    const tipWorld = xform(b.m, tip);
    b.pop(); b.pop();
    return tipWorld;
  }

  function render(s) {
    const w = canvas.width, h = canvas.height;
    gl.viewport(0, 0, w, h);
    gl.enable(gl.DEPTH_TEST);
    gl.clearColor(FOG[0], FOG[1], FOG[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const sway = Math.sin(s.t * 0.22) * 0.35;
    const cam = [10.4 + sway, 6.5, 13.8];
    const mvp = mMul(mPersp(0.74, w / h, 0.1, 90), mLook(cam, [-1.3, 0.7, -2.9], [0, 1, 0]));
    drawTris(staticBuf, staticVerts.length / 11, mvp, s.t, cam, false);

    // ---- dynamic geometry
    const b = new Builder();
    const fight = s.fight;
    const tension = fight ? clamp(fight.tension / 100, 0, 1) : 0.18;
    const lean = fight ? 0.1 + tension * 0.3 : 0.06 + Math.sin(s.t * 0.9) * 0.02;
    const bend = fight ? 0.25 + tension * 0.85 : 0.22 + Math.sin(s.t * 1.7) * 0.05;
    const tip = buildAngler(b, lean, bend, s.t);

    // fish position: leaping arc, underwater shadow, or interested cruiser
    let fishPos = null, fishPitch = 0, fishLen = 1.6;
    const sp = s.species || { body: '#7d9b8a', belly: '#f0e6da', accent: '#d94f70' };
    if (fight) {
      fishLen = clamp((fight.cm || 80) / 32, 1.6, 5.6);   // v5: hero fish, much bigger
      const swayX = Math.sin(fight.time * 1.7) * 0.8;
      if (s.leap > 0) {
        const k = s.leap;
        fishPos = [FISH_HOME[0] + swayX * 0.25 + (k - 0.5) * 1.1,
                   0.3 + Math.sin(k * Math.PI) * 2.45, FISH_HOME[2]];
        fishPitch = lerp(0.85, -0.7, k);
      } else {
        fishPos = [FISH_HOME[0] + swayX, -0.55 - clamp(fight.dist * 0.03, 0, 0.8), FISH_HOME[2] + Math.cos(fight.time * 1.3) * 0.5];
        fishPitch = Math.sin(fight.time * 2.2) * 0.14;
      }
    } else if (s.phase === 'jig' || s.phase === 'bite' || s.phase === 'drop') {
      fishLen = 1.35;
      const a = s.t * 0.55;
      fishPos = [FISH_HOME[0] + Math.cos(a) * 1.15, -0.5, FISH_HOME[2] + Math.sin(a) * 0.8];
      fishPitch = 0.05;
    }
    if (fishPos) {
      b.push();
      b.apply(mTrans(fishPos[0], fishPos[1], fishPos[2]));
      b.apply(mRotY(fight ? 0.5 : Math.atan2(-Math.sin(s.t * 0.55), Math.cos(s.t * 0.55)) + 0.4));
      b.apply(mRotZ(fishPitch));
      const under = fishPos[1] < 0;
      buildFish(b, fishLen,
        under ? '#3d6b7a' : sp.body, under ? '#5d8a96' : sp.belly,
        under ? '#3d6b7a' : sp.accent, Math.sin(s.t * (fight ? 9 : 5)) * 0.5);
      b.pop();
      // soft shadow on the water
      b.disc(fishPos[0], 0.035, fishPos[2], fishLen * 0.52, hexRgb('#2c5a6e'), 16, 0.34, 1);
    }

    const dyn = new Float32Array(b.v);
    gl.bindBuffer(gl.ARRAY_BUFFER, dynBuf);
    gl.bufferData(gl.ARRAY_BUFFER, dyn, gl.DYNAMIC_DRAW);
    drawTris(dynBuf, dyn.length / 11, mvp, s.t, cam, false);

    // ---- translucent sonar cone from the pier unit to the fish/lure point
    const target = fishPos || [FISH_HOME[0], -0.4, FISH_HOME[2]];
    if (s.echoPct > 2 || fight) {
      const cb = new Builder();
      const apex = [3.35, 2.15, 2.1];
      const dir = [target[0] - apex[0], target[1] - apex[1], target[2] - apex[2]];
      const dl = Math.hypot(...dir) || 1;
      const dn = dir.map((v) => v / dl);
      const ref = [0, 1, 0];
      let u = [dn[1] * ref[2] - dn[2] * ref[1], dn[2] * ref[0] - dn[0] * ref[2], dn[0] * ref[1] - dn[1] * ref[0]];
      const ul = Math.hypot(...u) || 1; u = u.map((v) => v / ul);
      const wv = [dn[1] * u[2] - dn[2] * u[1], dn[2] * u[0] - dn[0] * u[2], dn[0] * u[1] - dn[1] * u[0]];
      const R2 = 0.5 + (s.echoPct / 100) * 1.15, seg = 18;
      const col = hexRgb('#7fd4cc');
      for (let i = 0; i < seg; i++) {
        const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
        const P = (a) => [target[0] + (u[0] * Math.cos(a) + wv[0] * Math.sin(a)) * R2,
                          target[1] + (u[1] * Math.cos(a) + wv[1] * Math.sin(a)) * R2,
                          target[2] + (u[2] * Math.cos(a) + wv[2] * Math.sin(a)) * R2];
        cb.tri(apex, P(a0), P(a1), col, 0.2 + (s.echoPct / 100) * 0.14);
      }
      const cone = new Float32Array(cb.v);
      gl.bindBuffer(gl.ARRAY_BUFFER, dynBuf);
      gl.bufferData(gl.ARRAY_BUFFER, cone, gl.DYNAMIC_DRAW);
      drawTris(dynBuf, cone.length / 11, mvp, s.t, cam, true);
    }

    // ---- line, ripples, splash (lines + points)
    const lines = [];
    const lineCol = fight && fight.tension > 88 ? [0.9, 0.35, 0.3, 0.95] : [0.98, 0.97, 0.92, 0.9];
    const mouth = fishPos
      ? [fishPos[0] + Math.cos(fishPitch) * fishLen * 0.48, fishPos[1] + Math.sin(fishPitch) * fishLen * 0.48, fishPos[2]]
      : [FISH_HOME[0], 0.02, FISH_HOME[2]];
    const sag = fight ? (1 - tension) * 0.7 : 0.55;
    let prev = tip;
    for (let i = 1; i <= 14; i++) {
      const k = i / 14;
      const p = [lerp(tip[0], mouth[0], k), lerp(tip[1], mouth[1], k) - Math.sin(k * Math.PI) * sag, lerp(tip[2], mouth[2], k)];
      lines.push(...prev, ...lineCol, ...p, ...lineCol);
      prev = p;
    }
    // ripple rings where the line meets the water
    const ripC = fishPos ? [fishPos[0], fishPos[2]] : [FISH_HOME[0], FISH_HOME[2]];
    for (let i = 0; i < 3; i++) {
      const rr = 0.5 + ((s.t * 0.55 + i / 3) % 1) * 2.6;
      const alpha = 0.5 * (1 - ((s.t * 0.55 + i / 3) % 1));
      let pp = null;
      for (let j = 0; j <= 26; j++) {
        const a = (j / 26) * Math.PI * 2;
        const p = [ripC[0] + Math.cos(a) * rr, 0.06, ripC[1] + Math.sin(a) * rr * 0.72];
        if (pp) lines.push(...pp, 0.92, 0.98, 0.98, alpha, ...p, 0.92, 0.98, 0.98, alpha);
        pp = p;
      }
    }
    drawPrim(gl.LINES, lines, mvp, 1);

    // splash droplets while leaping / surging / echo break
    const splashK = s.leap > 0 ? Math.sin(s.leap * Math.PI)
      : (fight && fight.surgeT > 0) ? 0.7 : s.echoBreakT > 0 ? 0.9 : 0;
    if (splashK > 0.05) {
      const pts = [];
      const R = rng(777);
      const cx = fishPos ? fishPos[0] : FISH_HOME[0], cz = fishPos ? fishPos[2] : FISH_HOME[2];
      for (let i = 0; i < 170; i++) {
        const a = R() * Math.PI * 2, sp2 = 0.5 + R() * 2.3;
        const hgt = (0.4 + R() * 1.9) * splashK;
        pts.push(cx + Math.cos(a) * sp2 * splashK, 0.08 + hgt, cz + Math.sin(a) * sp2 * 0.7 * splashK,
                 0.96, 0.99, 1, 0.85);
      }
      drawPrim(gl.POINTS, pts, mvp, 5.2);
    }
  }
  return { render };
}
