/**
 * Planner: turns a parsed Sign into a time-parameterised plan per hand.
 *
 * Output is still *symbolic* about places (body sites, hand sites), because only the avatar
 * engine knows where "chin" or "index fingertip" are. Motions are resolved to signer-space
 * offsets (metres) and wrist rotations (radians) so the engine only has to add them.
 */
import {
  add, cross, dirVector, mirrorConfig, mirrorConstellation, mirrorLocation, mirrorMotion, norm,
  perpendicular, scale, ZERO, dot, type Mirror,
} from "./directions.js";
import { mergeConfig } from "./parser.js";
import type { HandConfig, HandConstellation, Location, Motion, Sign, Size, Vec3 } from "./types.js";

export interface Posture {
  config: HandConfig;
  location?: Location;
  /** dominant hand only: placed relative to the non-dominant hand */
  constellation?: HandConstellation;
}

export interface HandSample {
  from: Posture;
  to: Posture;
  /** 0..1 blend from `from` to `to` (target motions); already eased */
  mix: number;
  /** signer-space displacement from the posture's location, metres */
  offset: Vec3;
  /** extra hand rotation in hand frame: [swing (about palm normal), nod (about side axis), twist (about fingers)] */
  wrist: Vec3;
  /** finger-wiggle phase, NaN when not wiggling */
  wiggle: number;
}

export interface FrameSample { dom: HandSample; nondom: HandSample | null; }

export interface SignPlan {
  gloss: string;
  duration: number; // seconds at speed 1
  twoHanded: boolean;
  /** both hands share a body location without a side: engine spreads them apart */
  pairedSymmetric: boolean;
  start: { dom: Posture; nondom: Posture | null };
  end: { dom: Posture; nondom: Posture | null };
  sample(t: number): FrameSample;
  unsupported: string[];
}

export interface PlannerOptions {
  /** global timing multiplier (>1 = slower) */
  tempo?: number;
}

// ---------------------------------------------------------------------------------------------
// Tunable constants (metres / seconds / radians). Kept together for easy calibration.
export const DIST: Record<"small" | "medium" | "big", number> = { small: 0.06, medium: 0.12, big: 0.2 };
export const CIRCLE_R: Record<"small" | "medium" | "big", number> = { small: 0.025, medium: 0.05, big: 0.085 };
export const WRIST_AMP: Record<"small" | "medium" | "big", number> = { small: 0.25, medium: 0.45, big: 0.65 };
export const DUR = {
  hold: 0.12, directed: 0.42, circular: 0.7, wrist: 0.6, fingerplay: 0.6, target: 0.38,
  nomotion: 0.2, returnToStart: 0.22,
};
const sz = (s: Size) => (s === "small" ? "small" : s === "big" ? "big" : "medium");

// ---------------------------------------------------------------------------------------------
interface Path {
  duration: number;
  offset(u: number): Vec3; // displacement relative to the start of this step
  wrist(u: number): Vec3;
  wiggle(u: number): number;
  target?: { config?: HandConfig; location?: Location; constellation?: HandConstellation };
  periodic?: boolean;
}

const easeInOut = (u: number) => u * u * (3 - 2 * u);
const easeOut = (u: number) => 1 - (1 - u) * (1 - u);
const NO_WRIST: Vec3 = ZERO;

function timing(base: number, m: { fast?: boolean; slow?: boolean }) {
  return base * (m.fast ? 0.6 : 1) * (m.slow ? 1.6 : 1);
}

function directedPath(m: Extract<Motion, { type: "directed" }>): Path {
  let d = dirVector(m.direction);
  if (m.secondDirection) d = norm(add(d, dirVector(m.secondDirection)));
  const len = DIST[sz(m.size)] * (m.direction.includes("o") || m.direction.includes("i") ? 0.85 : 1);
  const curve = m.curve ? norm(add(dirVector(m.curve), scale(d, -dot(dirVector(m.curve), d)))) : null;
  const bulge = len * (m.curveSize === "big" ? 0.45 : m.curveSize === "small" ? 0.15 : 0.28);
  const zig = m.zigzag ? perpendicular(d) : null;
  const zigAmp = m.zigzagSize === "big" ? 0.03 : 0.015;
  const ease = m.halt ? easeOut : easeInOut;
  return {
    duration: timing(DUR.directed * (m.size === "big" ? 1.25 : m.size === "small" ? 0.8 : 1), m),
    offset: (u) => {
      let p = scale(d, len * ease(u));
      if (curve) p = add(p, scale(curve, bulge * Math.sin(Math.PI * u)));
      if (zig) {
        const w = m.zigzag === "wavy" ? Math.sin(u * Math.PI * 6) : (2 / Math.PI) * Math.asin(Math.sin(u * Math.PI * 6));
        p = add(p, scale(zig, zigAmp * w * Math.sin(Math.PI * u)));
      }
      return p;
    },
    wrist: () => NO_WRIST,
    wiggle: () => NaN,
  };
}

