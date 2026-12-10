/**
 * Hand–hand collision: keeps the two hands (and wrists) from passing through each other.
 *
 * Each hand is approximated by a set of spheres placed on its bones (palm, knuckles, finger
 * segments, thumb, distal forearm), sized from the hand's own length so it fits any rig. After the
 * arms are solved, the overlap between the two sets is measured; if the hands interpenetrate, the
 * wrist targets are pushed apart and the arms re-solved (a few iterations).
 *
 * Direction of the push:
 *  - shallow overlap (hands meeting, e.g. a slightly over-eager contact): along the contact normal,
 *    so the hands end up just touching, as the sign intends;
 *  - deep overlap (fists/hands crossing through each other): in depth, dominant hand in front, the
 *    way signers cross hands. The two are blended by depth so there is no pop.
 */
import * as THREE from "three";
import { rootPosition, type HandRig, type Rig, type Side } from "./rig.js";

const MAX_SPHERES = 40;

export class HandVolume {
  readonly p: THREE.Vector3[] = Array.from({ length: MAX_SPHERES }, () => new THREE.Vector3());
  readonly r = new Float32Array(MAX_SPHERES);
  n = 0;
  /** hand length (wrist to middle knuckle), metres */
  size = 0.09;
  /** palm centre (avatar space) */
  readonly centre = new THREE.Vector3();

  private add(p: THREE.Vector3, r: number) {
    if (this.n < MAX_SPHERES) { this.p[this.n].copy(p); this.r[this.n] = r; this.n++; }
  }

  /** Rebuild from the hand's current bone pose (avatar-root space). */
  update(rig: Rig, h: HandRig) {
    this.n = 0;
    const pos = (b: THREE.Object3D, o: THREE.Vector3) => rootPosition(rig.root, b, o);
    const wrist = pos(h.hand.bone, W);
    const elbow = pos(h.foreArm.bone, E);
    const k: THREE.Vector3[] = KN;
    const order = ["Index", "Middle", "Ring", "Pinky"] as const;
    order.forEach((f, i) => pos(h.fingers[f].joints[0].bone, k[i]));
    const L = (this.size = Math.max(0.04, wrist.distanceTo(k[1])));
    // palm radius ~ half the palm thickness used by the contact planner (sitePoint: 0.14 L)
    const rPalm = 0.15 * L, rFinger = 0.085 * L, rWrist = 0.24 * L;

    // distal forearm and wrist
    this.add(T1.lerpVectors(elbow, wrist, 0.72), rWrist * 1.05);
    this.add(T1.lerpVectors(elbow, wrist, 0.88), rWrist);
    this.add(wrist, rWrist * 0.9);
    // palm: a 2x3 grid between the wrist and the knuckles
    for (const u of [0.35, 0.7]) for (const i of [0, 1.5, 3]) {
      const a = k[Math.floor(i)], b = k[Math.ceil(i)];
      T2.lerpVectors(a, b, i % 1);
      this.add(T1.lerpVectors(wrist, T2, u), rPalm);
    }
    this.centre.copy(wrist).add(k[1]).multiplyScalar(0.5);
    for (const kk of k) this.add(kk, rFinger * 1.15);
    // finger segments: joints 1..3 and the mid-points between them
    for (const f of order) {
      const j = h.fingers[f].joints;
      let prev = pos(j[0].bone, T3);
      for (let s = 1; s < j.length; s++) {
        const cur = pos(j[s].bone, T4);
        this.add(T1.lerpVectors(prev, cur, 0.5), rFinger);
        this.add(cur, rFinger * (s === j.length - 1 ? 0.85 : 1));
        prev = T3.copy(cur);
      }
    }
    // thumb
    const tj = h.thumb.joints;
    let prev = pos(tj[0].bone, T3);
    for (let s = 1; s < tj.length; s++) {
      const cur = pos(tj[s].bone, T4);
      this.add(T1.lerpVectors(prev, cur, 0.5), rFinger * 1.1);
      this.add(cur, rFinger);
      prev = T3.copy(cur);
    }
  }
}

export interface Overlap {
  /** deepest penetration (m, > 0 when the hands overlap) */
  depth: number;
  /** penetration-weighted direction from the left hand towards the right hand */
  normal: THREE.Vector3;
}

/** Deepest overlap between two sphere sets; normal points from `b` (left) to `a` (right). */
export function overlap(a: HandVolume, b: HandVolume, out: Overlap): Overlap {
  out.depth = -Infinity;
  out.normal.set(0, 0, 0);
  for (let i = 0; i < a.n; i++) {
    const pa = a.p[i], ra = a.r[i];
    for (let j = 0; j < b.n; j++) {
      const pb = b.p[j];
      const dx = pa.x - pb.x, dy = pa.y - pb.y, dz = pa.z - pb.z;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      const pen = ra + b.r[j] - d;
      if (pen > out.depth) out.depth = pen;
      if (pen > 0 && d > 1e-6) out.normal.x += (dx / d) * pen, out.normal.y += (dy / d) * pen, out.normal.z += (dz / d) * pen;
    }
  }
  if (out.normal.lengthSq() > 1e-12) out.normal.normalize();
  return out;
}

export interface CollisionResult { depthBefore: number; depthAfter: number; iterations: number; tolerance: number; }

