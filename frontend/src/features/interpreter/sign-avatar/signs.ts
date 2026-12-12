import type { BuiltSign } from "./builder"
import { INCLUDE_WORDS } from "./include-words"
import { ISLRTC_LETTERS } from "./islrtc-letters"
import { ISLRTC_NUMBERS } from "./islrtc-numbers"
import { SIGN_KIT_LETTERS, SIGN_KIT_WORDS } from "./sign-kit-signs"
import { numbersToDigits } from "../numbers"

/**
 * The signs the avatar knows. A sign is a run of poses; a pose turns some joints to set angles
 * (radians, on the joint's x, y or z axis), all at once. Joint names are Mixamo's, e.g.
 * "mixamorigRightHandIndex1", and angles are for a skeleton whose joints all at 0 make a T-pose
 * (Sign-Kit's ybot); the engine retargets them to the avatar.
 *
 * Where they come from: the alphabet from the official ISLRTC chart (islrtc-letters.ts; G is still
 * Sign-Kit's, see sign-kit-signs.ts), the digits from ISLRTC's numbers chart (islrtc-numbers.ts),
 * and whole words recorded from deaf signers in the INCLUDE dataset (include-words.ts), with
 * Sign-Kit's few words where INCLUDE has none. The ISLRTC and INCLUDE signs are descriptions
 * rather than angles, solved for the avatar's body. Anything else isn't signed and is said so on
 * screen: the avatar never makes signs up.
 */

export type Axis = "x" | "y" | "z"
export type JointAngle = [joint: string, axis: Axis, angle: number]
export type Pose = JointAngle[]
export type Sign = Pose[]
/** A sign as angles, or as a description the engine solves for its avatar. */
export type AnySign = Sign | BuiltSign

/** Fingerspelling: one sign per letter, A to Z. */
export const LETTERS: Partial<Record<string, AnySign>> = { ...SIGN_KIT_LETTERS, ...ISLRTC_LETTERS }

/** The digits 0 to 9, one sign each. */
export const DIGITS: Partial<Record<string, AnySign>> = ISLRTC_NUMBERS

/**
 * Whole-word signs, by the word (or phrase) in capitals. INCLUDE's, recorded from deaf signers,
 * win over Sign-Kit's where both have a word (YOU).
 */
export const WORDS: Partial<Record<string, AnySign>> = { ...SIGN_KIT_WORDS, ...INCLUDE_WORDS }

export const HAS_SIGNS = Object.keys(LETTERS).length + Object.keys(DIGITS).length + Object.keys(WORDS).length > 0

/**
 * Every way a word sign can be found in a sentence. Most are their own key; a key that names two
 * words ("STREET OR ROAD", "BIG LARGE") is found by either, and a qualifier in brackets is dropped
 * unless that would clash with another sign ("SECOND (NUMBER)" stays apart from "SECOND").
 */
const PHRASES: Map<string, AnySign> = (() => {
  const map = new Map<string, AnySign>()
  for (const [key, sign] of Object.entries(WORDS)) if (sign) map.set(key, sign)
  for (const [key, sign] of Object.entries(WORDS)) {
    if (!sign) continue
    const plain = key.replace(/\s*\(.*\)\s*/g, "").trim()
    const parts = plain.includes(" OR ") ? plain.split(" OR ") : /^(BIG LARGE|SMALL LITTLE)$/.test(plain) ? plain.split(" ") : [plain]
    for (const alias of parts) if (alias && !map.has(alias)) map.set(alias, sign)
  }
  // English has no plural "you": "you all" is how a translation would say it.
  const youPlural = WORDS["YOU (PLURAL)"]
  if (youPlural && !map.has("YOU ALL")) map.set("YOU ALL", youPlural)
  return map
})()
/** The most words a phrase sign spans ("HOW ARE YOU"). */
const LONGEST = Math.max(1, ...[...PHRASES.keys()].map((k) => k.split(" ").length))

/** One word (or phrase) of the sentence and how it is signed: whole, spelled out, or (null) not at all. */
export type Planned = { word: string; signs: AnySign[] | null }

/**
 * How a sentence is signed: a word or phrase sign when there is one (the longest phrase first,
 * so "thank you" is one sign), else spelled out letter by letter and digit by digit (a number too:
 * 120 is 1, 2, 0, as the chart only gives 0 to 9). A word with anything that has no sign (a decimal
 * point, a slash, a letter outside A to Z) isn't signed.
 */
export function planSentence(text: string): Planned[] {
  // "one" is signed as the digit 1, never spelled O-N-E.
  const words = numbersToDigits(text)
    .split(/\s+/)
    .map((raw) => raw.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ""))
    .filter(Boolean)
  const plan: Planned[] = []
  for (let i = 0; i < words.length; ) {
    let matched = false
    for (let n = Math.min(LONGEST, words.length - i); n >= 1; n--) {
      const phrase = words.slice(i, i + n)
      const sign = PHRASES.get(phrase.join(" ").toUpperCase())
      if (sign) {
        plan.push({ word: phrase.join(" "), signs: [sign] })
        i += n
        matched = true
        break
      }
    }
    if (matched) continue
    const word = words[i++]
    const letters = [...word.toUpperCase()].map((ch) => LETTERS[ch] ?? DIGITS[ch])
    plan.push({ word, signs: letters.every(Boolean) ? (letters as AnySign[]) : null })
  }
  return plan
}
