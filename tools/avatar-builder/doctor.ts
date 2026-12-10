/**
 * Procedural "middle-aged male doctor" character, skinned to the Mixamo skeleton of the base
 * model, so every sign the engine performs works unchanged.
 *
 * Built from parametric, skinned surfaces (smooth weight blending at shoulders, elbows and knees):
 *   - white lab coat (lapels, V-neck showing a light-blue shirt and tie, pockets, pen, ID badge, buttons)
 *   - head: skin, ears, nose, eyes, greying hair with a receding hairline, eyebrows, moustache, glasses
 *   - stethoscope around the neck, trousers, shoes
 *   - hands: the base model's hand geometry (exact finger skinning), recoloured as skin
 * One vertex-coloured material: one draw call for the body, one for the hands.
 */
import * as THREE from "three";
import { mergeGeometries, mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";

// ---------------------------------------------------------------------------------------------
// Palette
export const PALETTE = {
  skin: new THREE.Color("#c99a7a"),
  skinShadow: new THREE.Color("#b4856a"),
  lips: new THREE.Color("#a8695d"),
  coat: new THREE.Color("#f3f5f7"),
  coatEdge: new THREE.Color("#dfe4ea"),
  shirt: new THREE.Color("#a9c8e8"),
  tie: new THREE.Color("#2b4a7a"),
  tieStripe: new THREE.Color("#7a1f2b"),
  trousers: new THREE.Color("#2f3440"),
  shoes: new THREE.Color("#2a1d17"),
  hairDark: new THREE.Color("#4a4440"),
  hairGrey: new THREE.Color("#a29d97"),
  brow: new THREE.Color("#4f4844"),
  eyeWhite: new THREE.Color("#f2efe9"),
  iris: new THREE.Color("#4b3424"),
  pupil: new THREE.Color("#111111"),
  frame: new THREE.Color("#2a2a2e"),
  steth: new THREE.Color("#22262c"),
  metal: new THREE.Color("#c4c9ce"),
  pen: new THREE.Color("#1f4fa3"),
  badge: new THREE.Color("#ffffff"),
  badgeBand: new THREE.Color("#2b6cb0"),
  button: new THREE.Color("#c9ced4"),
};

type W = Array<[string, number]>; // bone name -> weight

interface Ctx {
  boneIndex: Map<string, number>;
  parts: THREE.BufferGeometry[];
}

const BONE = (n: string) => `mixamorig${n}`;

// ---------------------------------------------------------------------------------------------
// Geometry helpers

/** Attach colour + skinning attributes to a geometry (world-space positions, metres). */
function finish(ctx: Ctx, g: THREE.BufferGeometry, color: THREE.Color | ((p: THREE.Vector3, i: number) => THREE.Color),
  weights: W | ((p: THREE.Vector3) => W)): THREE.BufferGeometry {
  const geo = g.index ? g.toNonIndexed() : g;
  const pos = geo.attributes.position;
  const n = pos.count;
  const col = new Float32Array(n * 3), si = new Uint16Array(n * 4), sw = new Float32Array(n * 4);
  const p = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    p.fromBufferAttribute(pos, i);
    const c = typeof color === "function" ? color(p, i) : color;
    col.set([c.r, c.g, c.b], i * 3);
    const w = (typeof weights === "function" ? weights(p) : weights).filter(([, x]) => x > 1e-4).sort((a, b) => b[1] - a[1]).slice(0, 4);
    const tot = w.reduce((a, [, x]) => a + x, 0) || 1;
    w.forEach(([name, x], k) => {
      const idx = ctx.boneIndex.get(BONE(name));
      if (idx === undefined) throw new Error(`bone ${name} missing`);
      si[i * 4 + k] = idx;
      sw[i * 4 + k] = x / tot;
    });
  }
  geo.setAttribute("color", new THREE.BufferAttribute(col, 3));
  geo.setAttribute("skinIndex", new THREE.BufferAttribute(si, 4));
  geo.setAttribute("skinWeight", new THREE.BufferAttribute(sw, 4));
  if (!geo.attributes.normal) geo.computeVertexNormals();
  for (const k of Object.keys(geo.attributes)) if (!["position", "normal", "color", "skinIndex", "skinWeight"].includes(k)) geo.deleteAttribute(k);
  ctx.parts.push(geo);
  return geo;
}

interface Ring { c: THREE.Vector3; a: number; b: number; w: W; }

/**
 * A skinned tube through rings. `axis` is the tube direction; ring cross-sections are ellipses
 * with radius `a` along `u` and `b` along `v` (u, v perpendicular to the axis).
 */
