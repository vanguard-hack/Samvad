import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { SignAvatarView, apiLexicon, memoryLexicon, staticLexicon, useIslTranslator, type SignAvatarHandle, type Translation } from "@isl/react";
import type { AvatarState, CameraView } from "@isl/avatar-three";
import { API_BASE, AVATARS, DEFAULT_AVATAR, LEXICON_URL, OFFLINE, type AvatarChoice } from "./config";
import { EXAMPLES } from "./phrases";
import "./App.css";

const MAX_LEN = 280;
const CAMERAS: { id: CameraView; label: string }[] = [
  { id: "front", label: "Front" }, { id: "three-quarter", label: "¾ view" }, { id: "close", label: "Close" },
];

interface Group { source: string; glosses: string[]; spelled: boolean; start: number; }

const AVATAR_KEY = "isl-signer.avatar";
function savedAvatar(): AvatarChoice["id"] {
  try {
    const v = localStorage.getItem(AVATAR_KEY);
    return AVATARS.some((a) => a.id === v) ? (v as AvatarChoice["id"]) : DEFAULT_AVATAR;
  } catch { return DEFAULT_AVATAR; }
}

/** Group sign tokens by the word they came from (fingerspelled words become one chip). */
function groupTokens(t: Translation | null): Group[] {
  if (!t) return [];
  const out: Group[] = [];
  t.tokens.forEach((tok, i) => {
    const last = out[out.length - 1];
    if (last && last.source === tok.source && tok.kind !== "sign" && last.spelled) last.glosses.push(tok.gloss);
    else out.push({ source: tok.source, glosses: [tok.gloss], spelled: tok.kind !== "sign", start: i });
  });
  return out;
}

