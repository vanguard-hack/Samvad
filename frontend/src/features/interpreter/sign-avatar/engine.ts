import * as THREE from "three"
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js"

import { makeBuilder, type BuiltSign } from "./builder"
import { SIGN_KIT_REST } from "./sign-kit-signs"
import type { AnySign, Pose, Sign } from "./signs"

/**
 * A 3D person who signs: loads a rigged humanoid with a Mixamo-style skeleton (joints named like
 * "RightHandIndex1", with or without Mixamo's "mixamorig" prefix: Avaturn and Ready Player Me
 * avatars leave it off), frames the signing space (head to waist, both hands) and plays signs,
 * each a run of poses the joints turn to in turn.
 *
 * Signs are written for a "source" skeleton whose joints all at 0 make a T-pose (Sign-Kit's ybot).
 * Another avatar's joints rest at other angles, and may even be oriented differently (one Mixamo
 * character's shoulders were a quarter turn apart from ybot's), so angles can't be copied across. Instead the
 * engine keeps the source skeleton's angles and, every frame, turns each of the avatar's joints so
 * it faces the way the source joint would: the source's turn away from its T-pose, applied to the
 * avatar's own T-pose (from its "TPose" animation; without one, its resting pose is taken as one).
 */

/**
 * Arms hanging relaxed at the sides, elbows a little bent, as a signer stands between signs and
 * holds the hand that isn't signing. (Joint angles for the source skeleton: all 0 is a T-pose.)
 */
const REST: Pose = [
  ["mixamorigNeck", "x", 0.1],
  ["mixamorigLeftArm", "z", -1.3],
  ["mixamorigRightArm", "z", 1.3],
  ["mixamorigLeftForeArm", "y", -0.35],
  ["mixamorigRightForeArm", "y", 0.35],
]
/** How long a pose takes to reach, and how long it is held (ms), at speed 1. */
const MOVE_MS = 380
const HOLD_MS = 300

type Item = { sign: AnySign; index: number }

/** A joint's name without Mixamo's prefix, so "mixamorig:LeftArm", "mixamorigLeftArm" and "LeftArm" match. */
const jointKey = (name: string) => name.replace(/^mixamorig:?/, "")
/** One of the avatar's joints, parents before children. */
type Joint = { bone: THREE.Object3D; parent: Joint | null; tPose: THREE.Quaternion }

const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2)