function tube(ctx: Ctx, rings: Ring[], axis: THREE.Vector3, u: THREE.Vector3, seg: number,
  color: THREE.Color | ((p: THREE.Vector3, ring: number, ang: number) => THREE.Color), caps: [boolean, boolean] = [false, false]) {
  const v = new THREE.Vector3().crossVectors(axis, u).normalize();
  const pos: number[] = [], idx: number[] = [], cols: number[] = [], sis: number[] = [], sws: number[] = [];
  const pushV = (p: THREE.Vector3, w: W, c: THREE.Color) => {
    pos.push(p.x, p.y, p.z); cols.push(c.r, c.g, c.b);
    const ww = w.filter(([, x]) => x > 1e-4).sort((a, b) => b[1] - a[1]).slice(0, 4);
    const tot = ww.reduce((a, [, x]) => a + x, 0);
    for (let k = 0; k < 4; k++) { sis.push(ww[k] ? ctx.boneIndex.get(BONE(ww[k][0]))! : 0); sws.push(ww[k] ? ww[k][1] / tot : 0); }
    return pos.length / 3 - 1;
  };
  const colorAt = (p: THREE.Vector3, r: number, a: number) => (typeof color === "function" ? color(p, r, a) : color);
  rings.forEach((r, ri) => {
    for (let s = 0; s <= seg; s++) {
      const ang = (s / seg) * Math.PI * 2;
      const p = r.c.clone().addScaledVector(u, Math.cos(ang) * r.a).addScaledVector(v, Math.sin(ang) * r.b);
      pushV(p, r.w, colorAt(p, ri, ang));
    }
  });
  const row = seg + 1;
  for (let ri = 0; ri < rings.length - 1; ri++) for (let s = 0; s < seg; s++) {
    const a = ri * row + s, b = a + 1, c = a + row, d = c + 1;
    idx.push(a, c, b, b, c, d);
  }
  caps.forEach((on, end) => {
    if (!on) return;
    const r = rings[end === 0 ? 0 : rings.length - 1];
    const ci = pushV(r.c.clone(), r.w, colorAt(r.c, end === 0 ? 0 : rings.length - 1, 0));
    const base = (end === 0 ? 0 : rings.length - 1) * row;
    for (let s = 0; s < seg; s++) end === 0 ? idx.push(ci, base + s, base + s + 1) : idx.push(ci, base + s + 1, base + s);
  });
  // winding must give outward normals whatever the axis/u handedness: test one face
  {
    const r0 = rings[Math.floor(rings.length / 2)], ri = Math.floor(rings.length / 2);
    const [a, c, b] = [ri * row, ri * row + row, ri * row + 1];
    const P = (k: number) => new THREE.Vector3(pos[k * 3], pos[k * 3 + 1], pos[k * 3 + 2]);
    const nrm = new THREE.Vector3().crossVectors(P(c).sub(P(a)), P(b).sub(P(a)));
    if (nrm.dot(P(a).sub(r0.c)) < 0) for (let k = 0; k < idx.length; k += 3) { const t = idx[k + 1]; idx[k + 1] = idx[k + 2]; idx[k + 2] = t; }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(cols, 3));
  g.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(sis, 4));
  g.setAttribute("skinWeight", new THREE.Float32BufferAttribute(sws, 4));
  g.setIndex(idx);
  g.computeVertexNormals();
  ctx.parts.push(g.toNonIndexed());
  // keep smooth normals: toNonIndexed copies the smooth per-vertex normals
}

const smooth = (t: number) => { const x = Math.min(1, Math.max(0, t)); return x * x * (3 - 2 * x); };
/** blend two bones: weight moves from a to b across [t0, t1] */
const blend = (a: string, b: string, t: number, t0: number, t1: number): W => {
  const k = smooth((t - t0) / (t1 - t0));
  return [[a, 1 - k], [b, k]];
};

// ---------------------------------------------------------------------------------------------
// Body profile (torso / coat), from the skeleton heights

interface Profile { y: number; hw: number; hd: number; zc: number; w: W; }

