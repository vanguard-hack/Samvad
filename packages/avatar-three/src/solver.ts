/**
 * Pose solver: hand shape (finger FK), hand orientation, contact points and two-bone arm IK.
 * Everything works in avatar-root space and uses bind-pose measurements from rig.ts, so no
 * bone axes are hard-coded. The hot path allocates nothing.
 */
import * as THREE from "three";
import type { Vec3 } from "@isl/sigml-core";
import { FINGERS, rootPosition, rootQuaternion, setRootQuaternion, type HandRig, type Rig } from "./rig.js";
import type { ShapePose } from "./handshapes.js";

const q1 = new THREE.Quaternion(), q2 = new THREE.Quaternion(), q3 = new THREE.Quaternion();
const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), v3 = new THREE.Vector3(), v4 = new THREE.Vector3();
const m1 = new THREE.Matrix4(), m2 = new THREE.Matrix4();

// ---------------------------------------------------------------------------------------------
// Hand shape

export function applyShape(h: HandRig, s: ShapePose, wiggle: number) {
  for (let fi = 0; fi < FINGERS.length; fi++) {
    const f = FINGERS[fi];
    const fr = h.fingers[f];
    let w = 0;
    if (!Number.isNaN(wiggle)) w = 0.38 * Math.sin(2 * Math.PI * (wiggle * 3) - fi * 0.9) * Math.sin(Math.PI * wiggle);
    for (let j = 0; j < 3; j++) {
      const b = fr.joints[j];
      b.bone.quaternion.copy(b.bindLocal).multiply(q1.setFromAxisAngle(fr.flexAxis[j], s.fingers[f][j] + (j === 0 ? w : w * 0.5)));
      if (j === 0) {
        const spreadSign = f === "Index" || f === "Middle" ? -1 : 1; // index/middle spread towards the thumb
        b.bone.quaternion.multiply(q1.setFromAxisAngle(fr.spreadAxis, spreadSign * s.spread[f]));
      }
    }
  }
  const t = h.thumb;
  const t0 = t.joints[0];
  t0.bone.quaternion.copy(t.corrLocal)
    .multiply(q1.setFromAxisAngle(t.abductAxis, s.thumb.abduct))
    .multiply(q2.setFromAxisAngle(t.flexAxis[0], s.thumb.flex[0]))
    .multiply(q3.setFromAxisAngle(t.rollAxis, s.thumb.roll));
  for (let j = 1; j < 3; j++) {
    const b = t.joints[j];
    b.bone.quaternion.copy(b.bindLocal).multiply(q1.setFromAxisAngle(t.flexAxis[j], s.thumb.flex[j]));
  }
}

/**
 * Pinch/cee shapes: bend the thumb chain (CCD) so its tip meets the target fingertip(s).
 * `weight` fades the correction in and out during handshape transitions.
 */
