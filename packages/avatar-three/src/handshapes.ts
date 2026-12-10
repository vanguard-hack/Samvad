/**
 * HamNoSys handshapes -> numeric finger/thumb joint angles (radians, relative to the bind pose).
 * Numeric poses blend linearly, which gives smooth handshape changes and co-articulation.
 * Values are calibration data; tune with `apps/demo/?lab=handshapes`.
 */
import type { Bend, HandConfig, Handshape } from "@isl/sigml-core";
import { FINGERS, type Finger } from "./rig.js";

export type Joint3 = [number, number, number];

export interface ShapePose {
  fingers: Record<Finger, Joint3>; // flex at base (MCP), middle (PIP), end (DIP) joints
  spread: Record<Finger, number>; // abduction away from the middle finger
  thumb: { abduct: number; flex: Joint3; roll: number };
  /** thumb tip should meet these fingertips (pinch/cee shapes); gap in metres */
  contact?: { fingers: Finger[]; gap: number };
}

const EXT: Joint3 = [0, 0, 0];
const CLOSED: Joint3 = [1.5, 1.65, 1.05];
const BEND: Record<Bend, Joint3> = {
  bent: [1.45, 0.08, 0.05],
  round: [0.7, 0.85, 0.55],
  hooked: [0.1, 1.45, 1.05],
  dblbent: [1.35, 1.35, 0.55],
  dblhooked: [0.25, 1.65, 1.35],
};

/** thumb positions, relative to the reference resting thumb (rig.ts THUMB_REF); across/fistSide/enclosed
 *  were fitted to anatomical targets with apps/lab/thumbfit.ts */
export const THUMB = {
  along: { abduct: 0.42, flex: [-0.62, 0.05, 0.05] as Joint3, roll: -0.2 },
  out: { abduct: 0.12, flex: [-0.85, -0.05, 0] as Joint3, roll: -0.2 },
  across: { abduct: 1.15, flex: [-0.68, 0.94, 1.2] as Joint3, roll: -0.4 }, // fitted: pad over the middle finger
  opposed: { abduct: 0.05, flex: [0.35, 0.3, 0.25] as Joint3, roll: 0.55 },
  fistSide: { abduct: 0.29, flex: [-0.7, 0.3, 1.2] as Joint3, roll: -0.4 }, // fitted: along the index (A-hand)
  enclosed: { abduct: 1.2, flex: [-0.49, 0.45, 1.2] as Joint3, roll: -0.4 }, // fitted: across the fist (S-hand)
  pinch: { abduct: 0.15, flex: [0.45, 0.35, 0.3] as Joint3, roll: 0.6 },
};

const all = (j: Joint3): Record<Finger, Joint3> =>
  ({ Index: [...j] as Joint3, Middle: [...j] as Joint3, Ring: [...j] as Joint3, Pinky: [...j] as Joint3 });
const spread0 = (): Record<Finger, number> => ({ Index: 0, Middle: 0, Ring: 0, Pinky: 0 });
const SPREAD = (): Record<Finger, number> => ({ Index: 0.18, Middle: 0.02, Ring: 0.16, Pinky: 0.32 });

const DIGIT_TO_FINGER: Record<string, Finger | "Thumb"> = { "1": "Thumb", "2": "Index", "3": "Middle", "4": "Ring", "5": "Pinky" };

function base(shape: Handshape | undefined): { pose: ShapePose; selected: Finger[]; thumb: keyof typeof THUMB } {
  const p: ShapePose = { fingers: all(EXT), spread: spread0(), thumb: { ...THUMB.along } };
  switch (shape) {
    case "fist":
      return { pose: { ...p, fingers: all(CLOSED) }, selected: [], thumb: "fistSide" };
    case "finger2":
      return { pose: { ...p, fingers: { ...all(CLOSED), Index: EXT } }, selected: ["Index"], thumb: "across" };
    case "finger23":
      return { pose: { ...p, fingers: { ...all(CLOSED), Index: EXT, Middle: EXT } }, selected: ["Index", "Middle"], thumb: "across" };
    case "finger23spread":
      return { pose: { ...p, fingers: { ...all(CLOSED), Index: EXT, Middle: EXT }, spread: { ...spread0(), Index: 0.22, Middle: -0.16 } },
        selected: ["Index", "Middle"], thumb: "across" };
    case "finger2345":
      return { pose: { ...p, spread: SPREAD() }, selected: [...FINGERS], thumb: "along" };
    case "pinch12":
      return { pose: { ...p, fingers: { ...all(EXT), Index: [0.85, 0.75, 0.45] }, spread: { ...SPREAD(), Index: 0 },
        contact: { fingers: ["Index"], gap: 0.0 } }, selected: ["Index"], thumb: "pinch" };
    case "pinch12open":
      return { pose: { ...p, fingers: { ...all(EXT), Index: [0.7, 0.6, 0.35] }, spread: SPREAD(),
        contact: { fingers: ["Index"], gap: 0.025 } }, selected: ["Index"], thumb: "pinch" };
    case "pinchall":
      return { pose: { ...p, fingers: all([0.9, 0.55, 0.35]), contact: { fingers: ["Index", "Middle"], gap: 0.0 } },
        selected: [...FINGERS], thumb: "pinch" };
    case "cee12":
      return { pose: { ...p, fingers: { ...all(CLOSED), Index: [0.55, 0.75, 0.5] }, contact: { fingers: ["Index"], gap: 0.035 } },
        selected: ["Index"], thumb: "opposed" };
    case "cee12open":
      return { pose: { ...p, fingers: { ...all(CLOSED), Index: [0.4, 0.55, 0.35] }, contact: { fingers: ["Index"], gap: 0.06 } },
        selected: ["Index"], thumb: "opposed" };
    case "ceeall":
      return { pose: { ...p, fingers: all([0.5, 0.7, 0.45]), contact: { fingers: ["Index", "Middle"], gap: 0.04 } },
        selected: [...FINGERS], thumb: "opposed" };
    case "flat":
    default:
      return { pose: p, selected: [...FINGERS], thumb: "along" };
  }
}

