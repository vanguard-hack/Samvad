/**
 * SignAvatar: renders a sequence of SiGML signs on a three.js humanoid.
 *
 * Pipeline per frame:  timeline -> (plan.sample) -> resolve postures to targets on this body
 *                      -> blend (co-articulation) -> finger FK -> thumb contact -> arm IK -> render
 */
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { handFrame, planSign, type HandConfig, type HandSite, type Location, type Posture, type Sign, type SignPlan } from "@isl/sigml-core";
import { buildRig, detectBoneMap, rootPosition, rootQuaternion, type BoneMap, type HandRig, type Rig, type Side } from "./rig.js";
import { buildBodyMap, fitSitesToMesh, resolveBody, CONTACT_GAP, type BodyMap, type Site } from "./body.js";
import { mixShape, newShape, RELAXED, shapeFor, type ShapePose } from "./handshapes.js";
import { applyShape, applyWristMotion, handQuaternion, solveArm, solveThumbContact } from "./solver.js";
import { HandVolume, overlap, separateHands, type CollisionResult } from "./collision.js";

export type CameraView = "front" | "three-quarter" | "close";
export type AvatarState = "loading" | "idle" | "playing" | "paused" | "error";

export interface SignAvatarOptions {
  container: HTMLElement;
  modelUrl: string;
  boneMap?: BoneMap;
  /** CSS colour, or null for a transparent canvas */
  background?: string | null;
  pixelRatio?: number;
  camera?: CameraView;
  /** called for anything that should go to your logger */
  onError?: (e: unknown) => void;
  /** model download progress, 0..1 (only when the server sends a Content-Length) */
  onProgress?: (fraction: number) => void;
  /** keep the hands from passing through each other (default true) */
  handCollision?: boolean;
  /** give up loading the model after this many ms of no progress (default 30000; 0 disables) */
  loadTimeoutMs?: number;
}

/** Error raised by SignAvatar.create, with a reason the UI can explain to the user. */
export class AvatarLoadError extends Error {
  constructor(readonly reason: "webgl" | "network" | "timeout" | "model", message: string, readonly cause?: unknown) {
    super(message);
    this.name = "AvatarLoadError";
  }
}

/** true when the browser can create a WebGL2 context (hardware acceleration on, GPU not blocked). */
export function webglAvailable(): boolean {
  try {
    const c = document.createElement("canvas");
    const gl = c.getContext("webgl2");
    (gl?.getExtension("WEBGL_lose_context"))?.loseContext();
    return !!gl;
  } catch { return false; }
}

export interface PlayOptions {
  speed?: number;
  /** adds a head tilt for questions (from the gloss service) */
  question?: "wh" | "yesno" | null;
  signal?: AbortSignal;
}

export interface SignEvent { index: number; gloss: string; }
type Listener<T> = (e: T) => void;

interface HandState {
  weight: number; wrist: THREE.Vector3; quat: THREE.Quaternion; shape: ShapePose; contactW: number;
  /** 1 while the sign deliberately places this hand on the other hand (collision is relaxed then) */
  handContact: number;
}
const newHandState = (): HandState =>
  ({ weight: 0, wrist: new THREE.Vector3(), quat: new THREE.Quaternion(), shape: newShape(), contactW: 0, handContact: 0 });

interface Item { plan: SignPlan; t0: number; t1: number; }
interface Performance { items: Item[]; duration: number; tIn: number; tBetween: number; tOut: number; question: PlayOptions["question"]; }

const TRANSITION = { in: 0.42, between: 0.3, out: 0.5 };

export class SignAvatar {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(28, 1, 0.05, 20);
  private model!: THREE.Object3D;
  private rig!: Rig;
  private body!: BodyMap;
  private timer = new THREE.Timer();
  private raf = 0;
  private resizeObs?: ResizeObserver;
  private perf: Performance | null = null;
  private time = 0;
  private speed = 1;
  private paused = false;
  private seeking = false;
  private finish?: () => void;
  private lastItem = -1;
  private _state: AvatarState = "loading";
  private listeners = { sign: new Set<Listener<SignEvent>>(), state: new Set<Listener<AvatarState>>() };
  private shapeCache = new WeakMap<HandConfig, ShapePose>();
  private quatCache = new WeakMap<HandConfig, THREE.Quaternion>();
  private stA: Record<Side, HandState> = { right: newHandState(), left: newHandState() };
  private stB: Record<Side, HandState> = { right: newHandState(), left: newHandState() };
  private stOut: Record<Side, HandState> = { right: newHandState(), left: newHandState() };
  private rest: Record<Side, HandState> = { right: newHandState(), left: newHandState() };
  private headBind = new THREE.Quaternion();
  /** meshes with facial blendshapes (ARKit names), if the character has them */
  private faceMeshes: THREE.Mesh[] = [];
  private nextBlink = 2;
  private spineBind = new THREE.Quaternion();
  /** hand-hand collision (see collision.ts); can be switched off for comparison */
  handCollision = true;
  private placedOnHand = false;
  private volumes: Record<Side, HandVolume> = { right: new HandVolume(), left: new HandVolume() };
  private solvedWrist: Record<Side, THREE.Vector3> = { right: new THREE.Vector3(), left: new THREE.Vector3() };
  private lastCollision: CollisionResult = { depthBefore: 0, depthAfter: 0, iterations: 0, tolerance: 0 };

