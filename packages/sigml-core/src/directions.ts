import type { BodyLocation, HandConfig, HandConstellation, HandSite, Location, Motion, Side, Vec3 } from "./types.js";

/**
 * Signer space (metres), right-handed, avatar facing +Z:
 *   +X = signer's LEFT, -X = signer's RIGHT, +Y = up, +Z = out (forward, away from the body).
 * This matches three.js / glTF characters that face +Z.
 */
const UNIT: Record<string, Vec3> = {
  u: [0, 1, 0], d: [0, -1, 0], l: [1, 0, 0], r: [-1, 0, 0], o: [0, 0, 1], i: [0, 0, -1],
};

export function dirVector(code: string | undefined, fallback: Vec3 = [0, 0, 1]): Vec3 {
  if (!code) return fallback;
  let x = 0, y = 0, z = 0;
  for (const ch of code) {
    const u = UNIT[ch];
    if (u) { x += u[0]; y += u[1]; z += u[2]; }
  }
  const len = Math.hypot(x, y, z);
  return len > 1e-6 ? [x / len, y / len, z / len] : fallback;
}

export interface Mirror { lr?: boolean; oi?: boolean; ud?: boolean; }

const SWAP: Array<[keyof Mirror, string, string]> = [["lr", "l", "r"], ["oi", "o", "i"], ["ud", "u", "d"]];

export function mirrorDir(code: string | undefined, m: Mirror): string | undefined {
  if (!code) return code;
  let out = code;
  for (const [k, a, b] of SWAP) {
    if (!m[k]) continue;
    out = [...out].map((c) => (c === a ? b : c === b ? a : c)).join("");
  }
  return out;
}

const SIDE_SWAP: Record<Side, Side> = {
  right_at: "left_at", left_at: "right_at", right_beside: "left_beside", left_beside: "right_beside",
};

export function mirrorConfig(c: HandConfig, m: Mirror): HandConfig {
  return {
    ...c,
    extfidir: mirrorDir(c.extfidir, m),
    palmor: mirrorDir(c.palmor, m),
    second: c.second ? mirrorConfig(c.second, m) : undefined,
  };
}

function mirrorBody(l: BodyLocation, m: Mirror): BodyLocation {
  if (!m.lr) return l;
  return {
    ...l,
    side: l.side ? SIDE_SWAP[l.side] : undefined,
    second: l.second ? { ...l.second, side: l.second.side ? SIDE_SWAP[l.second.side] : undefined } : undefined,
  };
}

export function mirrorLocation(l: Location | undefined, m: Mirror): Location | undefined {
  if (!l || l.kind === "hand") return l;
  return mirrorBody(l, m);
}

export function mirrorConstellation(c: HandConstellation | undefined, m: Mirror): HandConstellation | undefined {
  return c && { ...c, at: c.at ? mirrorBody(c.at, m) : undefined };
}

export function mirrorMotion(mo: Motion, m: Mirror): Motion {
  switch (mo.type) {
    case "directed":
      return { ...mo, direction: mirrorDir(mo.direction, m)!, curve: mirrorDir(mo.curve, m),
        secondDirection: mirrorDir(mo.secondDirection, m) };
    case "circular":
      return { ...mo, axis: mirrorDir(mo.axis, m)!, start: mirrorDir(mo.start, m), end: mirrorDir(mo.end, m) };
    case "target":
      if (mo.splitConfig || mo.splitLocation) {
        // explicit per-hand values: the non-dominant hand takes the second entry, unmirrored
        return { ...mo, config: mo.splitConfig ? mo.splitConfig[1] : mo.config && mirrorConfig(mo.config, m),
          location: mo.splitLocation ? mo.splitLocation[1] : mirrorLocation(mo.location, m),
          splitConfig: undefined, splitLocation: undefined, motions: mo.motions?.map((x) => mirrorMotion(x, m)) };
      }
      return { ...mo, config: mo.config && mirrorConfig(mo.config, m), location: mirrorLocation(mo.location, m),
        constellation: mirrorConstellation(mo.constellation, m), motions: mo.motions?.map((x) => mirrorMotion(x, m)) };
    case "repeat":
      return { ...mo, motion: mirrorMotion(mo.motion, m) };
    case "parallel":
    case "sequence":
      return { ...mo, motions: mo.motions.map((x) => mirrorMotion(x, m)) };
    case "split":
      return mo;
    default:
      return mo;
  }
}

export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec3, b: Vec3): Vec3 =>
  [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const norm = (a: Vec3): Vec3 => {
  const l = Math.hypot(a[0], a[1], a[2]);
  return l > 1e-9 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0];
};
export const ZERO: Vec3 = [0, 0, 0];

/** Any unit vector perpendicular to `a`, deterministic. */
export function perpendicular(a: Vec3): Vec3 {
  const ref: Vec3 = Math.abs(a[1]) < 0.9 ? [0, 1, 0] : [0, 0, 1];
  return norm(cross(a, ref));
}

export type { HandSite };

/**
 * Hand frame from HamNoSys extended-finger direction and palm orientation.
 *
 * HamNoSys writes palm orientation *relative to the finger direction*: the palm symbol says
 * where the palm faces when the fingers point out (o); the whole frame then turns with the
 * fingers by the shortest rotation from "out" to the actual finger direction. So fingers up +
 * palm "d" means the palm faces forward (as in CWASA's "hello"), fingers up + palm "u" faces in.
 * Returns unit vectors F (fingers) and N (palm normal) in signer space.
 */
export function handFrame(extfidir: string | undefined, palmor: string | undefined, isRight: boolean): { F: Vec3; N: Vec3 } {
  const F = dirVector(extfidir, [0, 0, 1]);
  let P = dirVector(palmor, isRight ? [0.7071, -0.7071, 0] : [-0.7071, -0.7071, 0]);
  // keep the palm vector in the plane perpendicular to "out"
  P = norm([P[0], P[1], 0]);
  if (Math.hypot(...P) < 1e-6) P = [0, -1, 0];
  const out: Vec3 = [0, 0, 1];
  const c = dot(out, F);
  let N: Vec3;
  if (c > 0.9999) N = P;
  else if (c < -0.9999) N = [-P[0], P[1], -P[2]]; // fingers in: turn 180 degrees about the vertical axis
  else {
    const axis = norm(cross(out, F));
    const ang = Math.acos(Math.max(-1, Math.min(1, c)));
    N = rotate(P, axis, ang);
  }
  // numerical cleanup: exact orthogonality
  N = norm(add(N, scale(F, -dot(N, F))));
  return { F, N };
}

/** Rodrigues rotation of v about unit axis k by angle a. */
export function rotate(v: Vec3, k: Vec3, a: number): Vec3 {
  const c = Math.cos(a), s = Math.sin(a);
  const kv = cross(k, v), kd = dot(k, v);
  return [v[0] * c + kv[0] * s + k[0] * kd * (1 - c), v[1] * c + kv[1] * s + k[1] * kd * (1 - c), v[2] * c + kv[2] * s + k[2] * kd * (1 - c)];
}