export default function App() {
  const avatar = useRef<SignAvatarHandle>(null);
  const [dictionary, setDictionary] = useState<string[]>([]);
  const [text, setText] = useState(EXAMPLES[1]);
  const [result, setResult] = useState<Translation | null>(null);
  const [current, setCurrent] = useState<number>(-1);
  const [state, setState] = useState<AvatarState>("loading");
  const [camera, setCamera] = useState<CameraView>("front");
  const [speed, setSpeed] = useState(1);
  const [avatarId, setAvatarId] = useState<AvatarChoice["id"]>(savedAvatar);
  const avatarChoice = AVATARS.find((a) => a.id === avatarId) ?? AVATARS[0];
  const chooseAvatar = (id: AvatarChoice["id"]) => {
    if (id === avatarId && state !== "error") return;
    avatar.current?.stop();
    if (id === avatarId) setRetry((n) => n + 1);
    setAvatarId(id);
    try { localStorage.setItem(AVATAR_KEY, id); } catch { /* storage unavailable: keep the choice for this visit */ }
  };
  const [notice, setNotice] = useState<string | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const onAvatarState = useCallback((s: AvatarState) => {
    setState(s);
    if (s === "loading") { setProgress(null); setLoadError(null); }
  }, []);
  const lexicon = useMemo(() => (OFFLINE ? memoryLexicon(OFFLINE.lexicon) : API_BASE ? apiLexicon(API_BASE) : staticLexicon(LEXICON_URL)), []);
  const { translate, pending } = useIslTranslator({ apiBase: API_BASE, dictionary });

  useEffect(() => {
    if (API_BASE) return; // the backend knows its own dictionary
    if (OFFLINE) { setDictionary(Object.keys(OFFLINE.lexicon)); return; }
    fetch(`${LEXICON_URL}/index.json`).then((r) => r.json()).then(setDictionary)
      .catch(() => setNotice("Could not load the sign dictionary index."));
  }, []);

  const groups = useMemo(() => groupTokens(result), [result]);
  const signing = state === "playing" || state === "paused";

  const sign = useCallback(async () => {
    const value = text.trim();
    if (!value || state === "loading") return;
    setNotice(null);
    try {
      const r = await translate(value);
      setResult(r);
      setCurrent(-1);
      const { missing } = await avatar.current!.playGlosses(r.tokens.map((t) => t.gloss), { question: r.questionType });
      if (missing.length) setNotice(`No sign available for: ${missing.join(", ")}`);
    } catch (e) {
      if ((e as Error).name !== "AbortError") setNotice((e as Error).message);
    } finally {
      setCurrent(-1);
    }
  }, [text, state, translate]);

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void sign(); }
  };

  const currentGroup = groups.findIndex((g, i) => current >= g.start && (i === groups.length - 1 || current < groups[i + 1].start));
  const caption = currentGroup >= 0 ? groups[currentGroup] : null;

  return (
    <div className="app">
      <header className="top">
        <div>
          <h1>ISL Signer</h1>
          <p className="sub">English → Indian Sign Language, performed by a 3D avatar</p>
        </div>
        <span className={`pill pill-${state}`} role="status">
          {state === "loading" ? `Loading avatar…${progress != null ? ` ${Math.round(progress * 100)}%` : ""}` : state === "error" ? "Avatar failed to load" : signing ? "Signing" : "Ready"}
        </span>
      </header>

      <main className="layout">
        <section className="stage card" aria-label="Avatar">
          <SignAvatarView
            ref={avatar}
            modelUrl={avatarChoice.url}
            lexicon={lexicon}
            camera={camera}
            speed={speed}
            className="canvas"
            label={`3D ${avatarChoice.label.toLowerCase()} avatar performing Indian Sign Language`}
            retryKey={retry}
            onStateChange={onAvatarState}
            onProgress={setProgress}
            onSign={(_g, i) => setCurrent(i)}
            onError={(e) => setLoadError(String((e as Error)?.message ?? e))}
          />
          {state === "loading" && (
            <div className="stage-overlay" aria-hidden="true">
              <div className="spinner" />
              <span>Loading the {avatarChoice.label.toLowerCase()}{progress != null ? ` · ${Math.round(progress * 100)}%` : "…"}</span>
            </div>
          )}
          {state === "error" && (
            <div className="stage-overlay error" role="alert">
              <strong>The {avatarChoice.label.toLowerCase()} avatar could not be loaded</strong>
              <p>{loadError ?? "Unknown error — open the browser console (F12) for details."}</p>
              <div className="row">
                <button className="btn primary" onClick={() => setRetry((n) => n + 1)}>Retry</button>
                {avatarId !== "robot" && <button className="btn ghost" onClick={() => chooseAvatar("robot")}>Use the Robot</button>}
              </div>
            </div>
          )}
          <div className="avatars" role="radiogroup" aria-label="Avatar">
            {AVATARS.map((a) => (
              <button key={a.id} role="radio" aria-checked={avatarId === a.id} title={a.description}
                className={avatarId === a.id ? "on" : ""} onClick={() => chooseAvatar(a.id)}>
                {a.label}
              </button>
            ))}
          </div>
          <div className="views" role="radiogroup" aria-label="Camera">
            {CAMERAS.map((c) => (
              <button key={c.id} role="radio" aria-checked={camera === c.id} className={camera === c.id ? "on" : ""} onClick={() => setCamera(c.id)}>
                {c.label}
              </button>
            ))}
          </div>
          <div className="caption" aria-live="polite">
            {caption ? (
              <>
                <span className="caption-word">{caption.spelled ? caption.glosses.join("-") : caption.source}</span>
                {caption.spelled && <span className="caption-tag">fingerspelled</span>}
              </>
            ) : (
              <span className="caption-idle">{state === "loading" ? "Preparing the avatar…" : state === "error" ? "Avatar unavailable" : "Type a sentence and press Sign"}</span>
            )}
          </div>
        </section>

        <section className="panel">
          <div className="card">
            <label htmlFor="text" className="label">English text</label>
            <textarea
              id="text" value={text} maxLength={MAX_LEN} rows={3} onKeyDown={onKey}
              onChange={(e) => setText(e.target.value)} placeholder="e.g. What is your name?"
            />
            <div className="row between">
              <span className="hint">{text.length}/{MAX_LEN} · Ctrl+Enter to sign</span>
              <div className="row">
                {signing && <button className="btn ghost" onClick={() => avatar.current?.stop()}>Stop</button>}
                <button className="btn primary" onClick={sign} disabled={!text.trim() || state === "loading" || pending}>
                  {pending ? "Translating…" : signing ? "Restart" : "Sign"}
                </button>
              </div>
            </div>
            <div className="examples" aria-label="Examples">
              {EXAMPLES.map((x) => <button key={x} className="chip" onClick={() => setText(x)}>{x}</button>)}
            </div>
          </div>

          <div className="card">
            <div className="row between">
              <h2 className="label">ISL gloss</h2>
              {result?.questionType && <span className="tag">{result.questionType === "wh" ? "WH-question" : "Yes/no question"}</span>}
            </div>
            {groups.length ? (
              <ol className="gloss">
                {groups.map((g, i) => (
                  <li key={i} className={`${g.spelled ? "spelled" : ""} ${i === currentGroup ? "now" : ""}`}>
                    {g.spelled ? g.glosses.join("·") : g.source}
                  </li>
                ))}
              </ol>
            ) : <p className="muted">The sign order appears here (ISL uses time–subject–object–verb order).</p>}
            <div className="legend"><span className="key solid" /> dictionary sign <span className="key dashed" /> fingerspelled</div>
          </div>

          <div className="card">
            <label htmlFor="speed" className="label">Speed <output>{speed.toFixed(2)}×</output></label>
            <input id="speed" type="range" min={0.5} max={1.5} step={0.05} value={speed} onChange={(e) => setSpeed(+e.target.value)} />
          </div>

          {notice && <div className="notice" role="alert">{notice}</div>}
          <p className="fine">
            Signs come from an open HamNoSys/SiGML ISL dictionary ({API_BASE ? "via API" : `${dictionary.length} signs`}).
            They have not been validated by Deaf ISL signers; review before production use.
          </p>
        </section>
      </main>
    </div>
  );
}
