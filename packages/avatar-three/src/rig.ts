/**
 * Rig adapter: finds the bones a signing avatar needs and measures them in the bind pose, so
 * the solver works for any humanoid rig (Mixamo by default) without hard-coded bone axes.
 */
import * as THREE from "three";

export type Side = "right" | "left";
export const FINGERS = ["Index", "Middle", "Ring", "Pinky"] as const;
export type Finger = (typeof FINGERS)[number];

export interface BoneMap {
  hips: string; spine: string; spine1: string; spine2: string; neck: string; head: string;
  headTop?: string; eye?: string;
  shoulder(side: Side): string; arm(side: Side): string; foreArm(side: Side): string; hand(side: Side): string;
  /** joint = 1..4 (4 = tip end bone) */
  finger(side: Side, finger: Finger, joint: 1 | 2 | 3 | 4): string;
  thumb(side: Side, joint: 1 | 2 | 3 | 4): string;
}

const cap = (s: Side) => (s === "right" ? "Right" : "Left");

export function mixamoBoneMap(prefix = "mixamorig"): BoneMap {
  return {
    hips: `${prefix}Hips`, spine: `${prefix}Spine`, spine1: `${prefix}Spine1`, spine2: `${prefix}Spine2`,
    neck: `${prefix}Neck`, head: `${prefix}Head`, headTop: `${prefix}HeadTop_End`, eye: `${prefix}RightEye`,
    shoulder: (s) => `${prefix}${cap(s)}Shoulder`, arm: (s) => `${prefix}${cap(s)}Arm`,
    foreArm: (s) => `${prefix}${cap(s)}ForeArm`, hand: (s) => `${prefix}${cap(s)}Hand`,
    finger: (s, f, j) => `${prefix}${cap(s)}Hand${f}${j}`,
    thumb: (s, j) => `${prefix}${cap(s)}HandThumb${j}`,
  };
}

/** Microsoft Rocketbox / 3ds Max Biped skeleton (fingertips are added by tools/avatar-builder). */
export function rocketboxBoneMap(prefix = "Bip01_"): BoneMap {
  const S = (s: Side) => (s === "right" ? "R" : "L");
  const F: Record<Finger, string> = { Index: "1", Middle: "2", Ring: "3", Pinky: "4" };
  const joint = (d: string, j: 1 | 2 | 3 | 4) => (j === 1 ? d : j === 2 ? `${d}1` : j === 3 ? `${d}2` : `${d}Tip`);
  return {
    hips: `${prefix}Pelvis`, spine: `${prefix}Spine`, spine1: `${prefix}Spine1`, spine2: `${prefix}Spine2`,
    neck: `${prefix}Neck`, head: `${prefix}Head`, eye: `${prefix}REye`,
    shoulder: (s) => `${prefix}${S(s)}_Clavicle`, arm: (s) => `${prefix}${S(s)}_UpperArm`,
    foreArm: (s) => `${prefix}${S(s)}_Forearm`, hand: (s) => `${prefix}${S(s)}_Hand`,
    finger: (s, f, j) => `${prefix}${S(s)}_Finger${joint(F[f], j)}`,
    thumb: (s, j) => `${prefix}${S(s)}_Finger${joint("0", j)}`,
  };
}

/** Pick the bone map from the bone names in the model. */
export function detectBoneMap(root: THREE.Object3D): BoneMap {
  if (root.getObjectByName("mixamorigHips")) return mixamoBoneMap();
  if (root.getObjectByName("Bip01_Pelvis")) return rocketboxBoneMap();
  const any = root.getObjectByName("mixamorig:Hips");
  if (any) return mixamoBoneMap("mixamorig:");
  throw new RigError("Unknown skeleton: pass a BoneMap (Mixamo and Rocketbox/Biped are built in).");
}

export class RigError extends Error {}

/** Per-bone bind data. All vectors in avatar-root space. */
export interface BoneInfo {
  bone: THREE.Bone;
  bindLocal: THREE.Quaternion;
  bindWorld: THREE.Quaternion; // relative to the avatar root
}

