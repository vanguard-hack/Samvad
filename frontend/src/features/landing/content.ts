/**
 * Copy and data for the public landing page (signed-out visitors at "/").
 * English only: the page is written for the hackathon jury. Every claim here
 * comes from the README and PRODUCT.md; demo lines are labelled as samples.
 */
import { LANGUAGES } from "@/i18n/languages"
import type { BrandName } from "./brand-logos"

export const LIVE_APP_URL = "https://samvad-production-6a445ae6.up.railway.app"
export const REPO_URL = "https://github.com/vanguard-hack/Samvad"
/** The team's hackathon round documents (idea, prompt, impact). Shared as "anyone with the link". */
export const DRIVE_URL = "https://drive.google.com/drive/folders/1Dbxc4oTPWRL1o7bKhWSMRJUJ0TCU9w3c?usp=sharing"
export const WISPR_URL = "https://wisprflow.ai"

export const NAV_LINKS = [
  { href: "#how-it-works", label: "How it works" },
  { href: "#languages", label: "Languages" },
  { href: "#safety", label: "Safety" },
  { href: "#wispr-flow", label: "Wispr Flow" },
  { href: "#tech", label: "Tech" },
  { href: "#faq", label: "FAQ" },
  { href: "#team", label: "Team" },
] as const

/** One turn of the sample consultation played by the hero. */
export type DemoTurn = {
  speaker: "doctor" | "patient"
  original: string
  translation: string
  /** A safety behaviour this turn shows, in one line. */
  note?: string
}

export const DEMO_TURNS: readonly DemoTurn[] = [
  {
    speaker: "doctor",
    original: "Hello. What brings you in today?",
    translation: "नमस्ते। आज आप किस वजह से आए हैं?",
  },
  {
    speaker: "patient",
    original: "तीन दिन से बुखार है, और सिर में दर्द भी है।",
    translation: "I’ve had a fever for three days, and a headache too.",
  },
  {
    speaker: "doctor",
    original: "Are you taking any medicine for it?",
    translation: "क्या आप इसके लिए कोई दवा ले रहे हैं?",
  },
  {
    speaker: "patient",
    original: "हाँ, Dolo 650 ले रहा हूँ। BP की गोली भी लेता हूँ।",
    translation: "Yes, I’m taking Dolo 650. I also take a BP tablet.",
    note: "Kept as spoken: “Dolo 650”, “BP”",
  },
  {
    speaker: "doctor",
    original: "Keep taking Dolo 650 twice a day for two more days.",
    translation: "Dolo 650 दिन में दो बार, दो दिन और लेते रहिए।",
    note: "Spoken as “डोलो छह सौ पचास”, so the dose is never misread",
  },
]

export const SPEAKER_LABEL = { doctor: "Doctor · English", patient: "Patient · Hindi" } as const

/** Every language Samvad offers, in the app’s own order. */
export const LANDING_LANGUAGES = LANGUAGES.map((l) => ({
  code: l.code,
  english: l.englishName,
  native: l.nativeName,
  dir: l.dir,
  voice: l.voice,
}))
export const VOICE_COUNT = LANDING_LANGUAGES.filter((l) => l.voice).length

export const STEPS = [
  {
    title: "Register by voice",
    body: "Samvad asks each question aloud in the patient’s language and fills the form. Claude corrects speech slips before a field is filled, and the patient’s exact words are kept beside the answers.",
  },
  {
    title: "Interpret live",
    body: "Both people speak normally. Samvad tells who is talking from the language they speak, waits for a short pause, then says the translation aloud in the listener’s language.",
  },
  {
    title: "Draft the report",
    body: "Samvad drafts the report from the consultation’s Wispr Flow transcript, the patient record and earlier visits. The doctor edits, approves and freezes it. Bilingual for Hindi, Kannada and Tamil patients.",
  },
  {
    title: "Write the prescription",
    body: "The doctor writes it, never the AI. Only the doctor’s free text is translated. Medicine names and doses never are, and a translation that changes a number is refused.",
  },
  {
    title: "Keep the queue moving",
    body: "The home screen is a work queue: Needs action, In progress, Waiting, Completed. Search, filter and sort by urgency. The doctor sets severity; Samvad never does.",
  },
] as const