/** Resolve a (possibly partial) HamNoSys hand configuration to joint angles. */
export function shapeFor(cfg: HandConfig | undefined): ShapePose {
  if (!cfg) return shapeFor({ handshape: "flat" });
  const { pose, selected, thumb } = base(cfg.handshape);
  let out: ShapePose = { ...pose, fingers: { ...pose.fingers }, spread: { ...pose.spread }, thumb: { ...THUMB[thumb] } };

  // specialfingers: which fingers are the selected ones (e.g. finger2 + specialfingers=5 -> little finger)
  if (cfg.specialfingers && selected.length && selected.length < 4) {
    const chosen = [...cfg.specialfingers].map((d) => DIGIT_TO_FINGER[d]).filter((f): f is Finger => !!f && f !== "Thumb");
    if (chosen.length) {
      const selPose = out.fingers[selected[0]];
      for (const f of FINGERS) out.fingers[f] = chosen.includes(f) ? [...selPose] as Joint3 : [...CLOSED] as Joint3;
      selected.splice(0, selected.length, ...chosen);
    }
  }
  if (cfg.mainbend) for (const f of selected) out.fingers[f] = [...BEND[cfg.mainbend]] as Joint3;
  if (cfg.thumbpos === "out") out.thumb = { ...THUMB.out };
  else if (cfg.thumbpos === "across") out.thumb = { ...(cfg.handshape === "fist" ? THUMB.enclosed : THUMB.across) };
  else if (cfg.thumbpos === "opposed") out.thumb = { ...THUMB.opposed };
  if (cfg.thumbenclosed) out.thumb = { ...THUMB.enclosed };
  for (const [d, b] of Object.entries(cfg.bends ?? {})) {
    const f = DIGIT_TO_FINGER[d];
    if (!b) continue;
    if (f === "Thumb") out.thumb.flex = [out.thumb.flex[0], BEND[b][1] * 0.6, BEND[b][2] * 0.6];
    else if (f) out.fingers[f] = [...BEND[b]] as Joint3;
  }
  if (cfg.ceeopening && out.contact) out.contact = { ...out.contact, gap: cfg.ceeopening === "tight" ? 0.015 : 0.06 };
  if (cfg.second && (cfg.second.handshape || cfg.second.thumbpos || cfg.second.mainbend)) {
    out = mixShape(out, shapeFor({ ...cfg, ...cfg.second, second: undefined }), 0.5); // "between" shapes
  }
  return out;
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export function mixShape(a: ShapePose, b: ShapePose, t: number, out?: ShapePose): ShapePose {
  const o: ShapePose = out ?? { fingers: all(EXT), spread: spread0(), thumb: { abduct: 0, flex: [0, 0, 0], roll: 0 } };
  for (const f of FINGERS) {
    for (let j = 0; j < 3; j++) o.fingers[f][j] = lerp(a.fingers[f][j], b.fingers[f][j], t);
    o.spread[f] = lerp(a.spread[f], b.spread[f], t);
  }
  o.thumb.abduct = lerp(a.thumb.abduct, b.thumb.abduct, t);
  o.thumb.roll = lerp(a.thumb.roll, b.thumb.roll, t);
  for (let j = 0; j < 3; j++) o.thumb.flex[j] = lerp(a.thumb.flex[j], b.thumb.flex[j], t);
  const c = t < 0.5 ? a.contact : b.contact;
  o.contact = c ? { fingers: c.fingers, gap: c.gap } : undefined;
  return o;
}

export const RELAXED: ShapePose = (() => {
  const s = shapeFor({ handshape: "flat" });
  for (const f of FINGERS) s.fingers[f] = [0.25, 0.35, 0.2];
  s.thumb = { abduct: 0.15, flex: [-0.15, 0.15, 0.1], roll: 0.1 };
  return s;
})();

export const newShape = (): ShapePose => mixShape(RELAXED, RELAXED, 0);
