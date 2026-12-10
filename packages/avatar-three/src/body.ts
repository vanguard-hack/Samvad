/**
 * Body map: positions of HamNoSys body sites (chin, chest, shoulders, ...) in avatar space,
 * derived from the skeleton so it adapts to the character's proportions.
 *
 * Avatar space: +X = signer's left, +Y = up, +Z = forward (out of the chest).
 */
import * as THREE from "three";
import type { BodyLocation, Side as NotationSide } from "@isl/sigml-core";
import { rootPosition, type Rig, type Side } from "./rig.js";

export interface Site { point: THREE.Vector3; /** outward surface normal */ normal: THREE.Vector3; }

export interface BodyMap {
  sites: Record<string, Site>;
  /** head height (top of head to chin), used to scale face offsets */
  headSize: number;
  shoulderWidth: number;
  /** neutral signing space centre */
  neutral: THREE.Vector3;
  /** wrist rest targets with arms down */
  rest: Record<Side, THREE.Vector3>;
}

const FWD = new THREE.Vector3(0, 0, 1);

export function buildBodyMap(rig: Rig): BodyMap {
  const r = rig.root;
  const p = (b: THREE.Object3D) => rootPosition(r, b);
  const hips = p(rig.hips.bone), spine = p(rig.spine.bone), spine1 = p(rig.spine1.bone), spine2 = p(rig.spine2.bone);
  const neck = p(rig.neck.bone), head = p(rig.head.bone);
  const top = rig.headTop ? p(rig.headTop) : head.clone().add(new THREE.Vector3(0, 0.19, 0.06));
  const eye = rig.eye ? p(rig.eye) : head.clone().lerp(top, 0.4).add(new THREE.Vector3(0, 0, 0.09));
  const armR = p(rig.hands.right.arm.bone), armL = p(rig.hands.left.arm.bone);
  const shoulderWidth = armR.distanceTo(armL);
  const headSize = Math.max(0.15, top.y - head.y + 0.05);
  const k = headSize / 0.235; // face offsets below were measured on a 0.235 m head

  const faceZ = eye.z + 0.012 * k; // front of the face
  const chestZ = spine2.z + 0.135;
  const s = (x: number, y: number, z: number, n: THREE.Vector3 = FWD): Site =>
    ({ point: new THREE.Vector3(x, y, z), normal: n.clone().normalize() });
  const face = (dy: number, dz = 0, x = 0, n: THREE.Vector3 = FWD) => s(x * k, eye.y + dy * k, faceZ + dz * k, n);
  const side = (x: number) => new THREE.Vector3(Math.sign(x), 0, 0.3);

  const sites: Record<string, Site> = {
    head: face(0.105, -0.045, 0, new THREE.Vector3(0, 0.6, 0.8)),
    headtop: s(0, top.y, top.z, new THREE.Vector3(0, 1, 0)),
    forehead: face(0.06, -0.012),
    eyebrows: face(0.025, -0.004),
    eyes: face(0, -0.01),
    nose: face(-0.035, 0.022),
    nostrils: face(-0.052, 0.012),
    lips: face(-0.083, 0.004),
    upperlip: face(-0.075, 0.006),
    lowerlip: face(-0.09, 0.002),
    teeth: face(-0.083, 0.0),
    tongue: face(-0.083, 0.0),
    mouth: face(-0.083, 0.004),
    chin: face(-0.122, -0.006, 0, new THREE.Vector3(0, -0.3, 1)),
    underchin: face(-0.142, -0.04, 0, new THREE.Vector3(0, -1, 0.3)),
    cheek: face(-0.045, -0.03, 0.05, side(1)),
    ear: face(-0.015, -0.085, 0.078, side(1)),
    neck: s(0, neck.y + 0.045, neck.z + 0.06),
    shouldertop: s(0, armR.y + 0.045, armR.z, new THREE.Vector3(0, 1, 0)), // x set per side below
    shoulders: s(0, armR.y - 0.035, chestZ - 0.01),
    chest: s(0, spine2.y - 0.075, chestZ), // CWASA's chest site sits at the lower sternum
    stomach: s(0, spine1.y - 0.06, spine1.z + 0.13),
    belowstomach: s(0, spine.y - 0.04, spine.z + 0.12),
    belly: s(0, spine.y - 0.04, spine.z + 0.12),
    abdomen: s(0, spine.y - 0.04, spine.z + 0.12),
  };
  // HamNoSys sites that are lateral by nature (cheek, ear, shouldertop): x is chosen per hand
  const neutral = new THREE.Vector3(0, (spine1.y + spine.y) / 2 + 0.02, chestZ + 0.24); // calibrated against CWASA
  // arms hanging relaxed: 93% of the arm's length below the shoulder, slightly out and forward
  const restFor = (side: "right" | "left", shoulder: THREE.Vector3) => {
    const h = rig.hands[side];
    const reach = (h.upperLen + h.foreLen) * 0.93;
    const dir = new THREE.Vector3(side === "right" ? -0.12 : 0.12, -1, 0.1).normalize();
    return shoulder.clone().addScaledVector(dir, reach);
  };
  const rest = { right: restFor("right", armR), left: restFor("left", armL) };
  return { sites, headSize, shoulderWidth, neutral, rest };
}