export const NEVER = [
  {
    title: "Decide for the doctor.",
    body: "Samvad never diagnoses, prescribes or sets a patient’s severity. Reports and prescriptions wait for the doctor’s approval.",
  },
  {
    title: "Guess.",
    body: "An answer it can’t understand is asked again, up to three times, then left for the doctor.",
  },
  {
    title: "Fake a voice.",
    body: "A language without a Samvad voice gets the translation as text, never a stand-in voice borrowed from a neighbouring language.",
  },
  {
    title: "Translate a dose.",
    body: "Medicine names and doses stay exactly as the doctor wrote them. A translation that changes a number is refused.",
  },
  {
    title: "Drop the patient’s words.",
    body: "What the patient said is stored as spoken, code-mixed English like “sugar” or “BP” included, beside the translation.",
  },
  {
    title: "Keep a patient who said no.",
    body: "If a patient declines consent, nothing is stored. They exist only in that browser tab, and their audio is discarded.",
  },
] as const

export const WISPR_USES = [
  {
    title: "Consultation reports",
    body: "Samvad finds the consultation’s video call in Wispr Flow, reads the whole transcript and drafts the report from what was actually said. The report names its sources.",
  },
  {
    title: "The assistant’s memory",
    body: "Ask “What did we discuss with Mr. Rao last week?” The assistant searches your Wispr Flow meetings and notes, recaps them and quotes the transcript.",
  },
  {
    title: "Dictation anywhere",
    body: "Wispr Flow’s dictation types straight into any Samvad text box: notes, prescriptions and report sections.",
  },
] as const

/** Deaf patient mode, as built (features/interpreter/sign-avatar). */
export const ISL_FACTS = [
  "Letters A to Z and digits 0 to 9 from ISLRTC’s official charts",
  "262 word signs from AI4Bharat’s INCLUDE dataset",
  "Any other word fingerspelled; numbers signed digit by digit",
] as const

/** Offline mode, as built (docs/offline-mode.md). Translation is not offline: say so. */
export const OFFLINE_FACTS = [
  "Speech recognition in 22 Indian languages (English needs the internet)",
  "Offline voices in 9 languages, female or male",
  "Switches back to the online services by itself",
] as const

export const ASSISTANT_ASKS = [
  "Show me the patients who need action",
  "Open Ramesh Kumar’s record",
  "मेरी अगली consultation कब है?",
  "Register a new patient in Tamil",
] as const

export const SERVICES: { name: string; logo: BrandName; href: string; role: string }[] = [
  { name: "Sarvam AI", logo: "sarvam", href: "https://www.sarvam.ai", role: "Speech to text (saaras:v4) in 22 languages plus English, text to speech (bulbul:v3)" },
  { name: "Claude on Amazon Bedrock", logo: "claude", href: "https://aws.amazon.com/bedrock/anthropic/", role: "Translation, voice registration, the assistant and report drafts (Sonnet 4.6)" },
  { name: "Supabase", logo: "supabase", href: "https://supabase.com", role: "Doctor sign-in, Postgres with row-level security, private audio storage" },
  { name: "Wispr Flow MCP", logo: "wispr", href: WISPR_URL, role: "Meetings, transcripts and notes, read-only, OAuth sign-in" },
  { name: "Google Calendar", logo: "googlecalendar", href: "https://workspace.google.com/products/calendar/", role: "Consultations with Google Meet links" },
]