function circularPath(m: Extract<Motion, { type: "circular" }>): Path {
  const axis = dirVector(m.axis);
  // in-plane basis: e1 = "up" projected onto the plane (or forward if axis is vertical)
  let e1 = norm(add([0, 1, 0], scale(axis, -axis[1])));
  if (Math.hypot(...e1) < 0.5) e1 = norm(add([0, 0, 1], scale(axis, -axis[2])));
  const e2 = norm(cross(axis, e1));
  const r = CIRCLE_R[sz(m.size)];
  let a0 = 0;
  if (m.start) {
    const s = dirVector(m.start);
    a0 = Math.atan2(dot(s, e2), dot(s, e1));
  }
  const at = (a: number): Vec3 => add(scale(e1, r * Math.cos(a)), scale(e2, r * Math.sin(a)));
  const p0 = at(a0);
  return {
    duration: timing(DUR.circular * (m.size === "big" ? 1.2 : 1), m),
    offset: (u) => { const p = at(a0 + 2 * Math.PI * easeInOut(u)); return [p[0] - p0[0], p[1] - p0[1], p[2] - p0[2]]; },
    wrist: () => NO_WRIST,
    wiggle: () => NaN,
    periodic: true,
  };
}

function wristPath(m: Extract<Motion, { type: "wrist" }>): Path {
  const A = WRIST_AMP[sz(m.size)];
  const cycles = 2;
  const env = (u: number) => Math.sin(Math.PI * u); // start and end at neutral
  return {
    duration: timing(DUR.wrist, m),
    offset: () => ZERO,
    wrist: (u) => {
      const s = Math.sin(2 * Math.PI * cycles * u) * A * env(u) ** 0.5;
      const c = Math.cos(2 * Math.PI * cycles * u) * A * env(u) ** 0.5;
      switch (m.motion) {
        case "swinging": return [s, 0, 0];
        case "nodding": return [0, s, 0];
        case "twisting": return [0, 0, s];
        case "stircw": return [s, c, 0];
        case "stirccw": return [s, -c, 0];
      }
    },
    wiggle: () => NaN,
    periodic: true,
  };
}

function compose(steps: Path[], combine: "seq" | "par"): Path {
  if (steps.length === 1) return steps[0];
  if (combine === "par") {
    return {
      duration: Math.max(...steps.map((s) => s.duration)),
      offset: (u) => steps.reduce((acc, s) => add(acc, s.offset(Math.min(1, u))), ZERO),
      wrist: (u) => steps.reduce((acc, s) => add(acc, s.wrist(u)), ZERO),
      wiggle: (u) => { const w = steps.map((s) => s.wiggle(u)).find((x) => !Number.isNaN(x)); return w ?? NaN; },
      target: steps.find((s) => s.target)?.target,
      periodic: steps.every((s) => s.periodic),
    };
  }
  throw new Error("sequences are flattened by the planner");
}

