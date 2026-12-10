import * as THREE from "three"

import type { Pose } from "./signs"

/**
 * Signs described the way a chart describes them ("right index fingertip on the right cheek",
 * "fists, palms out, thumb tips touching") and solved into joint angles for the avatar's own body,
 * so contacts land on it whatever its proportions.
 *
 * Directions are the signer's: x toward the signer's left, y up, z forward (toward the viewer).
 * Angles come out for the source skeleton the engine plays (all joints 0 = T-pose, joint frames
 * lined up with the world), like Sign-Kit's.
 */

export type Side = "left" | "right"
export type Vec = [x: number, y: number, z: number]
export type Finger = "Index" | "Middle" | "Ring" | "Pinky"
/** A point of a hand that can be placed or touched. */
export type HandPoint = "wrist" | "palm" | "thumbTip" | "indexTip" | "indexMid" | "indexBase" | "middleTip" | "pinkyTip"

export type HandSpec = {
  /** Where the hand's fingers point (as if straight) and which way its palm faces. */
  fingers: Vec
  palm: Vec
  /** How far each finger is bent toward the palm: 0 straight, 1 a closed fist. */
  bend: Partial<Record<Finger, number>>
  /** A finger bent joint by joint instead (radians, knuckle to tip), as for a hook. */
  joints?: Partial<Record<Finger, Vec>>
  /** How far the fingers fan apart: the turn between neighbours (radians). Left out: together. */
  spread?: number
  /**
   * Where the thumb points, in the hand's own terms: along the fingers, out of the palm side, and
   * away from the hand on the thumb side. Left out: as the avatar rests.
   */
  thumb?: { along: number; palm: number; side: number }
  /** Which way the elbow points (signer's directions). Left out: down and out to the side. */
  elbow?: Vec
  /** Which point of the hand goes where: near the body, or onto the other hand. */
  place: HandPoint
  /**
   * Where `place` goes: near a point of the body, onto the other hand, or (for a recorded signer)
   * wherever the arm reaches with its upper arm and forearm pointing as given: laid along the
   * avatar's own arm, so the elbow bends as the signer's did whatever the body's proportions.
   */
  at: { body: Landmark; offset?: Vec } | { hand: HandPoint; offset?: Vec } | { arm: { upper: Vec; fore: Vec } }
}
/**
 * A point of the body. "shoulders" is the middle between the shoulders, and its offset is in
 * shoulder widths rather than metres, so positions taken from a recorded signer fit any body.
 */
export type Landmark = "chest" | "rightCheek" | "rightShoulder" | "shoulders"
/** One pose of a sign: a hand left out rests. */
export type FrameSpec = Partial<Record<Side, HandSpec>>
/**
 * A sign described pose by pose. `frameMs`: how long each pose takes when the sign flows, as a
 * recorded word does (left out: each pose is reached and held, as for a fingerspelled letter).
 */
export type BuiltSign = { built: FrameSpec[]; frameMs?: number; source?: string }

/** What the solver needs from the avatar. */
export interface Rig {
  /** World positions of joints with `pose` applied (over a T-pose). */
  measure(pose: Pose, joints: string[]): Map<string, THREE.Vector3>
  /** The resting pose, which a hand that isn't signing returns to. */
  rest: Pose
}

const FINGERS: Finger[] = ["Index", "Middle", "Ring", "Pinky"]
/** A fully bent finger, by joint (radians). */
const FIST = [1.45, 1.65, 1.1]
const DOWN = new THREE.Vector3(0, -1, 0)
const UP = new THREE.Vector3(0, 1, 0)
/** Each finger's share of the fan, toward the thumb side: index most, little finger least. */
const FAN: Record<Finger, number> = { Index: 1.5, Middle: 0.5, Ring: -0.5, Pinky: -1.5 }

const v = (a: Vec) => new THREE.Vector3(...a)
const name = (side: Side, joint: string) => `${side === "left" ? "Left" : "Right"}${joint}`

/** The rotation taking the frame (along0, normal0) to (along, normal). */
function frameTurn(along0: THREE.Vector3, normal0: THREE.Vector3, along: THREE.Vector3, normal: THREE.Vector3) {
  const basis = (a: THREE.Vector3, n: THREE.Vector3) => {
    const x = a.clone().normalize()
    const y = n.clone().sub(x.clone().multiplyScalar(n.dot(x))).normalize()
    return new THREE.Matrix4().makeBasis(x, y, x.clone().cross(y))
  }
  const m = basis(along, normal).multiply(basis(along0, normal0).transpose())
  return new THREE.Quaternion().setFromRotationMatrix(m)
}

function angles(joint: string, q: THREE.Quaternion): Pose {
  const e = new THREE.Euler().setFromQuaternion(q, "XYZ")
  const r = (n: number) => Math.round(n * 1e4) / 1e4
  return [
    [joint, "x", r(e.x)],
    [joint, "y", r(e.y)],
    [joint, "z", r(e.z)],
  ]
}