/** The rest of the stack, each linked to its home page. */
export const STACK: { name: string; logo: BrandName; href: string }[] = [
  { name: "React 19", logo: "react", href: "https://react.dev" },
  { name: "TypeScript", logo: "typescript", href: "https://www.typescriptlang.org" },
  { name: "Vite", logo: "vite", href: "https://vite.dev" },
  { name: "Tailwind CSS v4", logo: "tailwind", href: "https://tailwindcss.com" },
  { name: "shadcn/ui", logo: "shadcn", href: "https://ui.shadcn.com" },
  { name: "FastAPI", logo: "fastapi", href: "https://fastapi.tiangolo.com" },
  { name: "Python 3.12", logo: "python", href: "https://www.python.org" },
  { name: "Docker", logo: "docker", href: "https://www.docker.com" },
  { name: "Railway", logo: "railway", href: "https://railway.com" },
]

export const TEAM = [
  { name: "Deepu John", role: "Team leader", github: "deeppss" },
  { name: "Aditya Namjoshi", role: "Contributor", github: "gittcoder" },
  { name: "Riddhishwar S", role: "Contributor", github: "Senthil-Riddhish" },
] as const

export const RUN_LOCALLY = `git clone ${REPO_URL}.git
cd Samvad
docker compose up --build`

/** The FAQ. Every answer restates a fact already on this page or in PRODUCT.md; nothing new is claimed. */
export const FAQ: { q: string; a: string }[] = [
  {
    q: "Does the doctor have to speak English?",
    a: "No. Samvad interprets between any two of the 22 Indian languages, English and Bhojpuri, such as Tamil and Malayalam. It tells who is speaking from the language they speak. The doctor’s own screens are in English, Hindi, Kannada or Tamil.",
  },
  {
    q: "Which languages does Samvad speak aloud?",
    a: "Eleven, with voices from Sarvam AI. It understands speech in all 22 scheduled Indian languages and English. For a language without a voice it shows the translation as text, and never borrows a neighbouring language’s voice.",
  },
  {
    q: "Can deaf patients use Samvad?",
    a: "Yes. In Deaf patient mode a 3D avatar signs what the doctor says in Indian Sign Language. Letters and digits follow ISLRTC’s official charts, 262 word signs come from AI4Bharat’s INCLUDE dataset, and other words are fingerspelled. The signs have been checked by eye, not yet by a Deaf ISL signer.",
  },
  {
    q: "Does Samvad work without the internet?",
    a: "Partly. On the clinic’s network with a local speech box, Samvad keeps listening and speaking when the internet drops, using AI4Bharat’s IndicConformer and Indic-TTS. Translation still needs the internet: offline, Samvad shows what each person said and offers Retry when the connection is back.",
  },
  {
    q: "Does Samvad make medical decisions?",
    a: "No. It never diagnoses, prescribes or sets a patient’s severity. The doctor writes every prescription and approves every report, and medicine names and doses are never translated.",
  },
  {
    q: "What happens if Samvad mishears something?",
    a: "It asks again, up to three times, then leaves the answer for the doctor. The patient’s exact words are kept beside every translation, so the doctor can always check what was actually said.",
  },
  {
    q: "Where does patient data go?",
    a: "Patient audio and text are processed by Sarvam AI for speech and by Claude on Amazon Bedrock (EU) for translation and drafts. Records are kept in Supabase with row-level security and private audio storage. If a patient declines consent, nothing is stored.",
  },
  {
    q: "What does Wispr Flow do in Samvad?",
    a: "Consultation reports are drafted from the visit’s Wispr Flow transcript, the assistant searches the doctor’s Wispr Flow meetings and notes, and Wispr Flow dictation types into any text box. Access is read-only, through OAuth sign-in to the Wispr Flow MCP server.",
  },
  {
    q: "Can I use Samvad with real patients today?",
    a: "Not yet. Samvad is a prototype and has not been clinically validated. Review India’s DPDP Act before using it with real patients.",
  },
  {
    q: "How do I try it?",
    a: "Create an account with your email. Patient records open once the team adds you to the clinic staff list. Use Chrome or Edge and allow the microphone. You can also run the whole app yourself with Docker.",
  },
]