function coatProfile(): Profile[] {
  return [
    { y: 0.6, hw: 0.212, hd: 0.152, zc: 0.0, w: [["Hips", 1]] },
    { y: 0.7, hw: 0.204, hd: 0.146, zc: 0.0, w: [["Hips", 1]] },
    { y: 0.82, hw: 0.196, hd: 0.138, zc: -0.002, w: [["Hips", 1]] },
    { y: 0.95, hw: 0.19, hd: 0.13, zc: -0.006, w: [["Hips", 1]] },
    { y: 1.04, hw: 0.18, hd: 0.124, zc: -0.012, w: [["Hips", 0.55], ["Spine", 0.45]] },
    { y: 1.13, hw: 0.176, hd: 0.124, zc: -0.018, w: [["Spine", 0.8], ["Spine1", 0.2]] },
    { y: 1.22, hw: 0.182, hd: 0.13, zc: -0.024, w: [["Spine1", 0.85], ["Spine", 0.15]] },
    { y: 1.3, hw: 0.192, hd: 0.136, zc: -0.03, w: [["Spine2", 0.6], ["Spine1", 0.4]] },
    { y: 1.37, hw: 0.2, hd: 0.134, zc: -0.034, w: [["Spine2", 1]] },
    { y: 1.42, hw: 0.198, hd: 0.118, zc: -0.036, w: [["Spine2", 1]] },
    { y: 1.455, hw: 0.17, hd: 0.098, zc: -0.036, w: [["Spine2", 0.85], ["Neck", 0.15]] },
    { y: 1.478, hw: 0.115, hd: 0.08, zc: -0.032, w: [["Spine2", 0.6], ["Neck", 0.4]] },
    { y: 1.49, hw: 0.068, hd: 0.064, zc: -0.028, w: [["Neck", 0.7], ["Spine2", 0.3]] },
  ];
}

function profileAt(pr: Profile[], y: number) {
  let i = 0;
  while (i < pr.length - 2 && pr[i + 1].y < y) i++;
  const a = pr[i], b = pr[i + 1];
  const t = THREE.MathUtils.clamp((y - a.y) / (b.y - a.y), 0, 1);
  const w = new Map<string, number>();
  for (const [n, x] of a.w) w.set(n, (w.get(n) ?? 0) + x * (1 - t));
  for (const [n, x] of b.w) w.set(n, (w.get(n) ?? 0) + x * t);
  return { hw: THREE.MathUtils.lerp(a.hw, b.hw, t), hd: THREE.MathUtils.lerp(a.hd, b.hd, t), zc: THREE.MathUtils.lerp(a.zc, b.zc, t), w: [...w] as W };
}

/** point on the coat's front surface at (x, y), pushed out by `off` */
function coatFront(pr: Profile[], x: number, y: number, off = 0) {
  const p = profileAt(pr, y);
  const k = Math.max(0, 1 - (x / p.hw) ** 2);
  return new THREE.Vector3(x, y, p.zc + p.hd * Math.sqrt(k) + off);
}

// V-neck opening: from the neck down to y = V_BOTTOM
const V_TOP = 1.475, V_BOTTOM = 1.2;
const vHalfWidth = (y: number) => (y < V_BOTTOM ? 0 : THREE.MathUtils.lerp(0, 0.085, (y - V_BOTTOM) / (V_TOP - V_BOTTOM)));

// ---------------------------------------------------------------------------------------------