export function solveThumbContact(rig: Rig, h: HandRig, s: ShapePose, weight: number) {
  if (!s.contact || weight <= 0.01) return;
  h.hand.bone.updateMatrixWorld(true);
  const target = v1.set(0, 0, 0);
  for (const f of s.contact.fingers) target.add(rootPosition(rig.root, h.fingers[f].joints[3].bone, v2));
  target.divideScalar(s.contact.fingers.length);
  if (s.contact.gap > 0) {
    // open the gap along the thumb->finger line
    const thumbBase = rootPosition(rig.root, h.thumb.joints[0].bone, v3);
    v4.subVectors(thumbBase, target).normalize();
    target.addScaledVector(v4, s.contact.gap);
  }
  const tip = h.thumb.joints[3].bone;
  for (let iter = 0; iter < 6; iter++) {
    for (let j = 2; j >= 0; j--) {
      const bone = h.thumb.joints[j].bone;
      bone.updateMatrixWorld(true);
      const jp = rootPosition(rig.root, bone, v2);
      const tp = rootPosition(rig.root, tip, v3);
      const a = v4.subVectors(tp, jp).normalize();
      const b = v3.subVectors(target, jp).normalize();
      if (a.dot(b) > 0.99995) continue;
      q1.setFromUnitVectors(a, b);
      q2.identity().slerp(q1, weight * (j === 0 ? 0.5 : 0.8)); // keep the thumb base stable
      rootQuaternion(rig.root, bone, q3);
      setRootQuaternion(rig.root, bone, q3.premultiply(q2));
      bone.updateMatrixWorld(true);
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Orientation

/** Hand orientation (avatar space) from HamNoSys extended-finger direction and palm orientation. */
export function handQuaternion(h: HandRig, ext: Vec3, palm: Vec3, out: THREE.Quaternion) {
  const F = v1.set(ext[0], ext[1], ext[2]).normalize();
  const N = v2.set(palm[0], palm[1], palm[2]);
  N.addScaledVector(F, -N.dot(F));
  if (N.lengthSq() < 1e-6) {
    // palm direction parallel to fingers: pick the most plausible palm (down, else towards body)
    N.set(0, -1, 0).addScaledVector(F, -F.y);
    if (N.lengthSq() < 1e-6) N.set(0, 0, -1).addScaledVector(F, -F.z);
  }
  N.normalize();
  const T = h.side === "right" ? v3.crossVectors(F, N) : v3.crossVectors(N, F); // thumb side
  m1.makeBasis(F, N, T);
  const bT = h.side === "right" ? v4.crossVectors(h.bindF, h.bindN) : v4.crossVectors(h.bindN, h.bindF);
  m2.makeBasis(h.bindF, h.bindN, bT.normalize());
  // R maps the bind basis onto the desired basis; hand = R * bindWorld
  m1.multiply(m2.transpose());
  return out.setFromRotationMatrix(m1).multiply(h.hand.bindWorld);
}

/** Extra wrist motion in the hand's own frame: swing (about palm normal), nod (about side axis), twist. */
export function applyWristMotion(h: HandRig, q: THREE.Quaternion, wrist: Vec3) {
  if (!wrist[0] && !wrist[1] && !wrist[2]) return q;
  const F = v1.copy(h.bindF).applyQuaternion(q2.copy(h.hand.bindWorld).invert()).applyQuaternion(q);
  const N = v2.copy(h.bindN).applyQuaternion(q2.copy(h.hand.bindWorld).invert()).applyQuaternion(q);
  const S = v3.crossVectors(N, F).normalize();
  q1.setFromAxisAngle(N, wrist[0]);
  q2.setFromAxisAngle(S, wrist[1]);
  q3.setFromAxisAngle(F, wrist[2]);
  return q.premultiply(q3).premultiply(q2).premultiply(q1);
}

// ---------------------------------------------------------------------------------------------
// Two-bone arm IK with elbow hinge and forearm twist sharing

/**
 * Place the hand bone at `wrist` (avatar space) with orientation `handQ` (avatar space).
 * The elbow points down/out/back (natural for signing); 45% of the wrist twist is moved into
 * the forearm so the wrist doesn't look broken.
 */
export function solveArm(rig: Rig, h: HandRig, wrist: THREE.Vector3, handQ: THREE.Quaternion) {
  const root = rig.root;
  // shoulder/clavicle stay at bind; measure the shoulder joint
  h.shoulder.bone.quaternion.copy(h.shoulder.bindLocal);
  h.arm.bone.updateWorldMatrix(true, false);
  const S = rootPosition(root, h.arm.bone, v1.set(0, 0, 0)).clone();
  const L1 = h.upperLen, L2 = h.foreLen;
  const toT = v2.subVectors(wrist, S);
  let d = toT.length();
  const maxD = (L1 + L2) * 0.995, minD = Math.abs(L1 - L2) + 0.02;
  d = THREE.MathUtils.clamp(d, minD, maxD);
  const dir = toT.normalize();
  const W = S.clone().addScaledVector(dir, d);

  // elbow pole: down, slightly out and back; it lifts outwards when the hand crosses the body
  // midline or goes above the shoulder (as human signers do, and as CWASA does)
  const sideSign = h.side === "right" ? -1 : 1;
  const cross = THREE.MathUtils.clamp((wrist.x * -sideSign - 0.04) / 0.16, 0, 1);
  const high = THREE.MathUtils.clamp((wrist.y - (S.y + 0.04)) / 0.2, 0, 1);
  const lift = Math.max(cross * 0.7, high * 0.8);
  const pole = v3.set(sideSign * (0.35 + 0.9 * lift), -1 + 0.6 * lift, -0.25).normalize();
  pole.addScaledVector(dir, -pole.dot(dir));
  if (pole.lengthSq() < 1e-6) pole.set(0, 0, -1).addScaledVector(dir, -dir.z);
  pole.normalize();
  const a = (L1 * L1 - L2 * L2 + d * d) / (2 * d);
  const hgt = Math.sqrt(Math.max(0, L1 * L1 - a * a));
  const E = S.clone().addScaledVector(dir, a).addScaledVector(pole, hgt);

  const upper = E.clone().sub(S).normalize();
  const fore = W.clone().sub(E).normalize();
  // hinge axis = upper x bendDirection; bend direction = component of forearm perpendicular to upper arm
  const bend = fore.clone().addScaledVector(upper, -fore.dot(upper));
  if (bend.lengthSq() < 1e-6) bend.copy(pole);
  bend.normalize();
  const hinge = new THREE.Vector3().crossVectors(upper, bend).normalize();

  // upper arm and forearm: map (bind direction, bind hinge) -> (desired direction, hinge)
  orientBone(rig, h.arm, h.armBindDir, h.armBindHinge, upper, hinge);
  h.arm.bone.updateMatrixWorld(true);
  orientBone(rig, h.foreArm, h.foreBindDir, h.foreBindHinge, fore, hinge);
  h.foreArm.bone.updateMatrixWorld(true);

  // share twist: rotate forearm about its axis by part of the hand's twist relative to it
  rootQuaternion(root, h.foreArm.bone, q1);
  q2.copy(q1).invert().multiply(handQ); // hand relative to forearm (forearm frame)
  const axisLocal = v4.copy(fore).applyQuaternion(q3.copy(q1).invert()).normalize();
  const twist = twistAngle(q2, axisLocal);
  q3.setFromAxisAngle(fore, twist * 0.45);
  setRootQuaternion(root, h.foreArm.bone, q1.premultiply(q3));
  h.foreArm.bone.updateMatrixWorld(true);
  setRootQuaternion(root, h.hand.bone, handQ);
  h.hand.bone.updateMatrixWorld(true);
}

const mA = new THREE.Matrix4(), mB = new THREE.Matrix4();
function orientBone(rig: Rig, b: { bone: THREE.Bone; bindWorld: THREE.Quaternion },
  bindDir: THREE.Vector3, bindHinge: THREE.Vector3, dir: THREE.Vector3, hinge: THREE.Vector3) {
  const bx = bindDir, by = bindHinge, bz = new THREE.Vector3().crossVectors(bx, by).normalize();
  const nz = new THREE.Vector3().crossVectors(dir, hinge).normalize();
  mA.makeBasis(dir, hinge, nz);
  mB.makeBasis(bx, by, bz).transpose();
  const q = new THREE.Quaternion().setFromRotationMatrix(mA.multiply(mB)).multiply(b.bindWorld);
  setRootQuaternion(rig.root, b.bone, q);
}

/** Swing-twist decomposition: twist angle of `q` about unit `axis`. */
function twistAngle(q: THREE.Quaternion, axis: THREE.Vector3) {
  const p = q.x * axis.x + q.y * axis.y + q.z * axis.z;
  let tw = 2 * Math.atan2(p, q.w);
  if (tw > Math.PI) tw -= 2 * Math.PI;
  if (tw < -Math.PI) tw += 2 * Math.PI;
  return tw;
}
