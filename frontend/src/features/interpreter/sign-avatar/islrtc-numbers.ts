import type { BuiltSign, HandSpec } from "./builder"

/**
 * The digits 0 to 9, from the official ISLRTC chart "Numbers in Indian Sign Language" (Indian Sign
 * Language Research and Training Centre, Government of India; Sign Language Day material on
 * islrtc.nic.in). One right hand each, held up in front of the shoulder, palm to the viewer unless
 * said otherwise: 1 to 5 count on the fingers; 6 to 9 and 0 are shapes of their own.
 *
 * Directions are the signer's: x to their left, y up, z toward the viewer. A right hand with its
 * palm to the viewer has its thumb on the signer's left (+x). Checked against the chart by eye,
 * not yet by an ISL signer.
 */

/** Hand up, fingers to the sky, palm to the viewer, in front of the right shoulder. */
const UP: Omit<HandSpec, "bend"> = {
  fingers: [0, 1, 0.05],
  palm: [0, 0, 1],
  place: "wrist",
  at: { body: "rightShoulder", offset: [0.04, -0.15, 0] },
}
/** The thumb laid over the folded fingers. */
const THUMB_OVER = { along: 0.3, palm: 0.75, side: -0.6 }
/** The thumb holding down the folded ring and little fingers. */
const THUMB_HOLD = { along: 0.25, palm: 0.75, side: -0.75 }
/** The thumb straight out to its side. */
const THUMB_OUT = { along: 0.45, palm: 0, side: 1 }

export const ISLRTC_NUMBERS: Record<string, BuiltSign> = {
  // The index finger up; the others folded, the thumb over them.
  "1": { built: [{ right: { ...UP, bend: { Middle: 1, Ring: 1, Pinky: 1 }, thumb: THUMB_OVER } }] },
  // Index and middle fingers up and apart; the thumb holds the other two down.
  "2": { built: [{ right: { ...UP, bend: { Ring: 1, Pinky: 1 }, spread: 0.3, thumb: THUMB_HOLD } }] },
  // Index, middle and ring fingers up and apart; the thumb holds the little finger down.
  "3": { built: [{ right: { ...UP, bend: { Pinky: 1 }, spread: 0.24, thumb: { along: 0.2, palm: 0.7, side: -0.85 } } }] },
  // Four fingers up and apart; the thumb folded across the palm.
  "4": { built: [{ right: { ...UP, bend: {}, spread: 0.22, thumb: { along: 0.3, palm: 0.5, side: -0.8 } } }] },
  // The whole hand open, fingers apart, the thumb out.
  "5": { built: [{ right: { ...UP, bend: {}, spread: 0.26, thumb: THUMB_OUT } }] },
  // The little finger up; the other three folded, the thumb over them.
  "6": { built: [{ right: { ...UP, bend: { Index: 1, Middle: 1, Ring: 1 }, thumb: THUMB_OVER } }] },
  // A fist with the little finger up, bent over near its tip toward the thumb side: the stroke of
  // a 7. A finger bends toward the palm, so the palm is turned toward the thumb side (and partly
  // to the viewer) for the bend to show across, as in the chart.
  "7": {
    built: [
      {
        right: {
          ...UP,
          palm: [0.75, 0, 0.65],
          bend: { Index: 1, Middle: 1, Ring: 1 },
          // Standing up above the fist, its top two joints bent over (knuckle, middle joint, last joint).
          joints: { Pinky: [0, 0.8, 0.8] },
          thumb: THUMB_OVER,
        },
      },
    ],
  },
  // Index and middle fingers up and apart and the thumb out; the ring and little fingers folded tight.
  "8": { built: [{ right: { ...UP, bend: { Ring: 1, Pinky: 1 }, spread: 0.3, thumb: THUMB_OUT } }] },
  // The forearm lies flat across the body, the hand at the signer's right with the fingers curled
  // into a loop and the thumb hanging straight down below it: the shape of a 9. The palm faces the
  // signer, so the thumb side is down; the elbow is held in toward the middle so the forearm runs
  // across, as in the chart.
  "9": {
    built: [
      {
        right: {
          fingers: [-1, 0, 0.05],
          palm: [0, -0.2, -0.98],
          bend: { Index: 0.72, Middle: 0.74, Ring: 0.76, Pinky: 0.78 },
          thumb: { along: 0, palm: 0, side: 1 },
          elbow: [0.7, -0.45, 0.35],
          place: "wrist",
          at: { body: "chest", offset: [-0.06, 0.06, 0.02] },
        },
      },
    ],
  },
  // The fingers curve round to meet the thumb tip in a ring, the palm turned toward the thumb
  // side so the ring faces the viewer.
  "0": {
    built: [
      {
        right: {
          ...UP,
          palm: [0.9, 0, 0.4],
          bend: { Index: 0.6, Middle: 0.6, Ring: 0.58, Pinky: 0.55 },
          thumb: { along: 0.55, palm: 0.85, side: 0 },
        },
      },
    ],
  },
}