export interface HandRig {
  side: Side;
  shoulder: BoneInfo; arm: BoneInfo; foreArm: BoneInfo; hand: BoneInfo;
  upperLen: number; foreLen: number;
  /** bind-pose hand frame (avatar space): finger direction, palm normal, thumb-side axis */
  bindF: THREE.Vector3; bindN: THREE.Vector3; bindT: THREE.Vector3;
  /** bind-pose elbow hinge axis and bone directions (avatar space) */
  bindHinge: THREE.Vector3; armBindDir: THREE.Vector3; foreBindDir: THREE.Vector3;
  /** hinge made exactly perpendicular to each bone's own rest direction (A-pose rigs rest with a bent elbow) */
  armBindHinge: THREE.Vector3; foreBindHinge: THREE.Vector3;
  fingers: Record<Finger, { joints: BoneInfo[]; flexAxis: THREE.Vector3[]; spreadAxis: THREE.Vector3 }>;
  thumb: {
    joints: BoneInfo[]; flexAxis: THREE.Vector3[]; abductAxis: THREE.Vector3; rollAxis: THREE.Vector3;
    /** thumb base local rotation that brings this rig's resting thumb to the reference direction */
    corrLocal: THREE.Quaternion;
  };
}

export interface Rig {
  root: THREE.Object3D;
  map: BoneMap;
  hips: BoneInfo; spine: BoneInfo; spine1: BoneInfo; spine2: BoneInfo; neck: BoneInfo; head: BoneInfo;
  headTop?: THREE.Bone; eye?: THREE.Bone;
  hands: Record<Side, HandRig>;
  /** all bones, for resetting to bind */
  all: BoneInfo[];
}

const tmpQ = new THREE.Quaternion();
/** Reference resting thumb direction in the hand frame (finger, palm-normal, thumb-side components),
 *  measured on the Mixamo rig the handshapes were calibrated on. */
const THUMB_REF = [0.776, 0.448, 0.448] as const;
const rootQ = new THREE.Quaternion(); // private to rootQuaternion (callers may pass tmpQ as `out`)

/** Position of `obj` in avatar-root space. */
export function rootPosition(root: THREE.Object3D, obj: THREE.Object3D, out = new THREE.Vector3()) {
  obj.getWorldPosition(out);
  return root.worldToLocal(out);
}
/** Orientation of `obj` in avatar-root space. */
export function rootQuaternion(root: THREE.Object3D, obj: THREE.Object3D, out = new THREE.Quaternion()) {
  obj.getWorldQuaternion(out);
  root.getWorldQuaternion(rootQ);
  return out.premultiply(rootQ.invert());
}