export class SignAvatar {
  readonly ready: Promise<void>
  private renderer: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private camera = new THREE.PerspectiveCamera(28, 1, 0.1, 50)
  private model: THREE.Object3D | null = null
  private joints: Joint[] = []
  private names = new Map<string, THREE.Object3D>()
  /** The world rotation above the hips (the model's own), which retargeting leaves alone. */
  private rootWorld = new THREE.Quaternion()
  /** The source skeleton's joint angles, by jointKey; a joint not listed is at 0. */
  private source = new Map<string, THREE.Euler>()
  private resize: ResizeObserver
  private frame = 0
  private disposed = false
  private speed = 1
  /** Bumped to drop what is playing (stop, new sentence, dispose). */
  private run = 0
  private container: HTMLElement
  private options: { reducedMotion?: boolean }
  /** Signs given as descriptions, solved for this avatar once each. */
  private build: ((sign: BuiltSign) => Pose[]) | null = null
  private built = new WeakMap<BuiltSign, Sign>()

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
      })
      this.scene.add(model)
      this.model = model
      this.learnTPose(model, gltf.animations)
      this.setPose(REST)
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
      // A recorded word flows from pose to pose at its own pace; a letter's poses are each held.
      const flowMs = "built" in sign ? sign.frameMs : undefined
      const poses = this.resolve(sign)
      for (const [i, pose] of poses.entries()) {
        if (mine !== this.run) return
        await this.moveTo(pose, (flowMs ?? MOVE_MS) / this.speed, mine)
        if (!flowMs || i === poses.length - 2) await this.wait(HOLD_MS / this.speed)
      }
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

  /** A sign's poses: given, or solved from its description for this avatar's body. */
  private resolve(sign: AnySign): Sign {
    // Sign-Kit's signs set only the joints they change, from its own raised resting pose: start
    // from that pose so they look as Sign-Kit made them.
    if (!("built" in sign)) return sign.length ? [[...SIGN_KIT_REST, ...sign[0]], ...sign.slice(1)] : sign
    let poses = this.built.get(sign)
    if (!poses) {
      this.build ??= makeBuilder({ measure: (pose, joints) => this.measure(pose, joints), rest: REST })
      poses = this.build(sign)
      this.built.set(sign, poses)
    }
    return poses
  }

  /** Where joints would be with `pose` applied over a T-pose; the avatar is left as it was. */
  private measure(pose: Pose, joints: string[]) {
    const source = new Map([...this.source].map(([k, e]) => [k, e.clone()]))
    const turns = this.joints.map((j) => j.bone.quaternion.clone())
    this.source.clear()
    this.setPose(pose)
    this.model?.updateMatrixWorld(true)
    const out = new Map<string, THREE.Vector3>()
    for (const j of joints) {
      const bone = this.names.get(jointKey(j))
      if (bone) out.set(j, bone.getWorldPosition(new THREE.Vector3()))
    }
    this.source = source
    this.joints.forEach((j, i) => j.bone.quaternion.copy(turns[i]))
    this.model?.updateMatrixWorld(true)
    return out
  }

  /** Records each joint's world rotation in the avatar's T-pose, parents first. */
  private learnTPose(model: THREE.Object3D, clips: THREE.AnimationClip[]) {
    const tPose = clips.find((c) => c.name === "TPose")
    if (tPose) {
      const mixer = new THREE.AnimationMixer(model)
      mixer.clipAction(tPose).play()
      mixer.update(0) // left applied: retargeting sets every rotation from here on anyway
    }
    model.updateMatrixWorld(true)
    let hips: THREE.Object3D | undefined
    model.traverse((o) => {
      if (!hips && (o as THREE.Bone).isBone && jointKey(o.name) === "Hips") hips = o
    })
    if (!hips) return
    hips.parent?.getWorldQuaternion(this.rootWorld)
    const byBone = new Map<THREE.Object3D, Joint>()
    hips.traverse((bone) => {
      const joint: Joint = { bone, parent: byBone.get(bone.parent!) ?? null, tPose: bone.getWorldQuaternion(new THREE.Quaternion()) }
      byBone.set(bone, joint)
      this.joints.push(joint)
      this.names.set(jointKey(bone.name), bone)
    })
  }

  /** Turns every joint to match the source skeleton (see the class comment). */
  private retarget() {
    const turn = new Map<Joint, THREE.Quaternion>() // the source joint's world turn from its T-pose
    const world = new Map<Joint, THREE.Quaternion>() // where the avatar's joint ends up
    const q = new THREE.Quaternion()
    for (const joint of this.joints) {
      const t = joint.parent ? turn.get(joint.parent)!.clone() : new THREE.Quaternion()
      const angles = this.source.get(jointKey(joint.bone.name))
      if (angles) t.multiply(q.setFromEuler(angles))
      turn.set(joint, t)
      const w = t.clone().multiply(joint.tPose)
      world.set(joint, w)
      const parentWorld = joint.parent ? world.get(joint.parent)! : this.rootWorld
      joint.bone.quaternion.copy(parentWorld.clone().invert().multiply(w))
    }
  }

  private angle(name: string) {
    const key = jointKey(name)
    let e = this.source.get(key)
    if (!e) {
      e = new THREE.Euler()
      this.source.set(key, e)
    }
    return e
  }

  private setPose(pose: Pose) {
    for (const [name, axis, to] of pose) this.angle(name)[axis] = to
    this.retarget()
  }

  /**
   * Turns the pose's joints there over `ms`, eased; joints the pose doesn't name stay put. Each
   * joint takes its shortest turn to the new pose (angles moved one axis at a time would swing
   * the arms out and back on the way).
   */
  private moveTo(pose: Pose, ms: number, mine: number) {
    const from = this.joints.map((j) => j.bone.quaternion.clone())
    this.setPose(pose) // the source skeleton is at the new pose from here on
    if (this.options.reducedMotion || ms <= 0) return Promise.resolve()
    const to = this.joints.map((j) => j.bone.quaternion.clone())
    const blend = (k: number) => this.joints.forEach((j, i) => j.bone.quaternion.slerpQuaternions(from[i], to[i], k))
    blend(0)
    return new Promise<void>((resolve) => {
      const start = performance.now()
      const step = (now: number) => {
        if (this.disposed) return resolve()
        // Dropped mid-way: the next move starts from wherever the joints are now.
        if (mine !== this.run) return resolve()
        const t = Math.min(1, (now - start) / ms)
        blend(ease(t))
        if (t < 1) requestAnimationFrame(step)
        else resolve()
      }
      requestAnimationFrame(step)
    })
  }

  private wait(ms: number) {
    return new Promise<void>((resolve) => window.setTimeout(resolve, ms))
  }

  /**
   * Only the upper body: head to waist, with room either side for the hands. The bottom of the
   * view always sits at the waist, so the legs never show.
   */
  private frameUpperBody(model: THREE.Object3D) {
    model.updateMatrixWorld(true)
    const head = this.names.get("Head")
    const hips = this.names.get("Hips")
    const top = head ? head.getWorldPosition(new THREE.Vector3()).y + 0.4 : 2
    const bottom = hips ? hips.getWorldPosition(new THREE.Vector3()).y - 0.05 : 0.9
    const height = top - bottom
    // Fits the height, and at least a 1.3 m wide signing space when the panel is narrow: signs can
    // reach out to the side and above the head.
    const halfFov = THREE.MathUtils.degToRad(this.camera.fov / 2)
    const byHeight = height / 2 / Math.tan(halfFov)
    const byWidth = 0.65 / (Math.tan(halfFov) * this.camera.aspect)
    const distance = Math.max(byHeight, byWidth)
    // A narrow panel shows more than head to waist. Keep the bottom edge at the waist and give the
    // extra room to the space above the head, rather than showing the legs.
    const center = bottom + distance * Math.tan(halfFov)
    this.camera.position.set(0, center, distance)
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