/** Every joint of one arm, from the shoulder down. */
function armJoints(side: Side) {
  const joints = ["Arm", "ForeArm", "Hand", "HandThumb1", "HandThumb2", "HandThumb3"]
  for (const f of FINGERS) joints.push(`Hand${f}1`, `Hand${f}2`, `Hand${f}3`)
  return joints.map((j) => name(side, j))
}

export function makeBuilder(rig: Rig) {
  const sideSign = (side: Side) => (side === "left" ? 1 : -1)
  const tPose = rig.measure([], [...armJoints("left"), ...armJoints("right"), "Head", "Neck"])
  const at = (joint: string) => tPose.get(joint)!.clone()
  const length = (a: string, b: string) => at(a).distanceTo(at(b))

  const shoulderMid = at("LeftArm").add(at("RightArm")).multiplyScalar(0.5)
  const shoulderWidth = at("LeftArm").distanceTo(at("RightArm"))
  const landmarks: Record<Landmark, THREE.Vector3> = {
    shoulders: shoulderMid.clone(),
    chest: shoulderMid.clone().add(new THREE.Vector3(0, -0.14, 0.3)),
    rightShoulder: at("RightArm").add(new THREE.Vector3(-0.02, -0.02, 0.28)),
    // The Head joint sits where the neck meets the skull: the cheek is up and forward of it.
    rightCheek: at("Head").add(new THREE.Vector3(-0.058, 0.06, 0.095)),
  }

  /** The hand's joints (thumb and fingers) bent as asked, relative to the hand. */
  function handShape(side: Side, spec: HandSpec): Pose {
    const s = sideSign(side)
    const pose: Pose = []
    // In the T-pose the fingers point out along x and the palm faces down; they bend about the
    // axis across the palm.
    const across = new THREE.Vector3(s, 0, 0).cross(DOWN).normalize()
    for (const f of FINGERS) {
      const bend = spec.bend[f] ?? 0
      const turns = spec.joints?.[f] ?? FIST.map((full) => full * bend)
      turns.forEach((turn, i) => {
        const q = new THREE.Quaternion().setFromAxisAngle(across, turn)
        // The fan turns the finger at its knuckle about the axis out of the palm; the thumb side
        // is forward (+z) in the T-pose, for both hands.
        if (i === 0 && spec.spread) q.premultiply(new THREE.Quaternion().setFromAxisAngle(UP, -s * FAN[f] * spec.spread))
        pose.push(...angles(name(side, `Hand${f}${i + 1}`), q))
      })
    }
    if (spec.thumb) {
      const t0 = at(name(side, "HandThumb3")).sub(at(name(side, "HandThumb1"))).normalize()
      const want = new THREE.Vector3(s, 0, 0)
        .multiplyScalar(spec.thumb.along)
        .add(DOWN.clone().multiplyScalar(spec.thumb.palm))
        .add(new THREE.Vector3(0, 0, 1).multiplyScalar(spec.thumb.side))
        .normalize()
      pose.push(...angles(name(side, "HandThumb1"), new THREE.Quaternion().setFromUnitVectors(t0, want)))
      pose.push(...angles(name(side, "HandThumb2"), new THREE.Quaternion()), ...angles(name(side, "HandThumb3"), new THREE.Quaternion()))
    }
    return pose
  }

  /** The arm's joints for the hand turned as asked, its wrist at `wrist` (elbow down and out, unless the spec says). */
  function armTo(side: Side, spec: HandSpec, wrist: THREE.Vector3): Pose {
    const s = sideSign(side)
    const shoulder = at(name(side, "Arm"))
    const upper = length(name(side, "Arm"), name(side, "ForeArm"))
    const fore = length(name(side, "ForeArm"), name(side, "Hand"))
    const toWrist = wrist.clone().sub(shoulder)
    const d = Math.min(toWrist.length(), upper + fore - 1e-3)
    const dir = toWrist.normalize()
    const a = (upper * upper - fore * fore + d * d) / (2 * d)
    const h = Math.sqrt(Math.max(0, upper * upper - a * a))
    const pole = spec.elbow ? v(spec.elbow).normalize() : new THREE.Vector3(0.45 * s, -1, -0.25)
    const bendDir = pole.sub(dir.clone().multiplyScalar(pole.dot(dir))).normalize()
    const elbow = shoulder.clone().add(dir.clone().multiplyScalar(a)).add(bendDir.multiplyScalar(h))
    const reach = shoulder.clone().add(dir.multiplyScalar(d))
    const u = elbow.clone().sub(shoulder).normalize()
    const f = reach.sub(elbow).normalize()

    const out0 = new THREE.Vector3(s, 0, 0)
    const fingers = v(spec.fingers).normalize()
    const palm = v(spec.palm).normalize()
    // The elbow bends about the axis across both arm bones; in the T-pose (palm down) that axis
    // is straight down. The forearm turns with the palm.
    const across = u.clone().cross(f).multiplyScalar(s)
    const upperNormal = across.lengthSq() > 1e-4 ? across.normalize() : palm.clone()
    const foreNormal = palm.clone().sub(f.clone().multiplyScalar(palm.dot(f)))
    const qUpper = frameTurn(out0, DOWN, u, upperNormal)
    const qFore = frameTurn(out0, DOWN, f, foreNormal.lengthSq() > 1e-4 ? foreNormal : upperNormal)
    const qHand = frameTurn(out0, DOWN, fingers, palm)
    return [
      ...angles(name(side, "Arm"), qUpper),
      ...angles(name(side, "ForeArm"), qUpper.clone().invert().multiply(qFore)),
      ...angles(name(side, "Hand"), qFore.clone().invert().multiply(qHand)),
    ]
  }

  /** A point of a hand; `palmFacing` says which way its palm faces, for the palm's surface. */
  function pointOf(side: Side, point: HandPoint, positions: Map<string, THREE.Vector3>, palmFacing: Vec) {
    const p = (j: string) => positions.get(name(side, j))!.clone()
    const tip = (base: string) => p(`${base}3`).add(p(`${base}3`).sub(p(`${base}2`)).multiplyScalar(0.85))
    switch (point) {
      case "wrist":
        return p("Hand")
      case "palm":
        // Midway from the wrist to the middle knuckle, on the palm's skin.
        return p("Hand").add(p("HandMiddle1")).multiplyScalar(0.5).add(v(palmFacing).normalize().multiplyScalar(0.02))
      case "thumbTip":
        return tip("HandThumb")
      case "indexTip":
        return tip("HandIndex")
      case "indexMid":
        return p("HandIndex2")
      case "indexBase":
        return p("HandIndex1")
      case "middleTip":
        return tip("HandMiddle")
      case "pinkyTip":
        return tip("HandPinky")
    }
  }

  /** Resting angles for every joint of an arm (fingers straight). */
  function restArm(side: Side): Pose {
    return armJoints(side).flatMap((j) => {
      const r = (axis: "x" | "y" | "z") => rig.rest.find(([n, a]) => n.replace(/^mixamorig:?/, "") === j && a === axis)?.[2] ?? 0
      return [
        [j, "x", r("x")],
        [j, "y", r("y")],
        [j, "z", r("z")],
      ] as Pose
    })
  }

  function frame(spec: FrameSpec): Pose {
    // A hand placed by the body goes first; one placed onto the other hand follows it.
    const order = (["left", "right"] as Side[])
      .filter((side) => spec[side])
      .sort((a, b) => Number("hand" in spec[a]!.at) - Number("hand" in spec[b]!.at))
    let pose: Pose = [...(spec.left ? [] : restArm("left")), ...(spec.right ? [] : restArm("right"))]
    const watch = [...armJoints("left"), ...armJoints("right")]
    for (const side of order) {
      const hand = spec[side]!
      const other: Side = side === "left" ? "right" : "left"
      const shape = handShape(side, hand)
      const goesTo = hand.at
      if ("arm" in goesTo) {
        const upper = v(goesTo.arm.upper).normalize()
        const wrist = at(name(side, "Arm"))
          .add(upper.clone().multiplyScalar(length(name(side, "Arm"), name(side, "ForeArm"))))
          .add(v(goesTo.arm.fore).normalize().multiplyScalar(length(name(side, "ForeArm"), name(side, "Hand"))))
        // The elbow sits along the upper arm: asking the solver to bend it that way puts it there.
        pose = [...pose, ...armTo(side, { ...hand, elbow: goesTo.arm.upper }, wrist), ...shape]
        continue
      }
      const target = () => {
        const off = v(goesTo.offset ?? [0, 0, 0])
        if ("body" in goesTo) return landmarks[goesTo.body].clone().add(goesTo.body === "shoulders" ? off.multiplyScalar(shoulderWidth) : off)
        return pointOf(other, goesTo.hand, rig.measure(pose, watch), spec[other]?.palm ?? [0, 0, 1]).add(off)
      }
      const goal = target()
      // Aim the wrist, see where the chosen point lands, and correct: the hand keeps its turn,
      // so the point sits at a fixed offset from the wrist and this settles in a few steps.
      let wrist = goal.clone()
      let arm: Pose = []
      for (let i = 0; i < 4; i++) {
        arm = armTo(side, hand, wrist)
        const landed = pointOf(side, hand.place, rig.measure([...pose, ...arm, ...shape], watch), hand.palm)
        wrist = wrist.add(goal.clone().sub(landed))
      }
      pose = [...pose, ...arm, ...shape]
    }
    return pose
  }

  /** The sign's poses, then both arms back to rest. */
  return (sign: BuiltSign): Pose[] => [...sign.built.map(frame), [...restArm("left"), ...restArm("right")]]
}
