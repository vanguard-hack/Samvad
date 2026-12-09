/**
 * The signs the avatar knows. A sign is a run of poses; a pose turns some joints to set angles
 * (radians, on the joint's x, y or z axis), all at once. Joint names are the avatar's Mixamo
 * skeleton, e.g. "mixamorigRightHandIndex1".
 *
 * EMPTY FOR NOW, on purpose. The plan is to port Sign-Kit's ISL alphabet and words
 * (github.com/spectre900/Sign-Kit-An-Avatar-based-ISL-Toolkit) once its authors allow it: the
 * repository has no license, so its sign data can't be copied until then. Until signs are added,
 * the avatar shows what would be signed and says it can't sign yet; it never makes signs up.
 */

export type Axis = "x" | "y" | "z"
export type JointAngle = [joint: string, axis: Axis, angle: number]
export type Pose = JointAngle[]
export type Sign = Pose[]

/** Fingerspelling: one sign per letter, A to Z. */
export const LETTERS: Partial<Record<string, Sign>> = {}

/** Whole-word signs, by the word in capitals. */
export const WORDS: Partial<Record<string, Sign>> = {}

export const HAS_SIGNS = Object.keys(LETTERS).length + Object.keys(WORDS).length > 0

/** One word of the sentence and how it is signed: as a word, spelled out, or (null) not at all. */
export type Planned = { word: string; signs: Sign[] | null }

/**
 * How a sentence is signed, word by word: a word sign when there is one, else its letters spelled
 * out. A word with anything that has no sign (a number, a letter outside A to Z) isn't signed.
 */
export function planSentence(text: string): Planned[] {
  return text
    .split(/\s+/)
    .map((raw) => raw.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ""))
    .filter(Boolean)
    .map((word) => {
      const key = word.toUpperCase()
      const whole = WORDS[key]
      if (whole) return { word, signs: [whole] }
      const letters = [...key].map((ch) => LETTERS[ch])
      return { word, signs: letters.every(Boolean) ? (letters as Sign[]) : null }
    })
}