/**
 * Push the wrist targets apart until the hands no longer overlap (beyond `tolerance`).
 * `solve(side)` must re-solve that arm for its (modified) wrist target.
 * The dominant (right) hand goes in front when the hands cross.
 */
export function separateHands(
  rig: Rig, volumes: Record<Side, HandVolume>, targets: Record<Side, THREE.Vector3>, weights: Record<Side, number>,
  /** 0..1: how much the sign deliberately puts one hand on the other (spheres are only approximate there) */
  intendedContact: number,
  solve: (side: Side) => void, baseTolerance = 0.002, maxIter = 8, maxPush = 0.14,
): CollisionResult {
  const res: CollisionResult = { depthBefore: 0, depthAfter: 0, iterations: 0, tolerance: baseTolerance };
  volumes.right.update(rig, rig.hands.right);
  volumes.left.update(rig, rig.hands.left);
  overlap(volumes.right, volumes.left, OV);
  res.depthBefore = res.depthAfter = OV.depth;
  const tolerance = res.tolerance = baseTolerance + 0.16 * volumes.right.size * THREE.MathUtils.clamp(intendedContact, 0, 1);
  if (OV.depth <= tolerance) return res;
  // a hand at rest (one-handed sign) only moves if the other one cannot
  const wr = weights.right > 0.01 ? 1 : 0.15, wl = weights.left > 0.01 ? 1 : 0.15;
  const share = wr / (wr + wl);
  const L = 0.5 * (volumes.right.size + volumes.left.size);
  let gain = 1.02, pushed = 0;
  // crossing hands are separated in depth: whichever hand is already in front stays in front
  // (dominant hand wins a tie, with a 1 cm bias so the choice does not flicker)
  const front = volumes.right.centre.z - volumes.left.centre.z > -0.01 ? 1 : -1;
  DEPTH.set(0, 0, front);
  for (let it = 0; it < maxIter && OV.depth > tolerance; it++) {
    const before = OV.depth;
    // blend contact normal -> depth separation as the overlap gets deeper (crossing hands)
    const deep = THREE.MathUtils.smoothstep(OV.depth, 0.12 * L, 0.35 * L);
    DIR.copy(OV.normal.lengthSq() > 0.5 ? OV.normal : DEPTH).lerp(DEPTH, deep);
    if (DIR.lengthSq() < 1e-6) DIR.copy(DEPTH);
    DIR.normalize();
    // when crossing, the hand behind is soon blocked by the chest: the dominant hand moves more
    const s = share === 0.5 ? 0.5 + 0.25 * deep * front : share;
    const move = Math.min((OV.depth - tolerance * 0.5) * gain, maxPush - pushed);
    if (move <= 0) break;
    pushed += move;
    // split the push between the hands, but never past what an arm can reach: the other hand
    // takes the remainder (a hand pushed out of reach would just stretch the arm and stay put)
    const roomR = room(rig, "right", targets.right, DIR, 1), roomL = room(rig, "left", targets.left, DIR, -1);
    let mR = Math.min(move * s, roomR);
    let mL = Math.min(move - mR, roomL);
    mR = Math.min(move - mL, roomR);
    if (mR + mL < 1e-4) break;
    targets.right.addScaledVector(DIR, mR);
    targets.left.addScaledVector(DIR, -mL);
    if (mR > 0) { solve("right"); volumes.right.update(rig, rig.hands.right); }
    if (mL > 0) { solve("left"); volumes.left.update(rig, rig.hands.left); }
    overlap(volumes.right, volumes.left, OV);
    // forearms crossing move less than the wrist does: push harder when progress is slow
    if (OV.depth > tolerance && before - OV.depth < 0.5 * (before - tolerance)) gain = Math.min(gain * 1.7, 5);
    res.iterations = it + 1;
  }
  res.depthAfter = OV.depth;
  return res;
}

/** How far (m) the wrist target can move along sgn*dir before leaving the arm's reach. */
function room(rig: Rig, side: Side, target: THREE.Vector3, dir: THREE.Vector3, sgn: number): number {
  const h = rig.hands[side];
  const reach = (h.upperLen + h.foreLen) * 0.97;
  const sh = rootPosition(rig.root, h.arm.bone, SH);
  // |target - sh + t*d|^2 = reach^2, d = sgn*dir (unit) -> t^2 + 2 b t + c = 0
  const ox = target.x - sh.x, oy = target.y - sh.y, oz = target.z - sh.z;
  const b = sgn * (ox * dir.x + oy * dir.y + oz * dir.z);
  const c = ox * ox + oy * oy + oz * oz - reach * reach;
  if (c >= 0) return b < 0 ? Math.max(0, -2 * b) : 0; // already at the limit: only inward moves help
  return -b + Math.sqrt(b * b - c);
}

const DEPTH = new THREE.Vector3(0, 0, 1);
const SH = new THREE.Vector3();
const DIR = new THREE.Vector3();
const OV: Overlap = { depth: 0, normal: new THREE.Vector3() };
const W = new THREE.Vector3(), E = new THREE.Vector3();
const T1 = new THREE.Vector3(), T2 = new THREE.Vector3(), T3 = new THREE.Vector3(), T4 = new THREE.Vector3();
const KN = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