function buildTorso(ctx: Ctx, pr: Profile[]) {
  const rings: Ring[] = [];
  for (let k = 0; k < pr.length; k++) {
    const a = pr[k];
    rings.push({ c: new THREE.Vector3(0, a.y, a.zc), a: a.hw, b: a.hd, w: a.w });
    if (k < pr.length - 1) { // extra rings for smoothness
      const y = (a.y + pr[k + 1].y) / 2, p = profileAt(pr, y);
      rings.push({ c: new THREE.Vector3(0, y, p.zc), a: p.hw, b: p.hd, w: p.w });
    }
  }
  // u = +X, axis = +Y -> v = Y x X = -Z; front of the body is at angle where sin = -1 -> 3pi/2
  tube(ctx, rings, new THREE.Vector3(0, 1, 0), new THREE.Vector3(1, 0, 0), 48, (p) => {
    const front = p.z > -0.01;
    if (front && Math.abs(p.x) < vHalfWidth(p.y)) return PALETTE.shirt;
    // lapel band just outside the V, and the front closing line below it
    if (front && p.y >= V_BOTTOM && Math.abs(p.x) < vHalfWidth(p.y) + 0.012) return PALETTE.coatEdge;
    if (front && p.y < V_BOTTOM && Math.abs(p.x) < 0.004) return PALETTE.coatEdge;
    // a hint of shadow at the side seams
    return PALETTE.coat;
  }, [true, false]);

  // lapels: raised flaps along both sides of the V
  for (const side of [-1, 1]) {
    const pts: THREE.Vector3[] = [];
    const N = 10;
    const shape: number[] = [];
    const cols: THREE.Color[] = [];
    for (let i = 0; i <= N; i++) {
      const y = THREE.MathUtils.lerp(V_TOP - 0.005, V_BOTTOM + 0.01, i / N);
      const x0 = side * (vHalfWidth(y) + 0.002);
      const width = 0.045 * Math.sin(Math.PI * Math.min(1, 0.15 + i / N));
      const inner = coatFront(pr, x0, y, 0.006);
      const outer = coatFront(pr, x0 + side * width, y, 0.004);
      pts.push(inner, outer);
      cols.push(PALETTE.coat, PALETTE.coatEdge);
    }
    for (let i = 0; i < N; i++) {
      const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
      side > 0 ? shape.push(a, b, c, b, d, c) : shape.push(a, c, b, b, c, d);
    }
    const g = new THREE.BufferGeometry().setFromPoints(pts);
    g.setIndex(shape);
    g.computeVertexNormals();
    finish(ctx, g, (_p, i) => cols[Math.floor(i / 1) % cols.length] ?? PALETTE.coat, (p) => profileAt(pr, p.y).w);
  }

  // coat collar standing up behind the neck
  const cc = new THREE.CylinderGeometry(0.074, 0.09, 0.075, 32, 1, true, Math.PI * 0.62, Math.PI * 1.76);
  cc.translate(0, 1.5, -0.03);
  finish(ctx, cc, PALETTE.coatEdge, [["Neck", 0.4], ["Spine2", 0.6]]);
  // shirt collar + tie
  const collar = new THREE.CylinderGeometry(0.062, 0.069, 0.06, 28, 1, true);
  collar.translate(0, 1.5, -0.022);
  finish(ctx, collar, PALETTE.shirt, [["Neck", 0.6], ["Spine2", 0.4]]);
  const knot = new THREE.SphereGeometry(0.014, 12, 8);
  knot.scale(1.2, 1.1, 0.7);
  knot.translate(0, 1.462, coatFront(pr, 0, 1.462).z + 0.01);
  finish(ctx, knot, PALETTE.tie, [["Spine2", 0.7], ["Neck", 0.3]]);
  const tiePts: THREE.Vector3[] = [], tieIdx: number[] = [];
  const TN = 12;
  for (let i = 0; i <= TN; i++) {
    const t = i / TN, y = THREE.MathUtils.lerp(1.452, V_BOTTOM - 0.005, t);
    const hw = THREE.MathUtils.lerp(0.011, 0.024, Math.min(1, t * 1.15)) * (i === TN ? 0.2 : 1);
    tiePts.push(coatFront(pr, -hw, y, 0.004), coatFront(pr, hw, y, 0.004));
  }
  for (let i = 0; i < TN; i++) { const a = i * 2; tieIdx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
  const tieG = new THREE.BufferGeometry().setFromPoints(tiePts);
  tieG.setIndex(tieIdx);
  tieG.computeVertexNormals();
  finish(ctx, tieG, (p) => (Math.sin((p.y - p.x * 0.8) * 140) > 0.75 ? PALETTE.tieStripe : PALETTE.tie), (p) => profileAt(pr, p.y).w);

  // buttons down the front
  for (const y of [1.12, 1.0, 0.88, 0.76]) {
    const b = new THREE.SphereGeometry(0.0075, 10, 6);
    b.scale(1, 1, 0.45);
    const at = coatFront(pr, 0.012, y, 0.003);
    b.translate(at.x, at.y, at.z);
    finish(ctx, b, PALETTE.button, profileAt(pr, y).w);
  }
  // pockets (signer's left chest = +X; lower pockets both sides)
  const pocket = (x: number, y: number, w: number, h: number) => {
    const g = new THREE.BoxGeometry(w, h, 0.004);
    const at = coatFront(pr, x, y, 0.002);
    const n = new THREE.Vector3(x / profileAt(pr, y).hw * 0.6, 0, 1).normalize();
    g.lookAt(n);
    g.translate(at.x, at.y, at.z);
    finish(ctx, g, (p) => (p.y > y + h / 2 - 0.008 ? PALETTE.coatEdge : PALETTE.coat), profileAt(pr, y).w);
  };
  pocket(0.105, 1.31, 0.075, 0.085);
  pocket(0.125, 0.88, 0.11, 0.12);
  pocket(-0.125, 0.88, 0.11, 0.12);
  // pen in the breast pocket
  const pen = new THREE.CylinderGeometry(0.0045, 0.0045, 0.07, 10);
  const pa = coatFront(pr, 0.085, 1.34, 0.008);
  pen.translate(pa.x, pa.y, pa.z);
  finish(ctx, pen, (p) => (p.y > 1.37 ? PALETTE.metal : PALETTE.pen), profileAt(pr, 1.34).w);
  // ID badge on the right chest
  const badge = new THREE.BoxGeometry(0.05, 0.07, 0.003);
  const ba = coatFront(pr, -0.115, 1.29, 0.005);
  badge.lookAt(new THREE.Vector3(-0.35, 0, 1).normalize());
  badge.translate(ba.x, ba.y, ba.z);
  finish(ctx, badge, (p) => (p.y > 1.305 ? PALETTE.badgeBand : PALETTE.badge), profileAt(pr, 1.29).w);
}

function buildArm(ctx: Ctx, side: "Left" | "Right") {
  const s = side === "Left" ? 1 : -1;
  const y = 1.4357, z = -0.0617;
  const X = (x: number) => new THREE.Vector3(s * x, y, z);
  const stations: Array<[number, number, number]> = [ // x, radius-vertical, radius-depth
    [0.11, 0.085, 0.09], [0.15, 0.078, 0.082], [0.19, 0.066, 0.068], [0.24, 0.06, 0.062], [0.3, 0.057, 0.059], [0.36, 0.055, 0.057],
    [0.41, 0.053, 0.055], [0.445, 0.052, 0.054], [0.47, 0.051, 0.053], [0.5, 0.05, 0.052], [0.56, 0.049, 0.05], [0.62, 0.047, 0.048],
    [0.68, 0.046, 0.047], [0.705, 0.047, 0.048], [0.712, 0.044, 0.045],
  ];
  const rings: Ring[] = stations.map(([x, a, b]) => {
    let w: W;
    if (x < 0.2) w = blend(`${side}Shoulder`, `${side}Arm`, x, 0.12, 0.2);
    else if (x < 0.5) w = blend(`${side}Arm`, `${side}ForeArm`, x, 0.43, 0.5);
    else w = [[`${side}ForeArm`, 1]];
    return { c: X(x), a, b, w };
  });
  // cuff: slightly darker band near the wrist
  tube(ctx, rings, new THREE.Vector3(s, 0, 0), new THREE.Vector3(0, 1, 0), 28,
    (_p, ri) => (ri >= rings.length - 2 ? PALETTE.coatEdge : PALETTE.coat));
}

function buildLeg(ctx: Ctx, side: "Left" | "Right") {
  const s = side === "Left" ? 1 : -1;
  const pts: Array<[number, number, number, number]> = [ // y, x, radius-x, radius-z
    [0.95, 0.092, 0.085, 0.088], [0.85, 0.093, 0.078, 0.08], [0.72, 0.093, 0.068, 0.07], [0.6, 0.094, 0.06, 0.062],
    [0.54, 0.094, 0.056, 0.058], [0.5, 0.094, 0.055, 0.057], [0.4, 0.093, 0.054, 0.058], [0.28, 0.092, 0.05, 0.053],
    [0.17, 0.092, 0.046, 0.049], [0.105, 0.092, 0.047, 0.05],
  ];
  const rings: Ring[] = pts.map(([y, x, a, b]) => ({
    c: new THREE.Vector3(s * x, y, -0.004),
    a, b,
    w: y > 0.6 ? [[`${side}UpLeg`, 1]] as W : y > 0.15 ? blend(`${side}UpLeg`, `${side}Leg`, -y, -0.58, -0.47) : blend(`${side}Leg`, `${side}Foot`, -y, -0.14, -0.1),
  }));
  tube(ctx, rings, new THREE.Vector3(0, -1, 0), new THREE.Vector3(1, 0, 0), 24, PALETTE.trousers);
  // shoe
  const shoe = new THREE.CapsuleGeometry(0.046, 0.15, 6, 16);
  shoe.rotateX(Math.PI / 2);
  shoe.scale(1.0, 0.82, 1);
  shoe.translate(s * 0.094, 0.045, 0.06);
  finish(ctx, shoe, PALETTE.shoes, (p) => (p.z > 0.09 ? [[`${side}ToeBase`, 0.6], [`${side}Foot`, 0.4]] : [[`${side}Foot`, 1]]));
}

function buildNeck(ctx: Ctx) {
  const rings: Ring[] = [1.45, 1.5, 1.55, 1.6].map((y, i) => ({
    c: new THREE.Vector3(0, y, -0.018 + i * 0.004), a: 0.058, b: 0.06, w: blend("Neck", "Head", y, 1.53, 1.6),
  }));
  tube(ctx, rings, new THREE.Vector3(0, 1, 0), new THREE.Vector3(1, 0, 0), 24, PALETTE.skin);
}

function buildHead(ctx: Ctx) {
  const H: W = [["Head", 1]];
  const C = new THREE.Vector3(0, 1.69, 0.012);
  // skull + face: a sphere reshaped into a head (narrow jaw, forward chin, flat cheeks)
  const head = new THREE.SphereGeometry(1, 48, 36);
  const p = new THREE.Vector3();
  const pos = head.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i);
    let x = p.x * 0.083, y = p.y * 0.118, z = p.z * 0.098;
    if (p.y < 0) {
      const t = -p.y; // 0 at centre, 1 at chin
      x *= 1 - 0.32 * smooth(t * 1.3); // jaw narrows
      z += 0.012 * smooth(t) * Math.max(0, p.z); // chin forward
      z *= 1 - 0.15 * smooth(t) * Math.max(0, -p.z); // jaw back
    }
    if (p.z > 0.3 && Math.abs(p.y) < 0.4) z *= 0.97; // flatter face
    pos.setXYZ(i, C.x + x, C.y + y, C.z + z);
  }
  head.computeVertexNormals();
  finish(ctx, head, (q) => {
    // a little shading below the jaw and around the eye sockets
    if (q.y < C.y - 0.095) return PALETTE.skinShadow;
    return PALETTE.skin;
  }, H);

  const blob = (r: THREE.Vector3, at: THREE.Vector3, color: THREE.Color, seg = 16) => {
    const g = new THREE.SphereGeometry(1, seg, Math.max(6, seg >> 1));
    g.scale(r.x, r.y, r.z);
    g.translate(at.x, at.y, at.z);
    finish(ctx, g, color, H);
  };
  // ears
  for (const s of [-1, 1]) blob(new THREE.Vector3(0.01, 0.026, 0.016), new THREE.Vector3(s * 0.083, 1.667, 0.004), PALETTE.skin);
  // nose: bridge + tip + nostrils
  blob(new THREE.Vector3(0.011, 0.027, 0.014), new THREE.Vector3(0, 1.651, 0.1), PALETTE.skin);
  blob(new THREE.Vector3(0.014, 0.012, 0.013), new THREE.Vector3(0, 1.631, 0.11), PALETTE.skin);
  for (const s of [-1, 1]) blob(new THREE.Vector3(0.008, 0.007, 0.008), new THREE.Vector3(s * 0.011, 1.628, 0.103), PALETTE.skinShadow, 10);
  // eyes (at the rig's eye bones)
  for (const s of [-1, 1]) {
    const ex = s * 0.0295, ey = 1.6776, ez = 0.083;
    blob(new THREE.Vector3(0.0125, 0.0095, 0.008), new THREE.Vector3(ex, ey, ez), PALETTE.eyeWhite, 14);
    blob(new THREE.Vector3(0.0058, 0.0058, 0.003), new THREE.Vector3(ex, ey, ez + 0.0068), PALETTE.iris, 12);
    blob(new THREE.Vector3(0.0026, 0.0026, 0.0016), new THREE.Vector3(ex, ey, ez + 0.0093), PALETTE.pupil, 8);
    // upper lid
    const lid = new THREE.SphereGeometry(1, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.42);
    lid.scale(0.0135, 0.0105, 0.0095);
    lid.translate(ex, ey + 0.0005, ez);
    finish(ctx, lid, PALETTE.skinShadow, H);
    // eyebrow
    const brow = new THREE.BoxGeometry(0.03, 0.0055, 0.006);
    brow.rotateZ(s * -0.12);
    brow.translate(s * 0.031, 1.7, 0.1);
    finish(ctx, brow, PALETTE.brow, H);
  }
  // mouth + moustache
  blob(new THREE.Vector3(0.019, 0.0045, 0.006), new THREE.Vector3(0, 1.604, 0.095), PALETTE.lips, 14);
  const mou = new THREE.SphereGeometry(1, 18, 8);
  mou.scale(0.027, 0.0075, 0.009);
  mou.translate(0, 1.616, 0.1);
  finish(ctx, mou, PALETTE.hairDark, H);

  // hair: a shell over the skull, receding at the front, greying at the temples
  const hair = new THREE.SphereGeometry(1, 48, 32);
  const hp = hair.attributes.position;
  const keep: number[] = [];
  for (let i = 0; i < hp.count; i++) {
    p.fromBufferAttribute(hp, i);
    hp.setXYZ(i, C.x + p.x * 0.088, C.y + 0.006 + p.y * 0.122, C.z - 0.004 + p.z * 0.104);
  }
  const idx = hair.index!;
  const q = new THREE.Vector3();
  const inHair = (v: THREE.Vector3) => {
    const yRel = v.y - C.y, zRel = v.z - C.z;
    if (zRel > 0.03) return yRel > 0.075 + (zRel - 0.03) * 0.25; // receding hairline at the front
    if (zRel > -0.02) return yRel > (Math.abs(v.x) > 0.06 ? 0.005 : 0.06); // sideburn area above the ears
    return yRel > -0.07; // back of the head
  };
  for (let t = 0; t < idx.count; t += 3) {
    const a = idx.getX(t), b = idx.getX(t + 1), c = idx.getX(t + 2);
    let ok = 0;
    for (const k of [a, b, c]) { q.fromBufferAttribute(hp, k); if (inHair(q)) ok++; }
    if (ok === 3) keep.push(a, b, c);
  }
  hair.setIndex(keep);
  hair.computeVertexNormals();
  finish(ctx, hair, (v) => {
    const grey = smooth((Math.abs(v.x) - 0.045) / 0.04) * smooth((C.y + 0.07 - v.y) / 0.06);
    const n = 0.5 + 0.5 * Math.sin(v.x * 900 + v.y * 700) * Math.sin(v.z * 800);
    return PALETTE.hairDark.clone().lerp(PALETTE.hairGrey, Math.min(1, grey * 0.9 + n * 0.25));
  }, H);

  // glasses: two rounded rectangular rims, bridge and temples
  const rimPts = (cx: number) => {
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 40; i++) {
      const t = (i / 40) * Math.PI * 2;
      const c = Math.cos(t), s = Math.sin(t);
      const k = 1 / Math.pow(Math.pow(Math.abs(c), 3) + Math.pow(Math.abs(s), 3), 1 / 3); // squircle
      pts.push(new THREE.Vector3(cx + c * k * 0.0185, 1.678 + s * k * 0.0135, 0.106 - Math.abs(c * k) * 0.004));
    }
    return pts;
  };
  for (const s of [-1, 1]) {
    const rim = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(rimPts(s * 0.031), true), 48, 0.0016, 6, true);
    finish(ctx, rim, PALETTE.frame, H);
    const temple = new THREE.TubeGeometry(new THREE.CatmullRomCurve3([
      new THREE.Vector3(s * 0.05, 1.682, 0.1), new THREE.Vector3(s * 0.08, 1.683, 0.08), new THREE.Vector3(s * 0.087, 1.682, 0.02),
      new THREE.Vector3(s * 0.086, 1.672, -0.01)]), 16, 0.0014, 5, false);
    finish(ctx, temple, PALETTE.frame, H);
  }
  const bridge = new THREE.TubeGeometry(new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.0125, 1.681, 0.105), new THREE.Vector3(0, 1.684, 0.11), new THREE.Vector3(0.0125, 1.681, 0.105)]), 8, 0.0015, 5, false);
  finish(ctx, bridge, PALETTE.frame, H);
}