  private constructor(private opts: SignAvatarOptions) {
    this.handCollision = opts.handCollision ?? true;
    if (!webglAvailable()) {
      throw new AvatarLoadError("webgl", "WebGL is not available in this browser. Turn on hardware acceleration "
        + "(Edge: Settings → System and performance → \"Use graphics acceleration when available\") and restart the browser.");
    }
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: opts.background === null, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(opts.pixelRatio ?? window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.domElement.style.display = "block";
    this.renderer.domElement.setAttribute("role", "img");
    this.renderer.domElement.setAttribute("aria-label", "Sign language avatar");
    opts.container.appendChild(this.renderer.domElement);
    if (opts.background) this.scene.background = new THREE.Color(opts.background);
  }

  /** Create the avatar, load the model and start rendering. */
  static async create(opts: SignAvatarOptions): Promise<SignAvatar> {
    const a = new SignAvatar(opts); // throws AvatarLoadError("webgl") before touching the DOM
    try {
      await a.load();
      a.setState("idle");
      a.start();
      return a;
    } catch (e) {
      a.setState("error");
      a.dispose();
      throw e;
    }
  }

  get state() { return this._state; }

  on(type: "sign", cb: Listener<SignEvent>): () => void;
  on(type: "state", cb: Listener<AvatarState>): () => void;
  on(type: "sign" | "state", cb: Listener<any>) {
    (this.listeners[type] as Set<Listener<any>>).add(cb);
    return () => (this.listeners[type] as Set<Listener<any>>).delete(cb);
  }

  private setState(s: AvatarState) {
    if (s === this._state) return;
    this._state = s;
    this.listeners.state.forEach((l) => l(s));
  }

  // ------------------------------------------------------------------------------------------
  /** GLTFLoader with progress reporting, a stall timeout and errors that say what went wrong. */
  private fetchModel(): Promise<{ scene: THREE.Group }> {
    const { modelUrl, onProgress, loadTimeoutMs = 30000 } = this.opts;
    const shortUrl = modelUrl.startsWith("data:") ? "(embedded model)" : modelUrl;
    return new Promise((resolve, reject) => {
      let timer = 0;
      let settled = false;
      const done = (fn: () => void) => { if (!settled) { settled = true; clearTimeout(timer); fn(); } };
      const arm = () => {
        if (!loadTimeoutMs) return;
        clearTimeout(timer);
        timer = window.setTimeout(() => done(() => reject(new AvatarLoadError("timeout",
          `The avatar model ${shortUrl} stopped downloading for ${Math.round(loadTimeoutMs / 1000)} s. `
          + "Check that the dev server is still running, then press Retry."))), loadTimeoutMs);
      };
      arm();
      new GLTFLoader().load(modelUrl,
        (gltf) => done(() => resolve(gltf)),
        (ev) => { arm(); if (ev.lengthComputable && ev.total > 0) onProgress?.(ev.loaded / ev.total); },
        (err) => done(() => {
          const msg = String((err as Error)?.message ?? err);
          if (/<!doctype|<html|is not valid JSON|Unexpected token '<'/i.test(msg)) {
            reject(new AvatarLoadError("network", `The server answered ${shortUrl} with a web page instead of the 3D model, so the file is not being served. `
              + "If you use the Vite dev server, stop it (Ctrl+C) and run npm run dev again: Vite only serves files that were in public/ when it started. "
              + "Otherwise check that the file exists at that address.", err));
            return;
          }
          const http = /\b(404|403|500)\b|fetch|Failed to load|NetworkError/i.test(msg);
          reject(new AvatarLoadError(http ? "network" : "model", http
            ? `Could not download the avatar model ${shortUrl} (${msg}). Open the app from the Vite dev server (npm run dev → http://localhost:5173), not by opening a file.`
            : `The avatar model ${shortUrl} could not be read: ${msg}`, err));
        }));
    });
  }

  private async load() {
    const gltf = await this.fetchModel();
    this.model = gltf.scene;
    this.model.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) { m.castShadow = true; m.receiveShadow = false; m.frustumCulled = false; }
    });
    this.scene.add(this.model);
    this.rig = buildRig(this.model, this.opts.boneMap ?? detectBoneMap(this.model));
    this.body = buildBodyMap(this.rig);
    fitSitesToMesh(this.body, this.model);
    this.headBind.copy(this.rig.head.bone.quaternion);
    this.model.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && m.morphTargetDictionary && "EyeBlinkLeft" in m.morphTargetDictionary) this.faceMeshes.push(m);
    });
    this.spineBind.copy(this.rig.spine2.bone.quaternion);
    this.setupStage();
    for (const side of ["right", "left"] as const) this.computeRest(side, this.rest[side]);
    this.applyHands(this.rest);
    this.setCameraView(this.opts.camera ?? "front");
  }

  private setupStage() {
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8f99, 1.6));
    const key = new THREE.DirectionalLight(0xffffff, 2.2);
    key.position.set(1.2, 2.6, 2.4);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.near = 0.5; key.shadow.camera.far = 8;
    key.shadow.radius = 4;
    this.scene.add(key);
    const rim = new THREE.DirectionalLight(0xbfd4ff, 1.1);
    rim.position.set(-2, 2, -2);
    this.scene.add(rim);
    const floor = new THREE.Mesh(new THREE.CircleGeometry(1.4, 48), new THREE.ShadowMaterial({ opacity: 0.18 }));
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.scene.add(floor);
  }

  /**
   * Frame the signing space (head to waist, elbow to elbow) for the current aspect ratio, so
   * hands are never cut off on narrow (mobile) or wide layouts.
   */
  setCameraView(view: CameraView) {
    this.view = view;
    const chest = this.body.sites.chest.point;
    const box = view === "close" ? { w: 0.75, h: 0.78, y: chest.y + 0.16 } : { w: 1.05, h: 1.18, y: chest.y + 0.1 };
    const vfov = THREE.MathUtils.degToRad(this.camera.fov);
    const t = Math.tan(vfov / 2);
    const dist = Math.max(box.h / 2 / t, box.w / 2 / (t * Math.max(0.2, this.camera.aspect)));
    const target = new THREE.Vector3(0, box.y, 0.05);
    const dir = view === "three-quarter" ? new THREE.Vector3(-0.52, 0.06, 0.85).normalize() : new THREE.Vector3(0, 0.04, 1).normalize();
    this.camera.position.copy(target).addScaledVector(dir, dist);
    this.camera.lookAt(target);
  }

  private view: CameraView = "front";

  setSpeed(speed: number) { this.speed = THREE.MathUtils.clamp(speed, 0.25, 3); }
  getSpeed() { return this.speed; }

  // ------------------------------------------------------------------------------------------
  /** Play signs (already parsed). Resolves when signing ends or is stopped. */
  play(signs: Array<Sign | SignPlan>, opts: PlayOptions = {}): Promise<void> {
    this.stop();
    if (opts.speed) this.setSpeed(opts.speed);
    const plans = signs.map((s) => ("sample" in s ? s : planSign(s)));
    if (!plans.length) return Promise.resolve();
    const items: Item[] = [];
    let t = TRANSITION.in;
    plans.forEach((plan, i) => {
      if (i > 0) t += TRANSITION.between;
      items.push({ plan, t0: t, t1: t + plan.duration });
      t += plan.duration;
    });
    this.perf = { items, duration: t + TRANSITION.out, tIn: TRANSITION.in, tBetween: TRANSITION.between, tOut: TRANSITION.out, question: opts.question };
    this.time = 0;
    this.lastItem = -1;
    this.paused = false;
    this.setState("playing");
    return new Promise<void>((resolve) => {
      this.finish = resolve;
      opts.signal?.addEventListener("abort", () => this.stop(), { once: true });
    });
  }

  pause() { if (this.perf) { this.paused = true; this.setState("paused"); } }
  resume() { if (this.perf) { this.paused = false; this.setState("playing"); } }

  stop() {
    const done = this.finish;
    this.finish = undefined;
    this.perf = null;
    this.setState("idle");
    done?.();
  }

  /** Total duration in seconds (at speed 1) of the current performance. */
  get duration() { return this.perf?.duration ?? 0; }

  /** Jump to a time (seconds) and pose that frame; pauses playback. For scrubbing and QA. */
  seek(t: number, render = true) {
    if (!this.perf) return;
    this.paused = true;
    this.seeking = true;
    this.time = THREE.MathUtils.clamp(t, 0, this.perf.duration);
    this.update(0);
    if (render) this.renderer.render(this.scene, this.camera);
    this.seeking = false;
  }

  // ------------------------------------------------------------------------------------------
  private start() {
    const el = this.opts.container;
    const resize = () => {
      const w = Math.max(1, el.clientWidth), h = Math.max(1, el.clientHeight);
      this.renderer.setSize(w, h, false);
      this.renderer.domElement.style.width = "100%";
      this.renderer.domElement.style.height = "100%";
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.setCameraView(this.view);
    };
    resize();
    if (typeof ResizeObserver !== "undefined") {
      this.resizeObs = new ResizeObserver(resize);
      this.resizeObs.observe(el);
    }
    if (typeof document !== "undefined") this.timer.connect(document);
    const loop = (ts: number) => {
      this.raf = requestAnimationFrame(loop);
      this.timer.update(ts);
      const dt = Math.min(this.timer.getDelta(), 0.05);
      try {
        this.update(dt);
      } catch (e) {
        this.opts.onError?.(e);
        this.stop();
      }
      this.renderer.render(this.scene, this.camera);
    };
    this.raf = requestAnimationFrame(loop);
  }

  private update(dt: number) {
    const perf = this.perf;
    if (perf && !this.paused) this.time += dt * this.speed;
    if (!perf) {
      this.idle(this.timer.getElapsed());
      this.updateFace(null, 0);
      this.applyHands(this.rest);
      return;
    }
    if (this.time >= perf.duration && !this.seeking) {
      this.applyHands(this.rest);
      this.stop();
      return;
    }
    this.idle(this.time);
    const t = this.time;
    const items = perf.items;
    let idx = items.findIndex((it) => t < it.t1);
    if (idx === -1) idx = items.length; // in the out-transition
    const it = items[idx];
    if (it && t >= it.t0) {
      // inside a sign
      this.emitSign(idx, it.plan.gloss);
      this.signPair(it.plan, t - it.t0, this.stOut);
    } else {
      // transition: previous sign end (or rest) -> next sign start (or rest)
      const prev = items[idx - 1];
      const t0 = prev ? prev.t1 : 0;
      const t1 = it ? it.t0 : perf.duration;
      const u = smooth((t - t0) / Math.max(1e-6, t1 - t0));
      if (prev) this.signPair(prev.plan, prev.plan.duration, this.stA); else { copyState(this.rest.left, this.stA.left); copyState(this.rest.right, this.stA.right); }
      if (it) this.signPair(it.plan, 0, this.stB); else { copyState(this.rest.left, this.stB.left); copyState(this.rest.right, this.stB.right); }
      for (const side of ["right", "left"] as const) blendState(this.stA[side], this.stB[side], u, this.stOut[side]);
    }
    this.applyHands(this.stOut);
    this.questionHead(perf, t);
  }

  private emitSign(index: number, gloss: string) {
    if (index === this.lastItem) return;
    this.lastItem = index;
    this.listeners.sign.forEach((l) => l({ index, gloss }));
  }

  // ------------------------------------------------------------------------------------------
  // Posture resolution

  private shape(cfg: HandConfig): ShapePose {
    let s = this.shapeCache.get(cfg);
    if (!s) { s = shapeFor(cfg); this.shapeCache.set(cfg, s); }
    return s;
  }

  private orient(h: HandRig, cfg: HandConfig): THREE.Quaternion {
    let q = this.quatCache.get(cfg);
    if (!q) {
      // HamNoSys palm orientation is relative to the finger direction (see handFrame)
      const right = h.side === "right";
      const { F, N } = handFrame(cfg.extfidir, cfg.palmor, right);
      q = handQuaternion(h, F, N, new THREE.Quaternion());
      // "between" orientations (second_extfidir / second_palmor): halfway to the second frame
      if (cfg.second?.extfidir || cfg.second?.palmor) {
        const f2 = handFrame(cfg.second.extfidir ?? cfg.extfidir, cfg.second.palmor ?? cfg.palmor, right);
        q.slerp(handQuaternion(h, f2.F, f2.N, tmpQ3), 0.5);
      }
      this.quatCache.set(cfg, q);
    }
    return q;
  }

  private computeRest(side: Side, out: HandState) {
    const h = this.rig.hands[side];
    const sgn = side === "right" ? 1 : -1;
    handQuaternion(h, [0, -1, 0.12], [sgn, 0, 0.15], out.quat);
    out.wrist.copy(this.body.rest[side]);
    mixShape(RELAXED, RELAXED, 0, out.shape);
    out.weight = 0;
    out.contactW = 0;
  }

  /** Resolve both hands; the non-dominant hand first because the dominant one may be placed on it. */
  private signPair(plan: SignPlan, t: number, out: Record<Side, HandState>) {
    this.signState(plan, t, "left", out.left, null);
    this.signState(plan, t, "right", out.right, out.left);
  }

  /** Resolve the state of one hand at time t within a sign. */
  private signState(plan: SignPlan, t: number, side: Side, out: HandState, other: HandState | null) {
    const fr = plan.sample(t);
    const hs = side === "right" ? fr.dom : fr.nondom;
    if (!hs) { copyState(this.rest[side], out); return; }
    const h = this.rig.hands[side];
    mixShape(this.shape(hs.from.config), this.shape(hs.to.config), hs.mix, out.shape);
    out.contactW = out.shape.contact ? 1 : 0;
    out.quat.slerpQuaternions(this.orient(h, hs.from.config), this.orient(h, hs.to.config), hs.mix);
    applyWristMotion(h, out.quat, hs.wrist);
    // shape must be on the bones to measure contact points
    applyShape(h, out.shape, hs.wiggle);
    solveThumbContact(this.rig, h, out.shape, out.contactW);

    this.placedOnHand = false;
    const target = this.placeHand(plan, hs.from, side, out.quat, other, tmpA);
    let onHand = this.placedOnHand ? 1 : 0;
    if (hs.mix < 1 && hs.to !== hs.from) {
      this.placedOnHand = false;
      const t2 = this.placeHand(plan, hs.to, side, out.quat, other, tmpB);
      target.lerp(t2, hs.mix);
      onHand += ((this.placedOnHand ? 1 : 0) - onHand) * hs.mix;
    }
    out.handContact = onHand;
    out.wrist.set(target.x + hs.offset[0], target.y + hs.offset[1], target.z + hs.offset[2]);
    out.weight = 1;
    // stash the wiggle phase on the shape (applied again when the final pose is written)
    (out.shape as ShapePose & { wiggle?: number }).wiggle = hs.wiggle;
  }

  /** Wrist position that puts the right part of the hand at the posture's location. */
  private placeHand(plan: SignPlan, p: Posture, side: Side, q: THREE.Quaternion, other: HandState | null,
    out: THREE.Vector3): THREE.Vector3 {
    const h = this.rig.hands[side];
    const loc: Location | undefined = p.location;
    if (other && other.weight > 0) {
      if (p.constellation || loc?.kind === "hand") this.placedOnHand = true;
      if (p.constellation) return this.placeOnOtherHand(p.constellation.contact, p.constellation.dom, p.constellation.nondom, q, other, out);
      if (loc?.kind === "hand") return this.placeOnOtherHand(loc.contact ?? "touch", undefined, loc, q, other, out);
    }
    const body = loc?.kind === "body" ? loc : p.constellation?.at;
    const { site, gap } = resolveBody(this.body, body, side, plan.pairedSymmetric, tmpSite);
    // two-handed constellations are held a little in front of their body location
    const g = p.constellation || (side === "left" && plan.start.dom.constellation) ? Math.max(gap, CONTACT_GAP.close + 0.06) : gap;
    // contact point: the given hand part, else whichever part of the hand faces the site
    // contact point: the given hand part; for contact, whichever part faces the site; otherwise
    // the hand centre (as CWASA does for locations held away from the body)
    const c = body?.handPart ? this.handLocal(h, body.handPart, q, tmpC)
      : g > 0.1 ? this.handLocal(h, HAND_CENTRE, q, tmpC) : this.facingPoint(h, q, site.normal, tmpC);
    // contact gaps follow the body surface; larger distances go out into signing space
    const away = g > 0.1 ? tmpP.copy(site.normal).multiplyScalar(0.25).add(FORWARD).normalize() : site.normal;
    return out.copy(site.point).addScaledVector(away, g).sub(c);
  }

  /** Dominant hand placed against a site on the non-dominant hand (already solved in `other`). */
  private placeOnOtherHand(contact: string | undefined, domSite: HandSite | undefined, ndSite: HandSite | undefined,
    q: THREE.Quaternion, other: HandState, out: THREE.Vector3): THREE.Vector3 {
    const nd = this.rig.hands.left;
    // the left hand's bones currently carry its shape (signState ran for it just before)
    const site = this.handLocal(nd, ndSite, other.quat, tmpD).add(other.wrist);
    const normal = this.siteNormal(nd, ndSite, other.quat, tmpE);
    const gap = contact === "touch" || contact === "interlock" ? 0.006 : contact === "close" ? 0.03 : 0.07;
    const dc = this.handLocal(this.rig.hands.right, domSite, q, tmpC);
    return out.copy(site).addScaledVector(normal, gap).sub(dc);
  }

  /** Offset (avatar space, from the hand bone) of a hand site for hand orientation q. */
  private handLocal(h: HandRig, site: HandSite | undefined, q: THREE.Quaternion, out: THREE.Vector3) {
    h.hand.bone.updateMatrixWorld(true);
    const handPos = rootPosition(this.rig.root, h.hand.bone, tmpG);
    const curQ = rootQuaternion(this.rig.root, h.hand.bone, tmpQ);
    const p = this.sitePoint(h, site, out);
    return p.sub(handPos).applyQuaternion(curQ.invert()).applyQuaternion(q);
  }

  /** Avatar-space position of a hand site in the current bone pose. */
  private sitePoint(h: HandRig, site: HandSite | undefined, out: THREE.Vector3) {
    const pos = (b: THREE.Object3D, o: THREE.Vector3) => rootPosition(this.rig.root, b, o);
    const handPos = pos(h.hand.bone, tmpH);
    const mid1 = pos(h.fingers.Middle.joints[0].bone, tmpI);
    const N = this.currentNormal(h, tmpJ);
    const thick = mid1.distanceTo(handPos) * 0.14;
    const palmC = tmpK.copy(handPos).lerp(mid1, 0.55);
    const digit = (digits: string, joint: 0 | 1 | 3) => {
      out.set(0, 0, 0); let n = 0;
      for (const d of digits) {
        const f = DIGITS[d];
        if (!f) continue;
        const b = f === "Thumb" ? h.thumb.joints[joint === 0 ? 0 : joint === 1 ? 1 : 3].bone : h.fingers[f].joints[joint].bone;
        out.add(pos(b, tmpL)); n++;
      }
      return n ? out.divideScalar(n) : out.copy(palmC);
    };
    switch (site?.location) {
      case "handback": return out.copy(palmC).addScaledVector(N, -thick);
      case "wristback": return out.copy(handPos).addScaledVector(N, -thick);
      case "thumbside": case "side": return out.copy(pos(h.fingers.Index.joints[0].bone, tmpL)).lerp(handPos, 0.35);
      case "pinkyside": return out.copy(pos(h.fingers.Pinky.joints[0].bone, tmpL)).lerp(handPos, 0.35);
      case "thumbball": return out.copy(pos(h.thumb.joints[0].bone, tmpL)).lerp(palmC, 0.4).addScaledVector(N, thick);
      case "tip": case "nail": return digit(site.digits ?? "2", 3);
      case "midjoint": return digit(site.digits ?? "2", 1);
      case "base": return digit(site.digits ?? "2", 0);
      case "palm": return out.copy(palmC).addScaledVector(N, thick);
      case "centre": return out.copy(palmC).lerp(mid1, 0.35);
      default:
        if (site?.digits) return digit(site.digits, 3);
        return out.copy(palmC).addScaledVector(N, thick);
    }
  }

  private siteNormal(h: HandRig, site: HandSite | undefined, q: THREE.Quaternion, out: THREE.Vector3) {
    const F = tmpM.copy(h.bindF).applyQuaternion(tmpQ2.copy(h.hand.bindWorld).invert()).applyQuaternion(q);
    const N = out.copy(h.bindN).applyQuaternion(tmpQ2.copy(h.hand.bindWorld).invert()).applyQuaternion(q);
    const T = h.side === "right" ? tmpN.crossVectors(F, N) : tmpN.crossVectors(N, F);
    switch (site?.location) {
      case "handback": case "wristback": return N.negate();
      case "tip": case "nail": return N.copy(F);
      case "thumbside": case "side": return N.copy(T);
      case "pinkyside": return N.copy(T).negate();
      default: return N; // palm
    }
  }

  private currentNormal(h: HandRig, out: THREE.Vector3) {
    const q = rootQuaternion(this.rig.root, h.hand.bone, tmpQ3);
    return out.copy(h.bindN).applyQuaternion(tmpQ2.copy(h.hand.bindWorld).invert()).applyQuaternion(q).normalize();
  }

  /** The point of the hand that faces the site (most negative along the site normal). */
  private facingPoint(h: HandRig, q: THREE.Quaternion, normal: THREE.Vector3, out: THREE.Vector3) {
    let best = Infinity;
    for (const s of FACING_SITES) {
      const p = this.handLocal(h, s, q, tmpO);
      const d = p.dot(normal);
      if (d < best) { best = d; out.copy(p); }
    }
    return out;
  }

  // ------------------------------------------------------------------------------------------
  /** Write a resolved pose for both hands onto the skeleton. */
  private applyHands(st: Record<Side, HandState>) {
    for (const side of ["left", "right"] as const) {
      const s = st[side];
      const h = this.rig.hands[side];
      applyShape(h, s.shape, (s.shape as ShapePose & { wiggle?: number }).wiggle ?? NaN);
      solveThumbContact(this.rig, h, s.shape, s.contactW);
      this.solvedWrist[side].copy(s.wrist);
      solveArm(this.rig, h, s.wrist, s.quat);
    }
    if (this.handCollision) {
      this.lastCollision = separateHands(this.rig, this.volumes, this.solvedWrist,
        { right: st.right.weight, left: st.left.weight }, Math.max(st.right.handContact, st.left.handContact),
        (side) => solveArm(this.rig, this.rig.hands[side], this.solvedWrist[side], st[side].quat));
    } else {
      this.volumes.right.update(this.rig, this.rig.hands.right);
      this.volumes.left.update(this.rig, this.rig.hands.left);
      const d = overlap(this.volumes.right, this.volumes.left, { depth: 0, normal: tmpF }).depth;
      this.lastCollision = { depthBefore: d, depthAfter: d, iterations: 0, tolerance: 0 };
    }
  }

  /** Set a facial blendshape (ARKit name) on every face mesh; no-op on characters without a face rig. */
  private morph(name: string, value: number) {
    for (const m of this.faceMeshes) {
      const i = m.morphTargetDictionary![name];
      if (i !== undefined) m.morphTargetInfluences![i] = value;
    }
  }

  /** Natural blinking (every 2.5-6 s) and ISL question brows: raised for yes/no, furrowed for WH. */
  private updateFace(question: PlayOptions["question"], env: number) {
    if (!this.faceMeshes.length) return;
    const now = this.timer.getElapsed();
    let blink = 0;
    if (now >= this.nextBlink) {
      const u = (now - this.nextBlink) / 0.16;
      if (u >= 1) this.nextBlink = now + 2.5 + Math.random() * 3.5;
      else blink = Math.sin(Math.PI * u);
    }
    this.morph("EyeBlinkLeft", blink);
    this.morph("EyeBlinkRight", blink);
    const yn = question === "yesno" ? env : 0, wh = question === "wh" ? env : 0;
    this.morph("BrowInnerUp", 0.85 * yn);
    this.morph("BrowOuterUpLeft", 0.6 * yn);
    this.morph("BrowOuterUpRight", 0.6 * yn);
    this.morph("EyeWideLeft", 0.25 * yn);
    this.morph("EyeWideRight", 0.25 * yn);
    this.morph("BrowDownLeft", 0.75 * wh);
    this.morph("BrowDownRight", 0.75 * wh);
    this.morph("EyeSquintLeft", 0.3 * wh);
    this.morph("EyeSquintRight", 0.3 * wh);
  }

  private idle(t: number) {
    const breathe = Math.sin(t * 1.6) * 0.012;
    this.rig.spine2.bone.quaternion.copy(this.spineBind).multiply(tmpQ.setFromAxisAngle(X_AXIS, breathe));
  }

  private questionHead(perf: Performance, t: number) {
    const head = this.rig.head.bone;
    const env = smooth(Math.min(1, t / 0.4)) * smooth(Math.min(1, (perf.duration - t) / 0.4));
    this.updateFace(perf.question, env);
    if (!perf.question) { head.quaternion.copy(this.headBind); return; }
    // yes/no: head forward; wh: slight tilt
    const ang = perf.question === "yesno" ? 0.14 : 0.08;
    head.quaternion.copy(this.headBind).multiply(tmpQ.setFromAxisAngle(perf.question === "yesno" ? X_AXIS : Z_AXIS, ang * env));
  }

  // ------------------------------------------------------------------------------------------
  dispose() {
    cancelAnimationFrame(this.raf);
    this.resizeObs?.disconnect();
    this.timer.dispose();
    this.finish?.();
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
      mats.forEach((mat) => {
        Object.values(mat).forEach((v) => { if (v && (v as THREE.Texture).isTexture) (v as THREE.Texture).dispose(); });
        mat.dispose();
      });
    });
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
    this.listeners.sign.clear();
    this.listeners.state.clear();
  }

  /** @internal debug info for QA tools */
  debug() {
    const hand = (side: Side) => {
      const h = this.rig.hands[side];
      h.hand.bone.updateWorldMatrix(true, false);
      return {
        target: this.solvedWrist[side].toArray(),
        planned: this.stOut[side].wrist.toArray(),
        actual: rootPosition(this.rig.root, h.hand.bone).toArray(),
        elbow: rootPosition(this.rig.root, h.foreArm.bone).toArray(),
        shoulder: rootPosition(this.rig.root, h.arm.bone).toArray(),
      };
    };
    return { time: this.time, right: hand("right"), left: hand("left"), collision: { ...this.lastCollision },
      chin: this.body.sites.chin.point.toArray(),
      chest: this.body.sites.chest.point.toArray(), rest: this.body.rest.right.toArray() };
  }
}

