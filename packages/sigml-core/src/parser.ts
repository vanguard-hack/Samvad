import { parseXml, type XmlNode } from "./xml.js";
import type {
  Bend, BodyLocation, HandConfig, HandConstellation, HandSite, Handshape, Location,
  ManualSign, Motion, NonManual, Repetition, Sign, Size,
} from "./types.js";

const MOTION_TAGS = new Set([
  "directedmotion", "circularmotion", "wristmotion", "fingerplay", "nomotion",
  "tgt_motion", "rpt_motion", "par_motion", "seq_motion", "split_motion",
]);

const bool = (v?: string) => v === "true";

function readConfig(a: Record<string, string>): HandConfig {
  const c: HandConfig = {};
  if (a.handshape) c.handshape = a.handshape as Handshape;
  if (a.thumbpos) c.thumbpos = a.thumbpos as HandConfig["thumbpos"];
  if (a.mainbend) c.mainbend = a.mainbend as Bend;
  for (const d of [1, 2, 3, 4, 5] as const) {
    const b = a[`bend${d}`];
    if (b) (c.bends ??= {})[d] = b as Bend;
  }
  if (a.specialfingers) c.specialfingers = a.specialfingers;
  if (a.thumbenclosed) c.thumbenclosed = bool(a.thumbenclosed);
  if (a.ceeopening) c.ceeopening = a.ceeopening as HandConfig["ceeopening"];
  if (a.extfidir) c.extfidir = a.extfidir;
  if (a.palmor) c.palmor = a.palmor;
  const second: Record<string, string> = {};
  for (const [k, v] of Object.entries(a)) if (k.startsWith("second_")) second[k.slice(7)] = v;
  if (Object.keys(second).length) c.second = readConfig(second);
  return c;
}

/** Later partial configs override earlier ones (SiGML writes shape, extfidir, palmor separately). */
export function mergeConfig(base: HandConfig, next: HandConfig): HandConfig {
  return {
    ...base,
    ...next,
    bends: next.bends || base.bends ? { ...base.bends, ...next.bends } : undefined,
    second: next.second || base.second ? { ...base.second, ...next.second } : undefined,
  };
}

function readHandSite(n: XmlNode): HandSite {
  const a = n.attrs;
  const s: HandSite = { kind: "hand" };
  if (a.location) s.location = a.location;
  if (a.digits) s.digits = a.digits;
  if (a.side) s.side = a.side as HandSite["side"];
  if (a.contact) s.contact = a.contact as HandSite["contact"];
  if (a.second_location || a.second_digits) s.second = { location: a.second_location, digits: a.second_digits };
  return s;
}

function readBodyLocation(n: XmlNode): BodyLocation {
  const a = n.attrs;
  const l: BodyLocation = { kind: "body", location: a.location ?? "chest" };
  if (a.side) l.side = a.side as BodyLocation["side"];
  if (a.contact) l.contact = a.contact as BodyLocation["contact"];
  if (a.second_location) l.second = { location: a.second_location, side: a.second_side as BodyLocation["side"] };
  if (a.behind) l.behind = bool(a.behind);
  const hp = n.children.find((c) => c.name === "location_hand");
  if (hp) l.handPart = readHandSite(hp);
  return l;
}

function readLocation(n: XmlNode): Location {
  return n.name === "location_hand" ? readHandSite(n) : readBodyLocation(n);
}

function readConstellation(n: XmlNode): HandConstellation {
  const hands = n.children.filter((c) => c.name === "location_hand").map(readHandSite);
  const body = n.children.find((c) => c.name === "location_bodyarm");
  return {
    contact: n.attrs.contact as HandConstellation["contact"],
    dom: hands[0],
    nondom: hands[1] ?? hands[0],
    at: body ? readBodyLocation(body) : undefined,
  };
}

const size = (v?: string) => v as Size;