function buildStethoscope(ctx: Ctx, pr: Profile[]) {
  const W2 = (v: THREE.Vector3): W => (v.y > 1.45 ? [["Neck", 0.5], ["Spine2", 0.5]] : profileAt(pr, v.y).w);
  const front = (x: number, y: number) => coatFront(pr, x, y, 0.01);
  const path = new THREE.CatmullRomCurve3([
    front(0.035, 1.27), front(0.05, 1.33), front(0.06, 1.4), new THREE.Vector3(0.075, 1.478, 0.02),
    new THREE.Vector3(0.068, 1.5, -0.04), new THREE.Vector3(0, 1.505, -0.085), new THREE.Vector3(-0.068, 1.5, -0.04),
    new THREE.Vector3(-0.075, 1.478, 0.02), front(-0.06, 1.4), front(-0.05, 1.33), front(-0.045, 1.25),
  ]);
  finish(ctx, new THREE.TubeGeometry(path, 80, 0.0045, 8, false), PALETTE.steth, W2);
  // chest piece and ear-tube ends
  const disc = new THREE.CylinderGeometry(0.018, 0.018, 0.008, 20);
  disc.rotateX(Math.PI / 2);
  const d = front(-0.045, 1.235);
  disc.translate(d.x, d.y, d.z + 0.002);
  finish(ctx, disc, PALETTE.metal, W2);
  const tip = front(0.035, 1.265);
  const tg = new THREE.SphereGeometry(0.007, 10, 8);
  tg.translate(tip.x, tip.y, tip.z);
  finish(ctx, tg, PALETTE.metal, W2);
}

