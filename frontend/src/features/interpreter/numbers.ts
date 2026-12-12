/**
 * Numbers stay numbers in the interpreter. Speech recognition often writes a small number as a word
 * ("take one tablet"), which then showed as a word and was finger-spelled O-N-E by the signing
 * avatar. This turns English number words into digits: "one" -> 1, "twenty-five" -> 25,
 * "one hundred and fifty" -> 150, "two point five" -> 2.5, "a thousand" -> 1000.
 *
 * Only cardinal numbers change. Ordinals ("first", "second") stay words, and so does "one" used as
 * a pronoun after a determiner ("this one", "which one", "the other one", "one another").
 * Indian-language number words are left to Claude's translation, which writes every number in digits.
 */

const UNITS: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
}
const TENS: Record<string, number> = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 }
const SCALES: Record<string, number> = { hundred: 100, thousand: 1000, lakh: 100000, lakhs: 100000, million: 1000000, crore: 10000000, crores: 10000000 }

/** Words after which "one" is a pronoun, not a number: "this one", "the red one" is not covered. */
const PRONOUN_BEFORE = new Set(["this", "that", "which", "the", "each", "every", "any", "no", "another", "other", "same", "last", "next", "little"])

const isNumberWord = (w: string) => w in UNITS || w in TENS || w in SCALES

/** One token of the text: a word (letters, digits, hyphen, apostrophe) or what lies between words. */
type Token = { word: boolean; text: string }

function tokenize(text: string): Token[] {
  const tokens: Token[] = []
  for (const m of text.matchAll(/[\p{L}\p{N}'’-]+|[^\p{L}\p{N}'’-]+/gu)) tokens.push({ word: /[\p{L}\p{N}]/u.test(m[0]), text: m[0] })
  return tokens
}

/** "twenty-five" -> ["twenty", "five"]; anything else that isn't all number words -> null. */
function parts(word: string): string[] | null {
  const lower = word.toLowerCase()
  const split = lower.split("-")
  return split.length > 1 && split.every(isNumberWord) ? split : isNumberWord(lower) ? [lower] : null
}

/** The value of a run of number words, or null when they don't make one number ("five five"). */
function value(words: string[]): number | null {
  let total = 0
  let current = 0
  let last: "unit" | "teen" | "tens" | "scale" | null = null
  for (const w of words) {
    if (w in UNITS) {
      const n = UNITS[w]
      // "twenty five" is fine; "five five" or "twelve three" is two numbers, not one.
      if (last === "unit" || last === "teen" || (last === "tens" && n >= 10)) return null
      current += n
      last = n >= 10 ? "teen" : "unit"
    } else if (w in TENS) {
      if (last === "unit" || last === "teen" || last === "tens") return null
      current += TENS[w]
      last = "tens"
    } else {
      const scale = SCALES[w]
      if (scale === 100) current = (current || 1) * 100
      else {
        total += (current || 1) * scale
        current = 0
      }
      last = "scale"
    }
  }
  return total + current
}

/**
 * How readings and years are said: "one forty" is 140 (BP 140/90), "one twenty five" is 125,
 * "nineteen ninety" is 1990. The first word is 1-19 and the rest is 10-99 starting with a tens or
 * teen word; "five five" stays two numbers.
 */
function spokenHundreds(words: string[]): number | null {
  const [first, ...rest] = words
  const lead = UNITS[first]
  if (!lead || rest.length === 0 || rest.length > 2 || !(rest[0] in TENS || UNITS[rest[0]] >= 10)) return null
  const tail = value(rest)
  return tail !== null && tail >= 10 && tail < 100 ? lead * 100 + tail : null
}

/** English number words in `text` written as digits; everything else is left exactly as it was. */
export function numbersToDigits(text: string): string {
  if (!text) return text
  const tokens = tokenize(text)
  const out: string[] = []
  let i = 0
  while (i < tokens.length) {
    const t = tokens[i]
    if (!t.word || !parts(t.text)) {
      out.push(t.text)
      i++
      continue
    }
    // The longest run of number words, joined by single spaces (and "and" inside: "hundred and fifty").
    const words: string[] = []
    let end = i
    let j = i
    while (j < tokens.length && tokens[j].word) {
      const p = parts(tokens[j].text)
      const and = tokens[j].text.toLowerCase() === "and" && words.length > 0 && words.at(-1)! in SCALES
      if (!p && !and) break
      if (p) {
        words.push(...p)
        end = j
      }
      const gap = tokens[j + 1]
      if (!gap || gap.word || gap.text !== " ") break
      j += 2
    }
    // Shorten from the end until the words make one number ("five five" -> "five", then "five").
    let count = words.length
    let n = value(words) ?? spokenHundreds(words)
    let stop = end
    while (n === null && count > 1) {
      count--
      // Step `stop` back over the token(s) that held the dropped word.
      let seen = 0
      let k = i
      for (; k <= end; k += 2) {
        const p = tokens[k].text.toLowerCase() === "and" ? [] : parts(tokens[k].text) ?? []
        if (seen + p.length > count) break
        seen += p.length
        stop = k
      }
      n = value(words.slice(0, count)) ?? spokenHundreds(words.slice(0, count))
    }
    // A lone "one" after a determiner is a pronoun; so is "one another".
    const single = count === 1 && words[0] === "one"
    const before = out.length >= 2 ? out[out.length - 2].toLowerCase() : ""
    const after = tokens[stop + 2]?.text.toLowerCase()
    if (n === null || (single && (PRONOUN_BEFORE.has(before) || after === "another"))) {
      out.push(t.text)
      i++
      continue
    }
    let digits = String(n)
    let next = stop + 1
    // "two point five" -> 2.5
    const digitWord = (k: number) => {
      const w = tokens[k]?.word ? tokens[k].text.toLowerCase() : ""
      return w in UNITS && UNITS[w] < 10 ? UNITS[w] : null
    }
    if (tokens[next]?.text === " " && tokens[next + 1]?.text.toLowerCase() === "point" && tokens[next + 2]?.text === " " && digitWord(next + 3) !== null) {
      let k = next + 3
      let frac = ""
      for (;;) {
        frac += String(digitWord(k))
        if (tokens[k + 1]?.text === " " && digitWord(k + 2) !== null) k += 2
        else break
      }
      digits += `.${frac}`
      next = k + 1
    }
    // "a hundred", "a thousand": the "a" is part of the number.
    if (words[0] in SCALES && out.length >= 2 && out[out.length - 2].toLowerCase() === "a" && out[out.length - 1] === " ") {
      out.splice(out.length - 2, 2)
    }
    out.push(digits)
    i = next
  }
  return out.join("")
}