const LATERAL = new Set(["cheek", "ear", "shouldertop"]);
const FACE = new Set(["head", "forehead", "eyebrows", "eyes", "nose", "nostrils", "lips", "upperlip", "lowerlip", "teeth", "tongue", "mouth", "chin", "underchin"]);
const SIDE_SIGN: Record<NotationSide, number> = { right_at: -1, right_beside: -1, left_at: 1, left_beside: 1 };

/** Contact distances (gap between the hand contact point and the site), metres. */
export const CONTACT_GAP = { touch: 0.004, close: 0.035, interlock: 0.0, none: 0.17, armextended: 0.42 };

/**
 * Resolve a body location for one hand to a point (avatar space) and the outward normal.
 * `hand` decides which side lateral sites (cheek, ear, shoulder) are on by default.
 */
export function resolveBody(map: BodyMap, loc: BodyLocation | undefined, hand: Side, spreadPair: boolean,
  out: Site = { point: new THREE.Vector3(), normal: new THREE.Vector3() }): { site: Site; gap: number } {
  const handSign = hand === "right" ? -1 : 1;
  if (!loc) {
    // neutral signing space: in front of the hand's own side of the torso (CWASA does the same)
    out.point.copy(map.neutral);
    out.normal.copy(FWD);
    out.point.x += handSign * (spreadPair ? 0.11 : 0.08);
    return { site: out, gap: 0 };
  }
  const key = loc.location.toLowerCase();
  const base = map.sites[key] ?? map.sites.chest;
  out.point.copy(base.point);
  out.normal.copy(base.normal);
  if (loc.second) {
    const b2 = map.sites[loc.second.location.toLowerCase()];
    if (b2) out.point.lerp(b2.point, 0.5);
  }
  const lateralW = key === "shouldertop" ? map.shoulderWidth * 0.5 : key === "chest" || key === "stomach" || key === "shoulders" ? 0.1 : 0.06;
  if (loc.side) {
    const sgn = SIDE_SIGN[loc.side];
    const beside = loc.side.endsWith("beside");
    out.point.x += sgn * (beside ? lateralW + 0.11 : lateralW);
    if (LATERAL.has(key)) out.normal.x = sgn * Math.abs(out.normal.x);
  } else if (LATERAL.has(key)) {
    out.point.x = handSign * Math.abs(out.point.x || lateralW);
    out.normal.x = handSign * Math.abs(out.normal.x);
  } else if (spreadPair) {
    out.point.x += handSign * lateralW * 0.9;
  } else if (FACE.has(key) && loc.contact !== "touch" && loc.contact !== "close") {
    // held away from the face: CWASA moves the hand to the dominant side so it doesn't hide the face
    out.point.x += handSign * 0.09;
  }
  const gap = loc.contact === "touch" ? CONTACT_GAP.touch
    : loc.contact === "close" ? CONTACT_GAP.close
    : loc.contact === "armextended" ? CONTACT_GAP.armextended
    : loc.contact === "interlock" ? 0 : CONTACT_GAP.none;
  if (loc.behind) out.normal.negate();
  return { site: out, gap };
}

/**
 * Snap body sites onto the character's actual skin with raycasts (bind pose), so contact
 * ("touch", "close") is measured from the surface whatever the body shape.
 */
export function fitSitesToMesh(map: BodyMap, model: THREE.Object3D) {
  const meshes: THREE.Object3D[] = [];
  model.traverse((o) => { if ((o as THREE.Mesh).isMesh) meshes.push(o); });
  if (!meshes.length) return;
  model.updateMatrixWorld(true);
  const ray = new THREE.Raycaster();
  const origin = new THREE.Vector3(), dir = new THREE.Vector3();
  for (const [name, site] of Object.entries(map.sites)) {
    if (name === "headtop") continue;
    // cast from 0.5 m outside the site back towards the body
    origin.copy(site.point).addScaledVector(site.normal, 0.5);
    model.localToWorld(origin);
    dir.copy(site.normal).negate().transformDirection(model.matrixWorld);
    ray.set(origin, dir);
    ray.far = 0.9;
    const hit = ray.intersectObjects(meshes, false)[0];
    if (!hit) continue;
    const p = model.worldToLocal(hit.point.clone());
    // only accept hits near the expected place (protects against hands/arms in the way)
    if (p.distanceTo(site.point) < 0.12) site.point.copy(p);
  }
  // neutral space stays a fixed distance in front of the chest surface
  map.neutral.z = map.sites.chest.point.z + 0.2;
}