// ---------------------------------------------------------------------------------------------

/** Extract the base model's hands (all triangles skinned to hand/finger bones) as a skin mesh. */
function extractHands(src: THREE.SkinnedMesh): THREE.BufferGeometry | null {
  const g = src.geometry.index ? src.geometry.toNonIndexed() : src.geometry.clone();
  const si = g.attributes.skinIndex, sw = g.attributes.skinWeight;
  const handBones = new Set(src.skeleton.bones.map((b, i) => (/Hand/.test(b.name) ? i : -1)).filter((i) => i >= 0));
  const keep: number[] = [];
  for (let t = 0; t < g.attributes.position.count; t += 3) {
    let ok = true;
    for (let k = 0; k < 3 && ok; k++) {
      let best = -1, bw = -1;
      for (let j = 0; j < 4; j++) { const w = sw.getComponent(t + k, j); if (w > bw) { bw = w; best = si.getComponent(t + k, j); } }
      ok = handBones.has(best);
    }
    if (ok) keep.push(t, t + 1, t + 2);
  }
  if (!keep.length) return null;
  const out = new THREE.BufferGeometry();
  for (const name of ["position", "normal", "skinIndex", "skinWeight"]) {
    const a = g.attributes[name] as THREE.BufferAttribute;
    const arr = new (a.array.constructor as any)(keep.length * a.itemSize);
    keep.forEach((v, i) => { for (let c = 0; c < a.itemSize; c++) arr[i * a.itemSize + c] = a.array[v * a.itemSize + c]; });
    out.setAttribute(name, new THREE.BufferAttribute(arr, a.itemSize, a.normalized));
  }
  return out;
}