const HAND_CENTRE: HandSite = { kind: "hand", location: "centre" };
const DIGITS: Record<string, "Thumb" | "Index" | "Middle" | "Ring" | "Pinky"> = { "1": "Thumb", "2": "Index", "3": "Middle", "4": "Ring", "5": "Pinky" };
const FACING_SITES: HandSite[] = [
  { kind: "hand", location: "palm" }, { kind: "hand", location: "handback" }, { kind: "hand", location: "tip", digits: "23" },
  { kind: "hand", location: "thumbside" }, { kind: "hand", location: "pinkyside" },
];
const X_AXIS = new THREE.Vector3(1, 0, 0), Z_AXIS = new THREE.Vector3(0, 0, 1), FORWARD = new THREE.Vector3(0, 0, 1);
const tmpA = new THREE.Vector3(), tmpB = new THREE.Vector3(), tmpC = new THREE.Vector3(), tmpD = new THREE.Vector3();
const tmpE = new THREE.Vector3(), tmpF = new THREE.Vector3(), tmpG = new THREE.Vector3(), tmpH = new THREE.Vector3();
const tmpI = new THREE.Vector3(), tmpJ = new THREE.Vector3(), tmpK = new THREE.Vector3(), tmpL = new THREE.Vector3();
const tmpM = new THREE.Vector3(), tmpN = new THREE.Vector3(), tmpO = new THREE.Vector3(), tmpP = new THREE.Vector3();
const tmpQ = new THREE.Quaternion(), tmpQ2 = new THREE.Quaternion(), tmpQ3 = new THREE.Quaternion();
const tmpSite: Site = { point: new THREE.Vector3(), normal: new THREE.Vector3() };

