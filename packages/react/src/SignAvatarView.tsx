/**
 * <SignAvatarView/>: React 19 wrapper around the three.js SignAvatar engine.
 *
 * - Creates the engine once per (modelUrl, boneMap); safe under StrictMode double-mount.
 * - Imperative handle (React 19 `ref` prop) to play glosses or parsed signs.
 * - Reports loading/playing state and the sign currently being performed.
 */
import { useEffect, useImperativeHandle, useRef, useState, type CSSProperties, type Ref } from "react";
import { SignAvatar, type AvatarState, type BoneMap, type CameraView, type Lexicon, type PlayOptions } from "@isl/avatar-three";
import type { Sign } from "@isl/sigml-core";

export interface SignAvatarHandle {
  /** Look up glosses in the lexicon and sign them. `onSign` reports indexes into `glosses`.
   *  Resolves with the glosses that had no sign. */
  playGlosses(glosses: string[], opts?: PlayOptions): Promise<{ missing: string[] }>;
  playSigns(signs: Sign[], opts?: PlayOptions): Promise<void>;
  stop(): void;
  pause(): void;
  resume(): void;
  /** the underlying engine, for advanced use */
  readonly engine: SignAvatar | null;
}

export interface SignAvatarViewProps {
  ref?: Ref<SignAvatarHandle>;
  modelUrl: string;
  lexicon: Lexicon;
  boneMap?: BoneMap;
  camera?: CameraView;
  speed?: number;
  /** CSS colour, or null for transparent (let the page background show) */
  background?: string | null;
  className?: string;
  style?: CSSProperties;
  /** accessible description of the canvas */
  label?: string;
  onSign?: (gloss: string, index: number) => void;
  onStateChange?: (state: AvatarState) => void;
  onError?: (error: unknown) => void;
  /** model download progress 0..1 */
  onProgress?: (fraction: number) => void;
  /** change this value to retry after a failed load */
  retryKey?: unknown;
  /** ms without download progress before giving up (default 30000) */
  loadTimeoutMs?: number;
}

export function SignAvatarView({
  ref, modelUrl, lexicon, boneMap, camera = "front", speed = 1, background = null,
  className, style, label = "Sign language avatar", onSign, onStateChange, onError, onProgress, retryKey, loadTimeoutMs,
}: SignAvatarViewProps) {
  const host = useRef<HTMLDivElement>(null);
  const engine = useRef<SignAvatar | null>(null);
  const [state, setState] = useState<AvatarState>("loading");
  const cbs = useRef({ onSign, onStateChange, onError, onProgress, lexicon });
  /** engine sign index -> index in the gloss list passed to playGlosses */
  const indexMap = useRef<number[] | null>(null);
  cbs.current = { onSign, onStateChange, onError, onProgress, lexicon };

  useEffect(() => {
    let disposed = false;
    let instance: SignAvatar | null = null;
    setState("loading");
    cbs.current.onStateChange?.("loading");
    SignAvatar.create({
      container: host.current!, modelUrl, boneMap, background, camera, loadTimeoutMs,
      onError: (e) => cbs.current.onError?.(e),
      onProgress: (f) => { if (!disposed) cbs.current.onProgress?.(f); },
    })
      .then((a) => {
        if (disposed) { a.dispose(); return; } // StrictMode / fast unmount
        instance = a;
        engine.current = a;
        a.on("state", (s) => { setState(s); cbs.current.onStateChange?.(s); });
        a.on("sign", (e) => cbs.current.onSign?.(e.gloss, indexMap.current ? indexMap.current[e.index] ?? e.index : e.index));
        setState(a.state);
        cbs.current.onStateChange?.(a.state);
      })
      .catch((e) => {
        if (disposed) return;
        console.error("[SignAvatarView] avatar failed to load:", e);
        setState("error");
        cbs.current.onStateChange?.("error"); // the parent must leave its "loading" state too
        cbs.current.onError?.(e);
      });
    return () => {
      disposed = true;
      instance?.dispose();
      if (engine.current === instance) engine.current = null;
    };
    // background is applied at creation; camera/speed are live-updated below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modelUrl, boneMap, retryKey]);

  useEffect(() => { engine.current?.setCameraView(camera); }, [camera, state]);
  useEffect(() => { engine.current?.setSpeed(speed); }, [speed, state]);

  useImperativeHandle(ref, () => ({
    async playGlosses(glosses, opts) {
      const a = engine.current;
      if (!a) throw new Error("Avatar is not ready");
      const ctrl = new AbortController();
      opts?.signal?.addEventListener("abort", () => ctrl.abort(), { once: true });
      const { signs, missing, entries } = await cbs.current.lexicon.lookup(glosses, ctrl.signal);
      indexMap.current = entries.flatMap((e) => e.signs.map(() => e.index));
      try {
        await a.play(signs, { ...opts, speed: opts?.speed ?? speed });
      } finally {
        indexMap.current = null;
      }
      return { missing };
    },
    playSigns(signs, opts) {
      indexMap.current = null;
      const a = engine.current;
      if (!a) return Promise.reject(new Error("Avatar is not ready"));
      return a.play(signs, { ...opts, speed: opts?.speed ?? speed });
    },
    stop: () => engine.current?.stop(),
    pause: () => engine.current?.pause(),
    resume: () => engine.current?.resume(),
    get engine() { return engine.current; },
  }), [speed]);

  return (
    <div
      ref={host}
      className={className}
      style={{ position: "relative", width: "100%", height: "100%", minHeight: 240, ...style }}
      aria-busy={state === "loading"}
      aria-label={label}
      role="figure"
      data-state={state}
    />
  );
}
