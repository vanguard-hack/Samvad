/**
 * English -> ISL gloss (rule-based baseline).
 *
 * Replaces the Stanford-parser reordering used by text_to_isl / AudioToSignLanguageConverter.
 * No Java, no Python server: runs in the browser or Node.
 *
 * Rules applied (common descriptions of ISL grammar; validate with Deaf ISL signers):
 *  - drop articles, copulas and auxiliaries (a, an, the, is, am, are, do, does, ...)
 *  - time expressions move to the front (YESTERDAY, TOMORROW, ...)
 *  - verb moves after its object (SOV)
 *  - negation (NOT / NEVER) goes after the verb
 *  - WH question words go to the end; yes/no questions are flagged for a question face
 *  - words missing from the sign dictionary are fingerspelled; digits use number signs
 *
 * For production quality, use the FastAPI backend (rule engine + optional LLM provider).
 * `glossToTokens` (see `GlossProvider`) and keep the dictionary/fingerspelling step.
 */

export type SignToken =
  | { kind: "sign"; gloss: string; source: string }
  | { kind: "letter"; gloss: string; source: string }
  | { kind: "number"; gloss: string; source: string };

export interface GlossResult {
  gloss: string[];
  tokens: SignToken[];
  isQuestion: boolean;
  questionType: "wh" | "yesno" | null;
  unknownWords: string[];
}

export type GlossProvider = (english: string) => Promise<string[]>;

const DROP = new Set([
  "a", "an", "the", "am", "is", "are", "was", "were", "be", "been", "being",
  "do", "does", "did", "to", "of", "will", "shall", "would", "should",
]);
const WH = new Set(["what", "where", "when", "who", "whom", "whose", "why", "which", "how"]);
const NEG = new Set(["not", "no", "never"]);
const TIME = new Set([
  "yesterday", "today", "tomorrow", "now", "later", "morning", "evening", "night",
  "afternoon", "tonight", "week", "month", "year", "daily", "always", "sometimes",
]);
const GREETINGS = new Set(["hello", "hi", "namaste", "bye", "thanks", "sorry"]);
const SUBJECT_PRONOUNS = new Set(["i", "you", "he", "she", "we", "they", "it"]);
const CONTRACTIONS: Record<string, string> = {
  "don't": "do not", "doesn't": "does not", "didn't": "did not", "can't": "can not",
  "won't": "will not", "isn't": "is not", "aren't": "are not", "i'm": "i am",
  "it's": "it is", "you're": "you are", "we're": "we are", "they're": "they are",
};
// Small lemma table + suffix rules (stand-in for a lemmatiser).
const IRREGULAR: Record<string, string> = {
  went: "go", gone: "go", going: "go", ate: "eat", eaten: "eat", saw: "see", seen: "see",
  came: "come", did: "do", made: "make", took: "take", gave: "give", bought: "buy",
  children: "child", men: "man", women: "woman", wanted: "want", lives: "live",
};
// Verbs used to find the verb slot; extend from your dictionary's POS tags.
const VERBS = new Set([
  "go", "come", "eat", "drink", "want", "need", "like", "love", "live", "work", "study",
  "read", "write", "call", "help", "see", "look", "give", "take", "buy", "sell", "play",
  "sleep", "know", "understand", "learn", "teach", "meet", "wait", "sit", "stand", "run",
  "walk", "talk", "say", "tell", "ask", "make", "open", "close", "pay", "start", "stop", "have",
]);

function lemma(w: string): string {
  if (IRREGULAR[w]) return IRREGULAR[w];
  if (w.length > 4 && w.endsWith("ing")) {
    const b = w.slice(0, -3);
    return VERBS.has(b) ? b : VERBS.has(b + "e") ? b + "e" : w;
  }
  if (w.length > 3 && w.endsWith("ed")) {
    const b = w.slice(0, -2);
    return VERBS.has(b) ? b : VERBS.has(b + "e") ? b + "e" : w;
  }
  const KEEP_S = new Set(["this", "his", "yes", "bus", "us", "was", "is", "has", "does", "always", "sometimes", "news", "class", "glass", "please"]);
  if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") && !KEEP_S.has(w)) return w.slice(0, -1);
  return w;
}

