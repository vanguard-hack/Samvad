// Sarvam bulbul:v3 voices with Sarvam's own gender and style for each, as listed on
// docs.sarvam.ai/api/api-guides-tutorials/text-to-speech/voices ("Bulbul v3 Male / Female Voices").
import type { SpeechSettings } from "@/features/settings/speech-settings"

export type VoiceStyle =
  | "confidentBold"
  | "modernCrisp"
  | "deepAuthoritative"
  | "steadyTrustworthy"
  | "casualRelatable"
  | "richMature"
  | "clearProfessional"
  | "richCinematic"
  | "traditionalNarrative"
  | "contemporaryStorytelling"
  | "warmReassuring"
  | "cheerfulUpbeat"
  | "calmComposed"
  | "trustworthyDependable"
  | "confidentAuthoritative"
  | "versatileAdaptable"
  | "youthfulEnergetic"
  | "balancedNatural"
  | "expressiveLively"
  | "cheerfulEngaging"
  | "energeticWarm"
  | "polishedArticulate"
  | "gentleSoothing"
  | "friendlyModern"
  | "sweetMelodious"
  | "pleasantSoothing"
  | "gracefulArticulate"
  | "elegantRefined"
  | "dramatic"

export type VoiceInfo = { gender: "female" | "male"; style: VoiceStyle }

export const VOICE_INFO: Record<SpeechSettings["voice"], VoiceInfo> = {
  // Female
  ishita: { gender: "female", style: "polishedArticulate" },
  ritu: { gender: "female", style: "expressiveLively" },
  priya: { gender: "female", style: "cheerfulEngaging" },
  neha: { gender: "female", style: "energeticWarm" },
  pooja: { gender: "female", style: "cheerfulEngaging" },
  simran: { gender: "female", style: "richMature" },
  kavya: { gender: "female", style: "polishedArticulate" },
  shreya: { gender: "female", style: "energeticWarm" },
  roopa: { gender: "female", style: "gentleSoothing" },
  tanya: { gender: "female", style: "friendlyModern" },
  shruti: { gender: "female", style: "sweetMelodious" },
  suhani: { gender: "female", style: "pleasantSoothing" },
  kavitha: { gender: "female", style: "gracefulArticulate" },
  rupali: { gender: "female", style: "elegantRefined" },
  // Male
  shubh: { gender: "male", style: "confidentBold" },
  aditya: { gender: "male", style: "modernCrisp" },
  rahul: { gender: "male", style: "deepAuthoritative" },
  rohan: { gender: "male", style: "confidentBold" },
  amit: { gender: "male", style: "steadyTrustworthy" },
  dev: { gender: "male", style: "casualRelatable" },
  ratan: { gender: "male", style: "richMature" },
  // Sarvam: "a deep, dramatic tone suited to suspense or villain characters … not recommended as a neutral default".
  varun: { gender: "male", style: "dramatic" },
  manan: { gender: "male", style: "clearProfessional" },
  sumit: { gender: "male", style: "deepAuthoritative" },
  kabir: { gender: "male", style: "richCinematic" },
  aayan: { gender: "male", style: "clearProfessional" },
  ashutosh: { gender: "male", style: "traditionalNarrative" },
  advait: { gender: "male", style: "contemporaryStorytelling" },
  anand: { gender: "male", style: "warmReassuring" },
  tarun: { gender: "male", style: "clearProfessional" },
  sunny: { gender: "male", style: "cheerfulUpbeat" },
  mani: { gender: "male", style: "calmComposed" },
  gokul: { gender: "male", style: "trustworthyDependable" },
  vijay: { gender: "male", style: "confidentAuthoritative" },
  mohit: { gender: "male", style: "versatileAdaptable" },
  rehan: { gender: "male", style: "youthfulEnergetic" },
  soham: { gender: "male", style: "balancedNatural" },
}