function readMotion(n: XmlNode, unsupported: string[]): Motion | null {
  const a = n.attrs;
  const timing = { fast: bool(a.fast) || undefined, slow: bool(a.slow) || undefined, halt: bool(a.halt) || undefined, rest: bool(a.rest) || undefined };
  const kids = () => n.children.map((c) => readMotion(c, unsupported)).filter((m): m is Motion => m !== null);
  switch (n.name) {
    case "directedmotion":
      return { type: "directed", direction: a.direction ?? "o", size: size(a.size), curve: a.curve,
        curveSize: size(a.curve_size), zigzag: a.zigzag_style as "wavy" | "zigzag" | undefined,
        zigzagSize: size(a.zigzag_size), secondDirection: a.second_direction, ...timing };
    case "circularmotion":
      return { type: "circular", axis: a.axis ?? "o", size: size(a.size), start: a.start, end: a.end, ...timing };
    case "wristmotion":
      return { type: "wrist", motion: (a.motion ?? "swinging") as "swinging", size: size(a.size), ...timing };
    case "fingerplay":
      return { type: "fingerplay", digits: a.digits, ...timing };
    case "nomotion":
      return { type: "nomotion" };
    case "tgt_motion": {
      const m: Extract<Motion, { type: "target" }> = { type: "target", ...timing };
      for (const c of n.children) {
        if (c.name === "handconfig") m.config = mergeConfig(m.config ?? {}, readConfig(c.attrs));
        else if (c.name === "split_handconfig") {
          const [d, nd] = c.children.filter((x) => x.name === "handconfig").map((x) => readConfig(x.attrs));
          m.splitConfig = [d ?? {}, nd ?? {}];
        } else if (c.name === "location_bodyarm" || c.name === "location_hand") m.location = readLocation(c);
        else if (c.name === "split_location") {
          const [d, nd] = c.children.map(readLocation);
          if (d) { m.location = d; m.splitLocation = [d, nd ?? d]; }
        }
        else if (c.name === "handconstellation") m.constellation = readConstellation(c);
        else if (MOTION_TAGS.has(c.name)) {
          const inner = readMotion(c, unsupported);
          if (inner) (m.motions ??= []).push(inner);
        } else if (c.name !== "changeposture") unsupported.push(`tgt_motion/${c.name}`);
      }
      return m;
    }
    case "rpt_motion": {
      const inner = kids();
      if (!inner.length) return null;
      return { type: "repeat", motion: inner.length === 1 ? inner[0] : { type: "sequence", motions: inner },
        repetition: (a.repetition ?? "fromstart") as Repetition, alternating: bool(a.alternating) || undefined };
    }
    case "par_motion":
      return { type: "parallel", motions: kids() };
    case "seq_motion":
      return { type: "sequence", motions: kids() };
    case "split_motion": {
      const [d, nd] = kids();
      return d ? { type: "split", dom: d, nondom: nd ?? { type: "nomotion" } } : null;
    }
    default:
      unsupported.push(n.name);
      return null;
  }
}

function readManual(n: XmlNode, unsupported: string[]): ManualSign {
  const a = n.attrs;
  const m: ManualSign = {
    bothHands: bool(a.both_hands),
    symmetry: { lr: bool(a.lr_symm) || undefined, oi: bool(a.oi_symm) || undefined,
      ud: bool(a.ud_symm) || undefined, outOfPhase: bool(a.outofphase) || undefined },
    dom: {},
    motions: [],
  };
  for (const c of n.children) {
    if (MOTION_TAGS.has(c.name)) {
      const mo = readMotion(c, unsupported);
      if (mo) m.motions.push(mo);
      continue;
    }
    switch (c.name) {
      case "handconfig":
        m.dom = mergeConfig(m.dom, readConfig(c.attrs));
        break;
      case "split_handconfig": {
        const [d, nd] = c.children.filter((x) => x.name === "handconfig").map((x) => readConfig(x.attrs));
        if (d) m.dom = mergeConfig(m.dom, d);
        if (nd) m.nondom = mergeConfig(m.nondom ?? {}, nd);
        break;
      }
      case "location_bodyarm":
      case "location_hand":
        m.domLocation = readLocation(c);
        break;
      case "split_location": {
        const [d, nd] = c.children.map(readLocation);
        if (d) m.domLocation = d;
        if (nd) m.nondomLocation = nd;
        break;
      }
      case "handconstellation":
        m.constellation = readConstellation(c);
        break;
      default:
        unsupported.push(c.name);
    }
  }
  return m;
}

function readNonManual(n: XmlNode | undefined): NonManual {
  const out: NonManual = {};
  if (!n) return out;
  const walk = (x: XmlNode) => {
    if (x.name === "mouth_picture") out.mouthPicture = x.attrs.picture;
    if (x.name === "eye_brows") out.eyebrows = x.attrs.movement;
    if (x.name === "head_movement") out.head = x.attrs.movement;
    if (x.name === "eye_gaze") out.eyegaze = x.attrs.direction;
    x.children.forEach(walk);
  };
  walk(n);
  return out;
}

/**
 * Parse a gestural SiGML document into signs (a document may hold several signs).
 * Throws SigmlSyntaxError on malformed XML; unknown elements are reported in `unsupported`.
 */
export function parseSigml(source: string): Sign[] {
  const doc = parseXml(source);
  const signs: Sign[] = [];
  const visit = (n: XmlNode) => {
    if (n.name === "hamgestural_sign") {
      const unsupported: string[] = [];
      const manual = n.children.find((c) => c.name === "sign_manual");
      signs.push({
        gloss: n.attrs.gloss ?? "",
        manual: manual ? readManual(manual, unsupported)
          : { bothHands: false, symmetry: {}, dom: {}, motions: [] },
        nonManual: readNonManual(n.children.find((c) => c.name === "sign_nonmanual")),
        unsupported,
      });
      return;
    }
    if (n.name === "hns_sign") throw new Error("H-SiGML (hns_sign) must be converted to gestural SiGML first; see tools/README.md");
    n.children.forEach(visit);
  };
  visit(doc);
  return signs;
}
