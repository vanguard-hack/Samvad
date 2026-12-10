/**
 * Lexicon clients: turn glosses into parsed signs.
 *  - staticLexicon: reads `<base>/<gloss>.sigml` files (CDN / public folder)
 *  - apiLexicon:    calls the FastAPI backend (`POST /v1/signs/batch`)
 * Both cache results and de-duplicate in-flight requests.
 */
import { parseSigml, type Sign } from "@isl/sigml-core";

export interface LookupResult {
  /** all signs, in request order */
  signs: Sign[];
  /** glosses with no sign */
  missing: string[];
  /** per requested gloss that was found: its index in the request and its signs */
  entries: { index: number; gloss: string; signs: Sign[] }[];
}
export interface Lexicon { lookup(glosses: string[], signal?: AbortSignal): Promise<LookupResult>; }

type Fetch = typeof fetch;

function cached(load: (gloss: string, signal?: AbortSignal) => Promise<string | null>): Lexicon {
  const cache = new Map<string, Promise<Sign[] | null>>();
  const get = (g: string, signal?: AbortSignal) => {
    let p = cache.get(g);
    if (!p) {
      p = load(g, signal).then((x) => (x ? parseSigml(x) : null)).catch((e) => { cache.delete(g); throw e; });
      cache.set(g, p);
    }
    return p;
  };
  return {
    async lookup(glosses, signal) {
      const res = await Promise.all(glosses.map((g) => get(g, signal)));
      const signs: Sign[] = [];
      const missing: string[] = [];
      const entries: LookupResult["entries"] = [];
      res.forEach((r, i) => {
        if (r && r.length) { signs.push(...r); entries.push({ index: i, gloss: glosses[i], signs: r }); }
        else missing.push(glosses[i]);
      });
      return { signs, missing, entries };
    },
  };
}

export function staticLexicon(baseUrl: string, fetchImpl: Fetch = fetch): Lexicon {
  const base = baseUrl.replace(/\/$/, "");
  return cached(async (g, signal) => {
    const r = await fetchImpl(`${base}/${encodeURIComponent(g)}.sigml`, { signal });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`Lexicon ${r.status} for "${g}"`);
    return r.text();
  });
}

export function apiLexicon(apiBase: string, fetchImpl: Fetch = fetch): Lexicon {
  const base = apiBase.replace(/\/$/, "");
  const inner = cached(async (g, signal) => {
    const r = await fetchImpl(`${base}/v1/signs/${encodeURIComponent(g)}`, { signal });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`Lexicon API ${r.status} for "${g}"`);
    const body = (await r.json()) as { sigml: string };
    return body.sigml;
  });
  return inner;
}

/** In-memory lexicon (name -> SiGML text). Used by the single-file offline build; also handy in tests. */
export function memoryLexicon(record: Record<string, string>): Lexicon {
  const byLower = new Map<string, string>();
  for (const name of Object.keys(record)) {
    const k = name.toLowerCase();
    if (!byLower.has(k) || name === k) byLower.set(k, name);
  }
  return cached(async (g) => {
    const name = record[g] !== undefined ? g : byLower.get(g.toLowerCase());
    return name !== undefined ? record[name] : null;
  });
}