const smooth = (u: number) => { const x = THREE.MathUtils.clamp(u, 0, 1); return x * x * (3 - 2 * x); };

function copyState(a: HandState, out: HandState) {
  out.weight = a.weight; out.wrist.copy(a.wrist); out.quat.copy(a.quat); mixShape(a.shape, a.shape, 0, out.shape); out.contactW = a.contactW;
  out.handContact = a.handContact;
  (out.shape as ShapePose & { wiggle?: number }).wiggle = NaN;
}

const ARC = new THREE.Vector3();
function blendState(a: HandState, b: HandState, u: number, out: HandState) {
  out.wrist.lerpVectors(a.wrist, b.wrist, u);
  // arc slightly forward so hands don't cut through the body between signs
  const dist = a.wrist.distanceTo(b.wrist);
  out.wrist.addScaledVector(ARC.set(0, 0, 1), Math.min(0.08, dist * 0.35) * Math.sin(Math.PI * u));
  out.quat.slerpQuaternions(a.quat, b.quat, u);
  mixShape(a.shape, b.shape, u, out.shape);
  out.contactW = a.contactW + (b.contactW - a.contactW) * u;
  out.handContact = a.handContact + (b.handContact - a.handContact) * u;
  out.weight = a.weight + (b.weight - a.weight) * u;
  (out.shape as ShapePose & { wiggle?: number }).wiggle = NaN;
}