/** Flatten a motion into sequential Path steps for one hand. */
function toSteps(m: Motion, out: Path[]): void {
  switch (m.type) {
    case "directed": out.push(directedPath(m)); return;
    case "circular": out.push(circularPath(m)); return;
    case "wrist": out.push(wristPath(m)); return;
    case "fingerplay":
      out.push({ duration: timing(DUR.fingerplay, m), offset: () => ZERO, wrist: () => NO_WRIST, wiggle: (u) => u, periodic: true });
      return;
    case "nomotion":
      out.push({ duration: DUR.nomotion, offset: () => ZERO, wrist: () => NO_WRIST, wiggle: () => NaN });
      return;
    case "target": {
      const change: Path = { duration: timing(DUR.target, m), offset: () => ZERO, wrist: () => NO_WRIST, wiggle: () => NaN,
        target: { config: m.splitConfig ? m.splitConfig[0] : m.config,
          location: m.splitLocation ? m.splitLocation[0] : m.location, constellation: m.constellation } };
      const inner: Path[] = [];
      (m.motions ?? []).forEach((x) => toSteps(x, inner));
      // a motion written inside tgt_motion happens while the posture changes
      out.push(inner.length ? compose([change, ...inner], "par") : change);
      return;
    }
    case "sequence":
      m.motions.forEach((x) => toSteps(x, out));
      return;
    case "parallel": {
      const parts = m.motions.map((x) => { const s: Path[] = []; toSteps(x, s); return s.length === 1 ? s[0] : null; });
      if (parts.every(Boolean)) out.push(compose(parts as Path[], "par"));
      else m.motions.forEach((x) => toSteps(x, out)); // nested sequences inside par: play in order
      return;
    }
    case "repeat": {
      const once: Path[] = [];
      toSteps(m.motion, once);
      const n = m.repetition.endsWith("several") ? 3 : 2;
      const onceOffset = once.reduce<Vec3>((acc, s) => add(acc, s.offset(1)), ZERO);
      for (let k = 0; k < n; k++) {
        if (k > 0 && m.repetition.startsWith("fromstart")) {
          const back = onceOffset;
          if (Math.hypot(...back) > 1e-4) {
            out.push({ duration: DUR.returnToStart, offset: (u) => scale(back, -easeInOut(u)),
              wrist: () => NO_WRIST, wiggle: () => NaN });
          }
        }
        if (k > 0 && m.repetition === "reverse") {
          for (const s of [...once].reverse()) {
            const end = s.offset(1);
            out.push({ ...s, offset: (u) => add(s.offset(1 - u), scale(end, -1)), wrist: (u) => s.wrist(1 - u) });
          }
          continue;
        }
        out.push(...once);
      }
      return;
    }
    case "split":
      // handled by the caller (per-hand motion lists)
      toSteps(m.dom, out);
      return;
    case "pause":
      out.push({ duration: m.duration, offset: () => ZERO, wrist: () => NO_WRIST, wiggle: () => NaN, target: m.target });
      return;
  }
}

interface Track {
  steps: { t0: number; t1: number; path: Path; base: Vec3; from: Posture; to: Posture }[];
  end: Posture;
}

function buildTrack(start: Posture, motions: Motion[], startAt: number): Track {
  const steps: Track["steps"] = [];
  let t = startAt;
  let pose = start;
  let base: Vec3 = ZERO;
  const paths: Path[] = [];
  motions.forEach((m) => toSteps(m, paths));
  for (const p of paths) {
    let to = pose;
    if (p.target) {
      to = {
        config: p.target.config ? mergeConfig(pose.config, p.target.config) : pose.config,
        location: p.target.location ?? pose.location,
        constellation: p.target.constellation ?? (p.target.location ? undefined : pose.constellation),
      };
    }
    steps.push({ t0: t, t1: t + p.duration, path: p, base, from: pose, to });
    if (p.target?.location || p.target?.constellation) base = ZERO; // new place: displacement resets
    else base = add(base, p.offset(1));
    pose = to;
    t += p.duration;
  }
  return { steps, end: pose };
}

function sampleTrack(track: Track, start: Posture, t: number, phaseShift = 0): HandSample {
  const hold = (pose: Posture, base: Vec3): HandSample =>
    ({ from: pose, to: pose, mix: 1, offset: base, wrist: ZERO, wiggle: NaN });
  if (!track.steps.length || t <= track.steps[0].t0) return hold(start, ZERO);
  for (const s of track.steps) {
    if (t <= s.t1) {
      let u = (t - s.t0) / Math.max(1e-6, s.t1 - s.t0);
      if (phaseShift && s.path.periodic) u = (u + phaseShift) % 1;
      return {
        from: s.from, to: s.to, mix: s.path.target ? easeInOut(u) : 1,
        offset: add(s.base, s.path.offset(u)), wrist: s.path.wrist(u), wiggle: s.path.wiggle(u),
      };
    }
  }
  const last = track.steps[track.steps.length - 1];
  const finalBase = last.path.target?.location || last.path.target?.constellation ? ZERO : add(last.base, last.path.offset(1));
  return hold(track.end, finalBase);
}

