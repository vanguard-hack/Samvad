/**
 * useIslTranslator: English text -> ISL gloss tokens.
 * Uses the FastAPI backend when `apiBase` is given (rules + optional LLM), otherwise the
 * in-browser rule engine from @isl/sigml-core with the given dictionary word list.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { translate as localTranslate, type GlossResult, type SignToken } from "@isl/sigml-core";

export interface TranslatorOptions {
  apiBase?: string;
  /** sign names available in the lexicon, e.g. its index.json (local mode; ignored with apiBase) */
  dictionary?: Iterable<string>;
}

export interface Translation extends GlossResult { provider: "local" | "rules" | "llm"; }

interface ApiTranslateResponse {
  gloss: string[];
  tokens: { gloss: string; kind: SignToken["kind"]; source: string }[];
  unknown_words: string[];
  question_type: "wh" | "yesno" | null;
  provider: "rules" | "llm";
}

export function useIslTranslator({ apiBase, dictionary }: TranslatorOptions) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const dict = useRef<string[]>([]);
  const inflight = useRef<AbortController | null>(null);

  useEffect(() => {
    dict.current = [...(dictionary ?? [])];
  }, [dictionary]);
  useEffect(() => () => inflight.current?.abort(), []);

  const translate = useCallback(async (text: string): Promise<Translation> => {
    inflight.current?.abort();
    const ctrl = new AbortController();
    inflight.current = ctrl;
    setPending(true);
    setError(null);
    try {
      if (!apiBase) return { ...localTranslate(text, dict.current), provider: "local" };
      const r = await fetch(`${apiBase.replace(/\/$/, "")}/v1/translate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
        signal: ctrl.signal,
      });
      if (!r.ok) throw new Error(`Translate failed (${r.status})`);
      const b = (await r.json()) as ApiTranslateResponse;
      return {
        gloss: b.gloss,
        tokens: b.tokens.map((t) => ({ kind: t.kind, gloss: t.gloss, source: t.source }) as SignToken),
        unknownWords: b.unknown_words,
        questionType: b.question_type,
        isQuestion: b.question_type !== null,
        provider: b.provider,
      };
    } catch (e) {
      const err = e instanceof Error ? e : new Error(String(e));
      if (err.name !== "AbortError") setError(err);
      throw err;
    } finally {
      if (inflight.current === ctrl) { inflight.current = null; setPending(false); }
    }
  }, [apiBase]);

  return { translate, pending, error };
}