export function buildRig(root: THREE.Object3D, map: BoneMap = mixamoBoneMap()): Rig {
  root.updateMatrixWorld(true);
  const all: BoneInfo[] = [];
  const info = (name: string): BoneInfo => {
    const bone = root.getObjectByName(name) as THREE.Bone | undefined;
    if (!bone) throw new RigError(`Bone "${name}" not found. Pass a BoneMap for this rig.`);
    const b = { bone, bindLocal: bone.quaternion.clone(), bindWorld: rootQuaternion(root, bone) };
    all.push(b);
    return b;
  };
  const pos = (b: BoneInfo | THREE.Object3D) => rootPosition(root, "bone" in b ? b.bone : b);

  const hand = (side: Side): HandRig => {
    const arm = info(map.arm(side)), foreArm = info(map.foreArm(side)), handB = info(map.hand(side));
    const pArm = pos(arm), pFore = pos(foreArm), pHand = pos(handB);
    const fingers = {} as HandRig["fingers"];
    const named = (n: string) => {
      const o = root.getObjectByName(n);
      if (!o) throw new RigError(`Bone "${n}" not found. Pass a BoneMap for this rig.`);
      return pos(o);
    };
    const mid1 = named(map.finger(side, "Middle", 1));
    const idx1 = named(map.finger(side, "Index", 1));
    const pky1 = named(map.finger(side, "Pinky", 1));
    const F = mid1.clone().sub(pHand).normalize();
    const T = idx1.clone().sub(pky1).normalize();
    T.addScaledVector(F, -T.dot(F)).normalize();
    // palm normal: right hand N = T x F, left hand N = F x T (both point out of the palm)
    const N = side === "right" ? new THREE.Vector3().crossVectors(T, F) : new THREE.Vector3().crossVectors(F, T);
    N.normalize();

    const axisInBone = (b: BoneInfo, worldAxis: THREE.Vector3) =>
      worldAxis.clone().applyQuaternion(b.bindWorld.clone().invert()).normalize();

    for (const f of FINGERS) {
      const joints = ([1, 2, 3, 4] as const).map((j) => info(map.finger(side, f, j)));
      const flexAxis: THREE.Vector3[] = [];
      for (let j = 0; j < 3; j++) {
        const d = pos(joints[j + 1]).sub(pos(joints[j])).normalize();
        flexAxis.push(axisInBone(joints[j], new THREE.Vector3().crossVectors(d, N).normalize()));
      }
      // rotating about +N moves a finger toward -T (towards the little finger)
      fingers[f] = { joints, flexAxis, spreadAxis: axisInBone(joints[0], N) };
    }
    const tj = ([1, 2, 3, 4] as const).map((j) => info(map.thumb(side, j)));
    // Rigs rest the thumb differently (Mixamo T-pose vs Biped A-pose). Rotate the thumb base so
    // its resting direction is the same reference in the hand frame on every rig; the handshape
    // calibration (handshapes.ts THUMB) is defined relative to that reference.
    const dBind = pos(tj[1]).sub(pos(tj[0])).normalize();
    const ref = F.clone().multiplyScalar(THUMB_REF[0]).addScaledVector(N, THUMB_REF[1]).addScaledVector(T, THUMB_REF[2]).normalize();
    const qWorld = new THREE.Quaternion().setFromUnitVectors(dBind, ref);
    const parentQ = rootQuaternion(root, tj[0].bone.parent!);
    const corrLocal = parentQ.clone().invert().multiply(qWorld).multiply(parentQ).multiply(tj[0].bindLocal);
    const corrWorld = qWorld.clone().multiply(tj[0].bindWorld);
    const curlDir = N.clone().addScaledVector(T, -0.6).normalize();
    const tFlex: THREE.Vector3[] = [];
    for (let j = 0; j < 3; j++) {
      // segment directions after the correction (the whole thumb chain turns with its base)
      const d = pos(tj[j + 1]).sub(pos(tj[j])).normalize().applyQuaternion(qWorld);
      const ax = new THREE.Vector3().crossVectors(d, curlDir);
      if (ax.lengthSq() < 1e-6) ax.crossVectors(d, N);
      ax.normalize();
      // thumb curls towards the palm and across it (towards -T)
      tFlex.push(j === 0 ? ax.applyQuaternion(corrWorld.clone().invert()) : axisInBone(tj[j], ax.applyQuaternion(qWorld.clone().invert())));
    }
    const d1 = ref;
    const shoulder = info(map.shoulder(side));
    // elbow hinge: forearm folds forward (+Z) in a T-pose
    const upperDir = pFore.clone().sub(pArm).normalize();
    const foreDir = pHand.clone().sub(pFore).normalize();
    const hinge = new THREE.Vector3().crossVectors(upperDir, new THREE.Vector3(0, 0, 1)).normalize();
    return {
      side, shoulder, arm, foreArm, hand: handB,
      upperLen: pFore.distanceTo(pArm), foreLen: pHand.distanceTo(pFore),
      bindF: F, bindN: N, bindT: T, bindHinge: hinge, armBindDir: upperDir, foreBindDir: foreDir,
      armBindHinge: hinge.clone().addScaledVector(upperDir, -hinge.dot(upperDir)).normalize(),
      foreBindHinge: hinge.clone().addScaledVector(foreDir, -hinge.dot(foreDir)).normalize(),
      fingers,
      thumb: { joints: tj, flexAxis: tFlex, corrLocal,
        abductAxis: N.clone().applyQuaternion(corrWorld.clone().invert()).normalize(),
        rollAxis: d1.clone().applyQuaternion(corrWorld.clone().invert()).normalize() },
    };
  };

  const rig: Rig = {
    root, map,
    hips: info(map.hips), spine: info(map.spine), spine1: info(map.spine1), spine2: info(map.spine2),
    neck: info(map.neck), head: info(map.head),
    headTop: map.headTop ? (root.getObjectByName(map.headTop) as THREE.Bone | undefined) : undefined,
    eye: map.eye ? (root.getObjectByName(map.eye) as THREE.Bone | undefined) : undefined,
    hands: { right: hand("right"), left: hand("left") },
    all,
  };
  return rig;
}

/** Set a bone's orientation given a target orientation in avatar-root space. */
export function setRootQuaternion(root: THREE.Object3D, bone: THREE.Object3D, q: THREE.Quaternion) {
  const parent = bone.parent!;
  parent.updateWorldMatrix(true, false);
  rootQuaternion(root, parent, tmpQ);
  bone.quaternion.copy(tmpQ.invert().multiply(q));
}