function tokenize(text: string): string[] {
  let t = text.toLowerCase().replace(/[’`]/g, "'");
  for (const [k, v] of Object.entries(CONTRACTIONS)) t = t.split(k).join(v);
  return t.split(/[^a-z0-9']+/).map((w) => w.replace(/'/g, "")).filter(Boolean);
}

/** Reorder one English sentence into ISL-style gloss words. */
export function englishToGloss(sentence: string): { gloss: string[]; questionType: "wh" | "yesno" | null } {
  const trimmed = sentence.trim();
  const words = tokenize(trimmed);
  const isQ = trimmed.endsWith("?");
  const firstAux = words[0] && ["do", "does", "did", "is", "are", "can", "will", "am"].includes(words[0]);

  const greet: string[] = [], time: string[] = [], wh: string[] = [], neg: string[] = [], verbs: string[] = [], rest: string[] = [];
  let please = false;
  for (let i = 0; i < words.length; i++) {
    const raw = words[i];
    if (raw === "please") { please = true; continue; }
    if (GREETINGS.has(raw)) { greet.push(raw); continue; }
    // "have/has/had" + past participle is an auxiliary (drop); otherwise it means possession (keep).
    if (["have", "has", "had"].includes(raw) && /(ed|en)$/.test(words[i + 1] ?? "")) continue;
    if (WH.has(raw)) { wh.push(raw); continue; }
    if (NEG.has(raw)) { neg.push("not"); continue; }
    if (raw === "can" || raw === "could") { verbs.push("can"); continue; }
    if (DROP.has(raw)) continue;
    if (TIME.has(raw)) { time.push(raw); continue; }
    const l = lemma(raw);
    if (VERBS.has(l)) verbs.push(l);
    else rest.push(l);
  }
  // Subject first (pronoun or first noun), then objects, then verb(s), negation, WH word.
  const subjIdx = rest.findIndex((w) => SUBJECT_PRONOUNS.has(w));
  const subject = subjIdx >= 0 ? rest.splice(subjIdx, 1) : [];
  const gloss = [...greet, ...time, ...subject, ...rest, ...verbs, ...neg, ...wh, ...(please ? ["please"] : [])];
  const questionType = wh.length ? "wh" : isQ || firstAux ? (isQ ? "yesno" : null) : null;
  return { gloss: gloss.map((g) => g.toUpperCase()), questionType };
}

/** Dictionary of available signs: lookups are case-insensitive, tokens use the canonical name. */
export type SignDictionary = Iterable<string> | Map<string, string>;

function toLookup(dictionary: SignDictionary): Map<string, string> {
  if (dictionary instanceof Map) return dictionary;
  const m = new Map<string, string>();
  for (const name of dictionary) {
    const key = name.toLowerCase();
    // prefer the lower-case spelling when both exist (e.g. "is" and "Is")
    if (!m.has(key) || name === key) m.set(key, name);
  }
  return m;
}

/** Map gloss words to playable sign tokens using the dictionary of available sign names. */
export function glossToTokens(gloss: string[], dictionary: SignDictionary): { tokens: SignToken[]; unknown: string[] } {
  const dict = toLookup(dictionary);
  const tokens: SignToken[] = [];
  const unknown: string[] = [];
  for (const g of gloss) {
    const w = g.toLowerCase();
    const name = dict.get(w);
    if (name) { tokens.push({ kind: /^\d+$/.test(w) ? "number" : "sign", gloss: name, source: g }); continue; }
    if (/^\d+$/.test(w)) { for (const d of w) tokens.push({ kind: "number", gloss: dict.get(d) ?? d, source: g }); continue; }
    unknown.push(g);
    for (const ch of w) if (/[a-z]/.test(ch)) tokens.push({ kind: "letter", gloss: dict.get(ch) ?? ch.toUpperCase(), source: g });
  }
  return { tokens, unknown };
}

export function translate(text: string, dictionary: SignDictionary): GlossResult {
  const sentences = text.split(/(?<=[.!?])\s+/).filter((s) => s.trim());
  const gloss: string[] = [];
  let questionType: GlossResult["questionType"] = null;
  for (const s of sentences) {
    const r = englishToGloss(s);
    gloss.push(...r.gloss);
    questionType = questionType ?? r.questionType;
  }
  const { tokens, unknown } = glossToTokens(gloss, toLookup(dictionary));
  return { gloss, tokens, isQuestion: questionType !== null, questionType, unknownWords: unknown };
}