export interface DoctorResult { body: THREE.SkinnedMesh; hands: THREE.SkinnedMesh; }

/**
 * Replace the base model's meshes with the doctor. `root` is the loaded glTF scene of a
 * Mixamo-rigged model in T-pose (the bundled Y Bot).
 */
export function buildDoctor(root: THREE.Object3D): DoctorResult {
  root.updateMatrixWorld(true);
  const sources: THREE.SkinnedMesh[] = [];
  root.traverse((o) => { if ((o as THREE.SkinnedMesh).isSkinnedMesh) sources.push(o as THREE.SkinnedMesh); });
  if (!sources.length) throw new Error("no skinned mesh in the base model");
  const ref = sources[0];
  const skeleton = ref.skeleton;
  const ctx: Ctx = { boneIndex: new Map(skeleton.bones.map((b, i) => [b.name, i])), parts: [] };

  const pr = coatProfile();
  buildTorso(ctx, pr);
  buildArm(ctx, "Left");
  buildArm(ctx, "Right");
  buildLeg(ctx, "Left");
  buildLeg(ctx, "Right");
  buildNeck(ctx);
  buildHead(ctx);
  buildStethoscope(ctx, pr);

  // world (metres) -> the space skinned vertices are stored in. At bind pose a vertex skinned to
  // bone b renders at  matrixWorld * bindMatrixInverse * (bone.matrixWorld * boneInverse) * bindMatrix * v,
  // so invert that transform (measured on the root bone) instead of assuming any export convention.
  skeleton.bones.forEach((b) => b.updateMatrixWorld(true));
  const b0 = skeleton.bones[0];
  const toWorld = new THREE.Matrix4().copy(ref.matrixWorld).multiply(ref.bindMatrixInverse)
    .multiply(b0.matrixWorld).multiply(skeleton.boneInverses[0]).multiply(ref.bindMatrix);
  const toLocal = toWorld.clone().invert();
  const parts = ctx.parts.map((g) => {
    const geo = g.index ? g.toNonIndexed() : g;
    geo.applyMatrix4(toLocal);
    return geo;
  });
  const mergedRaw = mergeGeometries(parts, false);
  if (!mergedRaw) throw new Error("merge failed");
  const merged = mergeVertices(mergedRaw, 1e-5); // indexed: ~3x smaller file
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.0, name: "Doctor" });
  const body = new THREE.SkinnedMesh(merged, mat);
  body.name = "Doctor_Body";
  body.frustumCulled = false;

  // hands from every source mesh (surface + joints)
  const handParts = sources.map(extractHands).filter((g): g is THREE.BufferGeometry => !!g);
  const handGeo = mergeGeometries(handParts, false)!;
  const n = handGeo.attributes.position.count;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) col.set([PALETTE.skin.r, PALETTE.skin.g, PALETTE.skin.b], i * 3);
  handGeo.setAttribute("color", new THREE.BufferAttribute(col, 3));
  const handsIndexed = mergeVertices(handGeo, 1e-6);
  const hands = new THREE.SkinnedMesh(handsIndexed, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, name: "Skin" }));
  hands.name = "Doctor_Hands";
  hands.frustumCulled = false;

  const parent = ref.parent!;
  for (const m of [body, hands]) {
    m.position.copy(ref.position); m.quaternion.copy(ref.quaternion); m.scale.copy(ref.scale);
    parent.add(m);
    m.bind(skeleton, ref.bindMatrix);
  }
  for (const s of sources) s.removeFromParent();
  return { body, hands };
}
