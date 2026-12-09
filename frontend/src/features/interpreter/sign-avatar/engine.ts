import * as THREE from "three"
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js"

import type { Pose, Sign } from "./signs"

/**
 * A 3D person who signs: loads a rigged humanoid (Mixamo skeleton, so joints are named like
 * "mixamorigRightHandIndex1"), frames the signing space (head to waist, both hands) and plays
 * signs, each a run of poses the joints turn to in turn.
 */

/** Hands down, relaxed: where every sentence starts and ends. Joint angles in radians. */
const REST: Pose = [
  ["mixamorigLeftArm", "x", 1.2],
  ["mixamorigRightArm", "x", 1.2],
  ["mixamorigLeftForeArm", "z", 0.15],
  ["mixamorigRightForeArm", "z", -0.15],
]

/** How long a pose takes to reach, and the hold between signs (ms), at speed 1. */
const MOVE_MS = 380
const HOLD_MS = 260

type Item = { sign: Sign; index: number }

const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2)

export class SignAvatar {
  readonly ready: Promise<void>
  private renderer: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private camera = new THREE.PerspectiveCamera(28, 1, 0.1, 50)
  private bones = new Map<string, THREE.Object3D>()
  private model: THREE.Object3D | null = null
  private resize: ResizeObserver
  private frame = 0
  private disposed = false
  private speed = 1
  /** Bumped to drop what is playing (stop, new sentence, dispose). */
  private run = 0

  private container: HTMLElement
  private options: { reducedMotion?: boolean }

  /** `reducedMotion` snaps to each pose (for tests): signing is the message, so the app never sets it. */
  constructor(container: HTMLElement, url: string, options: { reducedMotion?: boolean } = {}) {
    this.container = container
    this.options = options
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    this.renderer.setClearColor(0x000000, 0)
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.domElement.style.display = "block"
    container.appendChild(this.renderer.domElement)

    // Soft, even light from the front so the hands read well; a cooler fill from behind.
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8f99, 2.2))
    const key = new THREE.DirectionalLight(0xffffff, 2.2)
    key.position.set(0.6, 2.2, 2.5)
    this.scene.add(key)
    const rim = new THREE.DirectionalLight(0xcfe0ff, 1.2)
    rim.position.set(-1.5, 2, -2)
    this.scene.add(rim)

    this.resize = new ResizeObserver(() => this.fit())
    this.resize.observe(container)
    this.fit()

    this.ready = new GLTFLoader().loadAsync(url).then((gltf) => {
      if (this.disposed) return
      const model = gltf.scene
      model.traverse((o) => {
        if ((o as THREE.SkinnedMesh).isSkinnedMesh) o.frustumCulled = false
        if ((o as THREE.Bone).isBone) this.bones.set(o.name, o)
      })
      this.scene.add(model)
      this.apply(REST)
      this.model = model
      this.frameUpperBody(model)
      this.loop()
    })
  }

  /** Plays signs in order; `onSign` hears the index of each as it starts. Resolves when done or dropped. */
  async play(signs: Item[], onSign?: (index: number) => void) {
    const mine = ++this.run
    await this.ready
    for (const { sign, index } of signs) {
      if (mine !== this.run) return
      onSign?.(index)
      for (const pose of sign) {
        if (mine !== this.run) return
        await this.moveTo(pose, MOVE_MS / this.speed, mine)
      }
      await this.wait(HOLD_MS / this.speed)
    }
    if (mine === this.run) await this.moveTo(REST, MOVE_MS / this.speed, mine)
  }

  /** Drops what is playing and lowers the hands. */
  stop() {
    const mine = ++this.run
    void this.ready.then(() => this.moveTo(REST, MOVE_MS, mine))
  }

  setSpeed(speed: number) {
    this.speed = Math.max(0.25, Math.min(3, speed))
  }

  dispose() {
    this.disposed = true
    this.run++
    cancelAnimationFrame(this.frame)
    this.resize.disconnect()
    this.scene.traverse((o) => {
      const mesh = o as THREE.Mesh
      if (!mesh.isMesh) return
      mesh.geometry.dispose()
      for (const m of [mesh.material].flat()) {
        for (const value of Object.values(m)) if (value instanceof THREE.Texture) value.dispose()
        m.dispose()
      }
    })
    this.renderer.dispose()
    this.renderer.domElement.remove()
  }

  /** Turns the pose's joints there over `ms`, eased; joints the pose doesn't name stay put. */
  private moveTo(pose: Pose, ms: number, mine: number) {
    const moves = pose.flatMap(([name, axis, to]) => {
      const bone = this.bones.get(name)
      return bone ? [{ bone, axis, from: bone.rotation[axis], to }] : []
    })
    if (this.options.reducedMotion || ms <= 0) {
      for (const m of moves) m.bone.rotation[m.axis] = m.to
      return Promise.resolve()
    }
    return new Promise<void>((resolve) => {
      const start = performance.now()
      const step = (now: number) => {
        if (mine !== this.run || this.disposed) return resolve()
        const t = Math.min(1, (now - start) / ms)
        const k = ease(t)
        for (const m of moves) m.bone.rotation[m.axis] = m.from + (m.to - m.from) * k
        if (t < 1) requestAnimationFrame(step)
        else resolve()
      }
      requestAnimationFrame(step)
    })
  }

  private apply(pose: Pose) {
    for (const [name, axis, to] of pose) {
      const bone = this.bones.get(name)
      if (bone) bone.rotation[axis] = to
    }
  }

  private wait(ms: number) {
    return new Promise<void>((resolve) => window.setTimeout(resolve, ms))
  }

  /** Head to waist, with room either side for the hands. */
  private frameUpperBody(model: THREE.Object3D) {
    model.updateMatrixWorld(true)
    const head = this.bones.get("mixamorigHead")
    const hips = this.bones.get("mixamorigHips")
    const top = head ? head.getWorldPosition(new THREE.Vector3()).y + 0.3 : 1.9
    const bottom = hips ? hips.getWorldPosition(new THREE.Vector3()).y - 0.15 : 0.8
    const height = top - bottom
    const center = (top + bottom) / 2
    // Fits the height, and at least a 1 m wide signing space when the panel is narrow.
    const halfFov = THREE.MathUtils.degToRad(this.camera.fov / 2)
    const byHeight = height / 2 / Math.tan(halfFov)
    const byWidth = 0.5 / (Math.tan(halfFov) * this.camera.aspect)
    this.camera.position.set(0, center, Math.max(byHeight, byWidth))
    this.camera.lookAt(0, center, 0)
  }

  private fit() {
    const { clientWidth: w, clientHeight: h } = this.container
    if (!w || !h) return
    this.renderer.setSize(w, h)
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
    if (this.model) this.frameUpperBody(this.model)
  }

  private loop = () => {
    if (this.disposed) return
    this.frame = requestAnimationFrame(this.loop)
    this.renderer.render(this.scene, this.camera)
  }
}
