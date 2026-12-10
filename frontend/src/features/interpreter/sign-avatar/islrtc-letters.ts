import type { BuiltSign, HandSpec } from "./builder"

/**
 * Letters rebuilt from the official ISL alphabet chart of the Indian Sign Language Research and
 * Training Centre (ISLRTC, Government of India: "English Alphabets in Indian Sign Language",
 * islrtc.nic.in): every letter but G. They replace Sign-Kit's letters, of which only C, G, L, V
 * and W matched the chart (its vowels are the British-style "touch a fingertip of the open hand",
 * and its two-handed letters didn't touch on this body). C, L, V and W are rebuilt too, so the
 * alphabet is one set solved for the avatar; Sign-Kit's G already matches and is kept.
 *
 * Where a drawing shows two hands, the hand on the drawing's left is the signer's left: the chart
 * draws hands as the signer sees their own (I, drawn on a face, is the only letter seen from the
 * front). The right hand is the one that moves or touches.
 *
 * Each is written as the chart draws it and solved for the avatar's body (see builder.ts).
 * Directions are the signer's: x to their left, y up, z toward the viewer. These are checked
 * against the chart by eye, not yet by an ISL signer.
 */

type Shape = Pick<HandSpec, "bend" | "thumb">
/** Index straight, the other fingers closed, thumb folded over them. */
const POINT: Shape = { bend: { Middle: 1, Ring: 1, Pinky: 1 }, thumb: { along: 0.35, palm: 0.9, side: 0.25 } }
/** Index and middle straight. */
const TWO: Shape = { bend: { Ring: 1, Pinky: 1 }, thumb: { along: 0.35, palm: 0.9, side: 0.15 } }
/** Index, middle and ring straight. */
const THREE: Shape = { bend: { Pinky: 1 }, thumb: { along: 0.35, palm: 0.9, side: 0.1 } }
/** All fingers straight, the thumb alongside them. */
const FLAT: Shape = { bend: {}, thumb: { along: 0.75, palm: 0.05, side: 0.35 } }
/** All fingers closed, the thumb folded across them toward the little finger. */
const FIST: Shape = { bend: { Index: 1, Middle: 1, Ring: 1, Pinky: 1 }, thumb: { along: 0.25, palm: 0.55, side: -0.8 } }
/** Fingers and thumb curved, as round a ball. */
const CUP: Shape = { bend: { Index: 0.45, Middle: 0.45, Ring: 0.45, Pinky: 0.45 }, thumb: { along: 0.35, palm: 0.85, side: 0.25 } }

/** The left index held up as a post for the right hand (D, K, P, Q, T). */
const LEFT_POST: HandSpec = { fingers: [0, 1, 0.1], palm: [-0.4, 0, 0.9], ...POINT, place: "wrist", at: { body: "chest", offset: [0.08, -0.12, 0] } }
/** The left hand open, fingers up, palm toward the right hand and the viewer (M, N, R). */
const LEFT_PALM: HandSpec = { fingers: [0, 1, 0.15], palm: [-0.6, 0, 0.8], ...FLAT, place: "wrist", at: { body: "chest", offset: [0.1, -0.12, 0] } }

/** The left hand's "L" for J: thumb up, index across toward the right hand, palm toward the signer. */
const J_LEFT: HandSpec = {
  fingers: [-1, 0.1, 0],
  palm: [0, 0, -1],
  bend: { Middle: 1, Ring: 1, Pinky: 1 },
  thumb: { along: 0.15, palm: 0, side: 1 },
  place: "wrist",
  at: { body: "chest", offset: [0.17, -0.03, 0] },
}
const J_RIGHT = (touch: "indexTip" | "indexBase" | "thumbTip"): HandSpec => ({
  fingers: [0.7, -0.45, -0.2],
  palm: [0, 0, -1],
  ...POINT,
  place: "indexTip",
  at: { hand: touch },
})

/** I: the index rises from below and to the side, its tip onto the cheek, palm toward the face. */
const I_HAND: Omit<HandSpec, "at"> = { fingers: [0.45, 0.85, 0.1], palm: [0.85, -0.3, -0.4], ...POINT, place: "indexTip" }