function motionDuration(m: Motion): number {
  const steps: Path[] = [];
  toSteps(m, steps);
  return steps.reduce((a, s) => a + s.duration, 0);
}

/** A motion for a hand that does not move, lasting as long as `m`. */
function staticCounterpart(m: Motion, mirror: Mirror): Motion {
  if (m.type === "target" && (m.splitConfig || m.splitLocation)) {
    const mm = mirrorMotion(m, mirror) as Extract<Motion, { type: "target" }>;
    return { type: "pause", duration: motionDuration(m), target: { config: mm.config, location: mm.location } };
  }
  return { type: "pause", duration: motionDuration(m) };
}

/** Build the plan for one sign. */
export function planSign(sign: Sign, opts: PlannerOptions = {}): SignPlan {
  const tempo = opts.tempo ?? 1;
  const m = sign.manual;
  const twoHanded = m.bothHands || !!m.nondom || !!m.constellation || !!m.nondomLocation ||
    m.motions.some((x) => x.type === "split");
  const sym = m.symmetry;
  const symmetric = m.bothHands && (sym.lr || sym.oi || sym.ud || !m.nondom);
  const mirror: Mirror = symmetric ? { lr: sym.lr || (!sym.oi && !sym.ud), oi: sym.oi, ud: sym.ud } : { lr: true };

  const domStart: Posture = { config: m.dom, location: m.constellation ? m.constellation.at : m.domLocation, constellation: m.constellation };
  let nondomStart: Posture | null = null;
  if (twoHanded) {
    const cfg = m.nondom ? mergeConfig(mirrorConfig(m.dom, mirror), m.nondom) : mirrorConfig(m.dom, mirror);
    const loc = m.nondomLocation ?? (m.constellation ? m.constellation.at : mirrorLocation(m.domLocation, mirror));
    nondomStart = { config: cfg, location: loc };
  }

  const domMotions = m.motions.map((x) => (x.type === "split" ? x.dom : x));
  let nondomMotions: Motion[] = [];
  if (nondomStart) {
    if (m.motions.some((x) => x.type === "split")) {
      nondomMotions = m.motions.map((x) => (x.type === "split" ? x.nondom : { type: "nomotion" } as Motion));
    } else if (symmetric) {
      nondomMotions = m.motions.map((x) => mirrorMotion(x, mirror));
    } else {
      // non-dominant hand is the static base (e.g. "book"): it holds still, in step with the
      // dominant hand, and only changes when a target motion gives it its own values
      nondomMotions = m.motions.map((x) => staticCounterpart(x, mirror));
    }
  }

  const t0 = DUR.hold;
  const domTrack = buildTrack(domStart, domMotions, t0);
  const ndTrack = nondomStart ? buildTrack(nondomStart, nondomMotions.map((x) =>
    x.type === "target" && x.constellation ? { ...x, constellation: mirrorConstellation(x.constellation, mirror) } : x), t0) : null;

  const lastT = Math.max(t0, ...domTrack.steps.map((s) => s.t1), ...(ndTrack?.steps.map((s) => s.t1) ?? []));
  const duration = (lastT + DUR.hold) * tempo;
  const shift = sym.outOfPhase ? 0.5 : 0;
  // both hands at one body location (no hand constellation, no side given): each hand goes to its
  // own side of that location, as CWASA does, whether or not a symmetry marker is present.
  // Without this both wrists land on the same point and the hands pass through each other.
  const pairedSymmetric = !!nondomStart && !m.constellation &&
    domStart.location?.kind === "body" && !domStart.location.side &&
    (symmetric || nondomStart.location === undefined || nondomStart.location?.kind === "body");

  return {
    gloss: sign.gloss,
    duration,
    twoHanded,
    pairedSymmetric,
    start: { dom: domStart, nondom: nondomStart },
    end: { dom: domTrack.end, nondom: ndTrack ? ndTrack.end : null },
    sample: (t) => {
      const local = t / tempo;
      return {
        dom: sampleTrack(domTrack, domStart, local),
        nondom: ndTrack && nondomStart ? sampleTrack(ndTrack, nondomStart, local, shift) : null,
      };
    },
    unsupported: sign.unsupported,
  };
}
