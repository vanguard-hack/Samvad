import { LANGUAGES } from "@/i18n/languages"
import { fromSarvamCode } from "@/lib/api"

export type Role = "doctor" | "patient"
/** The language each person speaks (Samvad codes). Any two different languages. */
export type LanguagePair = Record<Role, string>

const ROLES: Role[] = ["doctor", "patient"]
const KNOWN = new Set(LANGUAGES.map((l) => l.code))

export const otherRole = (role: Role): Role => (role === "doctor" ? "patient" : "doctor")

/** Below this, Sarvam's language detection is a guess, so the turn is flagged for checking. */
const SURE = 0.5

/**
 * Languages Sarvam's detection reports for one another. Sarvam has no Bhojpuri model (it hears
 * Bhojpuri as Hindi), Urdu speech comes back as Hindi, and close neighbours get mixed up. Speech
 * detected as one language of a group may be any other language of that group.
 */
const SOUNDS_ALIKE: string[][] = [
  ["hi", "ur", "bho", "mai", "ne", "doi"],
  ["ur", "ks", "sd"],
  ["pa", "doi"],
  ["bn", "as"],
  ["as", "brx"],
  ["mr", "gom"],
]

/** Languages Sarvam can't recognise itself, and the model that hears them instead. */
export const HEARD_AS: Record<string, string> = { bho: "hi" }

const alike = (a: string, b: string) => a === b || SOUNDS_ALIKE.some((g) => g.includes(a) && g.includes(b))

/** True when Samvad can't reliably tell these two languages apart by ear (e.g. Hindi and Bhojpuri). */
export const soundAlike = (a: string, b: string) => a !== b && alike(a, b)

export type Attribution = {
  speaker: Role
  /** False when the speaker is a guess: the doctor should check it (and swap it if wrong). */
  sure: boolean
  /** What Sarvam detected, as a Samvad code; null when it detected none (or one Samvad doesn't know). */
  detected: string | null
  /** The language the utterance is taken to be in: it is translated from this and labelled with it. */
  language: string
}

/**
 * Who spoke, from the language Sarvam heard, for any pair of languages:
 * 1. one of the two languages: that person;
 * 2. a language that sounds like exactly one of them (Bhojpuri or Urdu heard as Hindi, Assamese as
 *    Bengali): that person;
 * 3. English said with confidence when neither person's language is English: the doctor, since
 *    doctors switch to English far more often than patients (flagged);
 * 4. anything else (often a short utterance Sarvam misheard, with no confidence): turns usually
 *    alternate, so whoever didn't speak last, the doctor if nobody has (flagged).
 * Every turn is flagged when the two languages sound alike, since detection can't separate them.
 * A missing confidence counts as unsure, as a missing transcript confidence does elsewhere.
 */
export function attributeSpeaker(language: string | null, confidence: number | null, pair: LanguagePair, last: Role | null): Attribution {
  const code = fromSarvamCode(language)
  const detected = code && KNOWN.has(code) ? code : null
  const confident = confidence !== null && confidence >= SURE
  const separable = !soundAlike(pair.doctor, pair.patient)

  if (detected) {
    const exact = ROLES.find((r) => pair[r] === detected)
    if (exact) return { speaker: exact, sure: confident && separable, detected, language: detected }
    const like = ROLES.filter((r) => alike(detected, pair[r]))
    if (like.length === 1) return { speaker: like[0], sure: confident && separable, detected, language: pair[like[0]] }
    if (detected === "en" && confident) return { speaker: "doctor", sure: false, detected, language: "en" }
  }
  const speaker = last ? otherRole(last) : "doctor"
  return { speaker, sure: false, detected, language: detected && confident ? detected : pair[speaker] }
}

/**
 * The language of a turn after the doctor swaps who said it: what Sarvam heard exactly stays (the
 * words are in that language); a language that was only assumed becomes the new speaker's.
 */
export function swappedLanguage(turn: { detected: string | null; language: string; langs: LanguagePair }, speaker: Role): string {
  return turn.detected === turn.language ? turn.language : turn.langs[speaker]
}