/** H: the left palm up and in, the right hand flat on it. */
const H_LEFT: HandSpec = { fingers: [-0.3, 0.2, 0.95], palm: [-0.3, 0.9, 0.1], ...FLAT, place: "wrist", at: { body: "chest", offset: [0.12, -0.1, -0.05] } }
const H_RIGHT: Omit<HandSpec, "at"> = { fingers: [0.3, 0.1, 0.95], palm: [0.2, -1, 0], ...FLAT, place: "palm" }
/** Y: the left index slanting up and out, the right index pointing up across to it. */
const Y_LEFT: HandSpec = { fingers: [0.35, 0.9, 0.1], palm: [0, 0, 1], ...POINT, place: "wrist", at: { body: "chest", offset: [0.05, -0.1, 0] } }
const Y_RIGHT: Omit<HandSpec, "at"> = { fingers: [0.6, 0.75, 0.25], palm: [0, 0, 1], ...POINT, place: "indexTip" }

export const ISLRTC_LETTERS: Record<string, BuiltSign> = {
  // Both fists, palms toward the viewer, thumbs up and in: the thumb tips meet in an arch.
  A: {
    built: [
      {
        left: {
          fingers: [0.2, 1, 0],
          palm: [0, 0, 1],
          bend: { Index: 1, Middle: 1, Ring: 1, Pinky: 1 },
          thumb: { along: 0.55, palm: 0, side: 1 },
          place: "thumbTip",
          at: { body: "chest", offset: [0, 0.06, 0] },
        },
        right: {
          fingers: [-0.2, 1, 0],
          palm: [0, 0, 1],
          bend: { Index: 1, Middle: 1, Ring: 1, Pinky: 1 },
          thumb: { along: 0.55, palm: 0, side: 1 },
          place: "thumbTip",
          at: { hand: "thumbTip" },
        },
      },
    ],
  },
  // Both index fingers up and in, their tips meeting in an upside-down V.
  E: {
    built: [
      {
        left: { fingers: [-0.55, 0.85, 0.1], palm: [0, 0, 1], ...POINT, place: "indexTip", at: { body: "chest", offset: [0, 0.1, 0] } },
        right: { fingers: [0.55, 0.85, 0.1], palm: [0, 0, 1], ...POINT, place: "indexTip", at: { hand: "indexTip" } },
      },
    ],
  },
  // The right index finger comes to the right cheek.
  I: {
    built: [
      { right: { ...I_HAND, at: { body: "rightCheek", offset: [-0.03, -0.03, 0.06] } } },
      { right: { ...I_HAND, at: { body: "rightCheek" } } },
    ],
  },
  // One hand: the fingers curve round to meet the thumb, an "O" facing the viewer.
  O: {
    built: [
      {
        right: {
          // Palm turned out, so the thumb is on the viewer's side and closes the ring in view.
          fingers: [0.05, 1, 0.1],
          palm: [-1, 0, 0.15],
          bend: { Index: 0.6, Middle: 0.6, Ring: 0.58, Pinky: 0.55 },
          thumb: { along: 0.55, palm: 0.85, side: 0 },
          place: "wrist",
          at: { body: "rightShoulder", offset: [0.07, -0.04, 0] },
        },
      },
    ],
  },
  // One hand up, palm out: the thumb and little finger stand up, the three fingers between them folded.
  U: {
    built: [
      {
        right: {
          fingers: [0, 1, 0.05],
          palm: [0, 0, 1],
          bend: { Index: 1, Middle: 1, Ring: 1 },
          thumb: { along: 1, palm: 0, side: 0.3 },
          place: "wrist",
          at: { body: "rightShoulder", offset: [0.04, -0.15, 0] },
        },
      },
    ],
  },
  // Left hand an "L"; the right index runs from the left index's tip to its base, then up the thumb.
  J: {
    built: [
      { left: J_LEFT, right: J_RIGHT("indexTip") },
      { left: J_LEFT, right: J_RIGHT("indexBase") },
      { left: J_LEFT, right: J_RIGHT("thumbTip") },
    ],
  },

  // Two cupped hands facing each other, fingertips meeting: the two loops of a B.
  B: {
    built: [
      {
        left: { fingers: [-0.2, 0.9, 0.4], palm: [-1, 0, 0.1], ...CUP, place: "middleTip", at: { body: "chest", offset: [0, 0.03, 0] } },
        right: { fingers: [0.2, 0.9, 0.4], palm: [1, 0, 0.1], ...CUP, place: "middleTip", at: { hand: "middleTip" } },
      },
    ],
  },
  // One hand curved into a C, its opening toward the viewer's side.
  C: {
    built: [
      {
        right: {
          fingers: [0.15, 0.95, 0.2],
          palm: [1, 0, 0.1],
          bend: { Index: 0.5, Middle: 0.5, Ring: 0.5, Pinky: 0.5 },
          thumb: { along: 0.45, palm: 0.7, side: 0.3 },
          place: "wrist",
          at: { body: "rightShoulder", offset: [0.07, -0.1, 0] },
        },
      },
    ],
  },
  // The right hand curves round the top of the left index: a D.
  D: {
    built: [
      {
        left: LEFT_POST,
        right: { fingers: [0.3, 0.9, 0.2], palm: [1, 0, 0.2], ...CUP, bend: { Index: 0.55, Middle: 0.55, Ring: 0.55, Pinky: 0.55 }, place: "indexTip", at: { hand: "indexTip", offset: [-0.005, 0.012, 0] } },
      },
    ],
  },
  // Index and middle fingers of the right hand laid across those of the left.
  F: {
    built: [
      {
        left: { fingers: [-0.85, 0.4, 0.25], palm: [0, -0.5, 0.85], ...TWO, place: "wrist", at: { body: "chest", offset: [0.13, -0.08, 0] } },
        right: { fingers: [0.85, 0.25, 0.3], palm: [0, -0.8, 0.6], ...TWO, place: "indexMid", at: { hand: "indexMid", offset: [0, 0.018, 0.012] } },
      },
    ],
  },
  // The right flat hand brushes across the open left palm, toward the wrist.
  H: {
    built: [
      { left: H_LEFT, right: { ...H_RIGHT, at: { hand: "palm", offset: [0, 0.025, 0.045] } } },
      { left: H_LEFT, right: { ...H_RIGHT, at: { hand: "palm", offset: [0, 0.025, -0.03] } } },
    ],
  },
  // The right index (and middle) comes down onto the tip of the raised left index.
  K: {
    built: [
      { left: LEFT_POST, right: { fingers: [0.35, -0.85, 0.2], palm: [0, 0, -1], ...POINT, place: "indexTip", at: { hand: "indexTip", offset: [0, 0.012, 0] } } },
    ],
  },
  // One hand: index up, thumb out to the side, an L.
  L: {
    built: [
      {
        right: {
          fingers: [0, 1, 0.1],
          palm: [0, 0, 1],
          bend: { Middle: 1, Ring: 1, Pinky: 1 },
          thumb: { along: 0.1, palm: 0, side: 1 },
          place: "wrist",
          at: { body: "rightShoulder", offset: [0.05, -0.15, 0] },
        },
      },
    ],
  },
  // Three fingers of the right hand laid on the open left palm.
  M: {
    built: [{ left: LEFT_PALM, right: { fingers: [0.25, 0.95, 0.1], palm: [0.6, 0, -0.8], ...THREE, place: "middleTip", at: { hand: "palm", offset: [-0.007, 0.045, 0.01] } } }],
  },
  // Two fingers of the right hand laid on the open left palm.
  N: {
    built: [{ left: LEFT_PALM, right: { fingers: [0.25, 0.95, 0.1], palm: [0.6, 0, -0.8], ...TWO, place: "middleTip", at: { hand: "palm", offset: [-0.007, 0.045, 0.01] } } }],
  },
  // The right index and thumb make a ring at the tip of the raised left index.
  P: {
    built: [
      {
        left: LEFT_POST,
        right: {
          fingers: [0.4, 0.85, 0.2],
          palm: [1, 0, 0.2],
          bend: { Index: 0.62, Middle: 0.15, Ring: 0.2, Pinky: 0.25 },
          thumb: { along: 0.6, palm: 0.75, side: 0.1 },
          place: "indexTip",
          at: { hand: "indexTip", offset: [0, 0.012, 0] },
        },
      },
    ],
  },
  // The right index and thumb pinch the tip of the raised left index from above.
  Q: {
    built: [
      {
        left: LEFT_POST,
        right: {
          fingers: [0.4, -0.6, 0.5],
          palm: [0.6, 0, -0.5],
          bend: { Index: 0.55, Middle: 1, Ring: 1, Pinky: 1 },
          thumb: { along: 0.6, palm: 0.75, side: 0.1 },
          place: "indexTip",
          at: { hand: "indexTip", offset: [-0.008, 0.01, 0.01] },
        },
      },
    ],
  },
  // The bent right index on the open left palm.
  R: {
    built: [
      {
        left: LEFT_PALM,
        right: { fingers: [0.7, 0.3, -0.3], palm: [0, -1, 0.2], bend: { Index: 0.5, Middle: 1, Ring: 1, Pinky: 1 }, thumb: FIST.thumb, place: "indexTip", at: { hand: "palm", offset: [-0.008, 0, 0.012] } },
      },
    ],
  },
  // Two fists, little fingers hooked together. (The chart's drawing is hard to read: check this one.)
  S: {
    built: [
      {
        left: { fingers: [-1, 0.1, 0], palm: [0, 0, 1], ...FIST, bend: { Index: 1, Middle: 1, Ring: 1, Pinky: 0.55 }, place: "wrist", at: { body: "chest", offset: [0.1, -0.12, 0] } },
        right: { fingers: [1, 0.1, 0], palm: [0, 0, -1], ...FIST, bend: { Index: 1, Middle: 1, Ring: 1, Pinky: 0.55 }, place: "pinkyTip", at: { hand: "pinkyTip", offset: [0, 0.012, 0] } },
      },
    ],
  },
  // The right index laid across the top of the raised left index: a T.
  T: {
    built: [{ left: LEFT_POST, right: { fingers: [1, 0.05, 0.1], palm: [0, -1, 0.1], ...POINT, place: "indexMid", at: { hand: "indexTip", offset: [0, 0.012, 0] } } }],
  },
  // One hand: index and middle fingers up and apart, a V.
  V: {
    built: [
      {
        right: {
          fingers: [0, 1, 0.05],
          palm: [0, 0, 1],
          bend: { Ring: 1, Pinky: 1 },
          thumb: { along: 0.3, palm: 0.9, side: -0.2 },
          place: "wrist",
          at: { body: "rightShoulder", offset: [0.04, -0.15, 0] },
        },
      },
    ],
  },
  // Two flat hands, fingers held together, crossing deep and low: the wrists wide apart.
  W: {
    built: [
      {
        left: { fingers: [-0.8, 0.55, 0.15], palm: [0, 0, 1], ...FLAT, spread: -0.08, place: "indexMid", at: { body: "chest", offset: [0, 0.05, 0] } },
        right: { fingers: [0.8, 0.55, 0.15], palm: [0, 0, 1], ...FLAT, spread: -0.08, place: "indexMid", at: { hand: "indexMid", offset: [0, 0, 0.02] } },
      },
    ],
  },
  // Two index fingers crossing.
  X: {
    built: [
      {
        left: { fingers: [-0.55, 0.8, 0.1], palm: [0, 0, 1], ...POINT, place: "indexMid", at: { body: "chest", offset: [0, 0.08, 0] } },
        right: { fingers: [0.55, 0.8, 0.1], palm: [0, 0, 1], ...POINT, place: "indexMid", at: { hand: "indexMid", offset: [0, 0, 0.018] } },
      },
    ],
  },
  // The right index against the slanting left index, then down it: the fork of a Y.
  Y: {
    built: [
      { left: Y_LEFT, right: { ...Y_RIGHT, at: { hand: "indexMid", offset: [0, 0, 0.022] } } },
      { left: Y_LEFT, right: { ...Y_RIGHT, at: { hand: "indexBase", offset: [0, 0, 0.022] } } },
    ],
  },
  // The right index pointing into the upright left hand.
  Z: {
    built: [
      {
        left: { fingers: [0, 1, 0.1], palm: [-1, 0, 0.15], ...FLAT, place: "wrist", at: { body: "chest", offset: [0.1, -0.1, 0] } },
        right: { fingers: [1, 0, 0.1], palm: [0, -1, 0], ...POINT, place: "indexTip", at: { hand: "palm", offset: [-0.012, 0.02, 0] } },
      },
    ],
  },
}
