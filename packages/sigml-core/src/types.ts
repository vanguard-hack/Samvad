/**
 * Typed model of gestural SiGML (the HamNoSys-derived notation used by the ISL dictionary
 * shared by text_to_isl / AudioToSignLanguageConverter / Text-to-Sign-Language).
 *
 * Conventions (HamNoSys): signer-centred directions
 *   u = up, d = down, l = signer's left, r = signer's right, o = out (away from body), i = in.
 * The dominant hand is the signer's right hand.
 */

export type Vec3 = readonly [number, number, number];

export type Handshape =
  | "fist" | "flat" | "finger2" | "finger23" | "finger23spread" | "finger2345"
  | "pinch12" | "pinch12open" | "pinchall" | "cee12" | "cee12open" | "ceeall";

export type Bend = "bent" | "round" | "hooked" | "dblbent" | "dblhooked";
export type ThumbPos = "out" | "across" | "opposed";

/** A (possibly partial) hand configuration: shape and/or orientation. */
export interface HandConfig {
  handshape?: Handshape;
  thumbpos?: ThumbPos;
  mainbend?: Bend;
  /** per-digit bends: 1 = thumb ... 5 = little finger */
  bends?: Partial<Record<1 | 2 | 3 | 4 | 5, Bend>>;
  specialfingers?: string; // which fingers are "selected" for finger2-type shapes, e.g. "5"
  thumbenclosed?: boolean;
  ceeopening?: "slack" | "tight";
  /** in-between configuration ("halfway to second_*") */
  second?: Omit<HandConfig, "second">;
  /** extended finger direction, e.g. "uo" */
  extfidir?: string;
  /** palm orientation, e.g. "dl" */
  palmor?: string;
}

export type Contact = "touch" | "close" | "armextended" | "interlock" | undefined;
export type Side = "right_at" | "right_beside" | "left_at" | "left_beside";

export interface BodyLocation {
  kind: "body";
  location: string; // chest, chin, forehead, ...
  side?: Side;
  contact?: Contact;
  /** midpoint between location and second_location */
  second?: { location: string; side?: Side };
  behind?: boolean;
  /** which part of the hand makes the contact (location_hand inside location_bodyarm) */
  handPart?: HandSite;
}

export interface HandSite {
  kind: "hand";
  location?: string; // palm, tip, nail, midjoint, pinkyside, thumbside, handback, ...
  digits?: string; // "2", "23", ...
  side?: "palmar" | "dorsal";
  contact?: Contact;
  second?: { location?: string; digits?: string };
}

export type Location = BodyLocation | HandSite;

export interface HandConstellation {
  contact?: Contact;
  dom?: HandSite; // site on the dominant hand
  nondom?: HandSite; // site on the non-dominant hand it relates to
  at?: BodyLocation; // where the pair is held
}

export type Size = "small" | "big" | undefined;
export interface MotionTiming { fast?: boolean; slow?: boolean; halt?: boolean; rest?: boolean; }

export type Motion =
  | ({ type: "directed"; direction: string; size?: Size; curve?: string; curveSize?: Size;
      zigzag?: "wavy" | "zigzag"; zigzagSize?: Size; secondDirection?: string } & MotionTiming)
  | ({ type: "circular"; axis: string; size?: Size; start?: string; end?: string } & MotionTiming)
  | ({ type: "wrist"; motion: "swinging" | "nodding" | "twisting" | "stircw" | "stirccw"; size?: Size } & MotionTiming)
  | ({ type: "fingerplay"; digits?: string } & MotionTiming)
  | { type: "nomotion" }
  | ({ type: "target"; config?: HandConfig; splitConfig?: [HandConfig, HandConfig];
      location?: Location; constellation?: HandConstellation;
      /** per-hand target locations (dominant, non-dominant) */ splitLocation?: [Location, Location];
      /** motions performed while changing posture */ motions?: Motion[] } & MotionTiming)
  | { type: "repeat"; motion: Motion; repetition: Repetition; alternating?: boolean }
  | { type: "parallel"; motions: Motion[] }
  | { type: "sequence"; motions: Motion[] }
  | { type: "split"; dom: Motion; nondom: Motion }
  /** planner-internal: keep a static hand in step with the moving hand */
  | { type: "pause"; duration: number; target?: { config?: HandConfig; location?: Location } };

export type Repetition = "fromstart" | "fromstart_several" | "continue" | "continue_several" | "reverse";

export interface Symmetry { lr?: boolean; oi?: boolean; ud?: boolean; outOfPhase?: boolean; }

/** Initial posture + motion list, exactly as written in the notation. */
export interface ManualSign {
  bothHands: boolean;
  symmetry: Symmetry;
  dom: HandConfig;
  nondom?: HandConfig; // from split_handconfig
  domLocation?: Location;
  nondomLocation?: Location;
  constellation?: HandConstellation;
  motions: Motion[];
}

export interface NonManual {
  mouthPicture?: string;
  eyebrows?: string;
  head?: string;
  eyegaze?: string;
}

export interface Sign {
  gloss: string;
  manual: ManualSign;
  nonManual: NonManual;
  /** notation features this engine does not render yet (for QA dashboards) */
  unsupported: string[];
}
