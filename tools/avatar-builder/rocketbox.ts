/**
 * Microsoft Rocketbox character (FBX, MIT licence) -> web-ready GLB for the signing engine.
 *
 *  - centimetres -> metres; keeps the Biped skeleton (engine maps it with rocketboxBoneMap)
 *  - adds fingertip end bones (Biped fingers stop at the third joint; the engine needs tips)
 *  - splits the mesh by material (body, head, stethoscope) and keeps a small set of facial
 *    blendshapes on the head only (eyebrows, blinks, jaw, smile, visemes): ~1 MB instead of ~100 MB
 *  - PBR materials (colour + normal maps, 1024 px)
 */
import * as THREE from "three";
import { FBXLoader } from "three/addons/loaders/FBXLoader.js";
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";

/** Facial shapes kept for the avatar (ARKit names + visemes). */
export const KEEP_MORPHS = [
  "BrowInnerUp", "BrowDownLeft", "BrowDownRight", "BrowOuterUpLeft", "BrowOuterUpRight",
  "EyeBlinkLeft", "EyeBlinkRight", "EyeWideLeft", "EyeWideRight", "EyeSquintLeft", "EyeSquintRight",
  "JawOpen", "MouthClose", "MouthSmileLeft", "MouthSmileRight", "MouthFunnel", "MouthPucker",
  "MouthPressLeft", "MouthPressRight", "MouthFrownLeft", "MouthFrownRight", "CheekPuff",
  "VI_01_PP", "VI_02_FF", "VI_03_TH", "VI_04_DD", "VI_05_KK", "VI_06_CH", "VI_07_SS", "VI_08_nn",
  "VI_09_RR", "VI_10_aa", "VI_11_E", "VI_12_I", "VI_13_O", "VI_14_U",
];

export interface ConvertOptions {
  fbxUrl: string;
  /** texture folder; FBX texture references are mapped to `<base>/<name>.jpg` */
  textureBase: string;
  /** [colour, normal]; a .png colour map with alpha becomes an alpha-tested (cut-out) material, normal optional */
  textures: { body: [string, string]; head: [string, string]; extra?: [string, string?] };
  name: string;
}

function cleanMorphName(n: string) {
  // "blendShape1.AK_09_EyeBlinkLeft" -> "EyeBlinkLeft", "blendShape1.AA_VI_10_aa" -> "VI_10_aa"
  const s = n.replace(/^.*\./, "");
  const m = /^AK_\d+_(.+)$/.exec(s);
  if (m) return m[1];
  return s.replace(/^AA_/, "");
}

export async function convertRocketbox(o: ConvertOptions): Promise<{ glb: ArrayBuffer; info: Record<string, unknown> }> {
  const manager = new THREE.LoadingManager();
  manager.setURLModifier((u) => (/\.(tga|png|jpg)$/i.test(u) ? `${o.textureBase}/${u.replace(/^.*[\\/]/, "").replace(/\.tga$/i, ".jpg")}` : u));
  const fbx = await new FBXLoader(manager).loadAsync(o.fbxUrl);

  const root = new THREE.Group();
  root.name = o.name;
  fbx.scale.setScalar(0.01); // cm -> m
  root.add(fbx);
  root.updateMatrixWorld(true);

  // --- fingertip end bones -------------------------------------------------------------------
  const tips: string[] = [];
  for (const side of ["L", "R"]) {
    for (const f of ["0", "1", "2", "3", "4"]) {
      const b1 = fbx.getObjectByName(`Bip01_${side}_Finger${f}1`), b2 = fbx.getObjectByName(`Bip01_${side}_Finger${f}2`);
      if (!b1 || !b2) continue;
      const p1 = b1.getWorldPosition(new THREE.Vector3()), p2 = b2.getWorldPosition(new THREE.Vector3());
      const tipWorld = p2.clone().addScaledVector(p2.clone().sub(p1), f === "0" ? 0.95 : 0.85);
      const tip = new THREE.Bone();
      tip.name = `Bip01_${side}_Finger${f}Tip`;
      b2.add(tip);
      tip.position.copy(b2.worldToLocal(tipWorld));
      tips.push(tip.name);
    }
  }

  // --- split by material, keep a few morphs on the head -----------------------------------------
  const tex = new THREE.TextureLoader();
  const load = async (file: string, color: boolean) => {
    const t = await tex.loadAsync(`${o.textureBase}/${file}`);
    t.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.flipY = true;
    t.name = file.replace(/\.\w+$/, "");
    // GLTFExporter: keep JPEG (PNG would triple the file size), except for cut-out maps that need alpha
    t.userData.mimeType = /\.png$/i.test(file) ? "image/png" : "image/jpeg";
    return t;
  };
  const matFor = async (key: "body" | "head" | "extra") => {
    const pair = o.textures[key];
    if (!pair) return new THREE.MeshStandardMaterial({ color: 0x888888 });
    const [c, n] = await Promise.all([load(pair[0], true), pair[1] ? load(pair[1], false) : Promise.resolve(null)]);
    const cutout = /\.png$/i.test(pair[0]);
    return new THREE.MeshStandardMaterial({
      name: key, map: c, normalMap: n, roughness: key === "head" ? 0.62 : 0.8, metalness: 0,
      ...(cutout ? { alphaTest: 0.5, side: THREE.DoubleSide } : {}),
    });
  };
  const mats = { body: await matFor("body"), head: await matFor("head"), extra: await matFor("extra") };

  const meshes: THREE.SkinnedMesh[] = [];
  fbx.traverse((x) => { if ((x as THREE.SkinnedMesh).isSkinnedMesh) meshes.push(x as THREE.SkinnedMesh); });
  if (meshes.length !== 1) throw new Error(`expected one skinned mesh, found ${meshes.length}`);
  const src = meshes[0];
  const srcMats = ([] as THREE.Material[]).concat(src.material);
  const geo = src.geometry;
  const groups = geo.groups.length ? geo.groups : [{ start: 0, count: geo.index ? geo.index.count : geo.attributes.position.count, materialIndex: 0 }];
  const dict = src.morphTargetDictionary ?? {};
  const keepIdx = Object.entries(dict)
    .map(([n, i]) => ({ n: cleanMorphName(n), i }))
    .filter((m) => KEEP_MORPHS.includes(m.n));

  const out: THREE.SkinnedMesh[] = [];
  for (const g of groups) {
    const mName = srcMats[g.materialIndex ?? 0]?.name ?? "";
    const key: "body" | "head" | "extra" = /head/i.test(mName) ? "head" : /body/i.test(mName) ? "body" : "extra";
    // gather the group's vertices and re-index them
    const index = geo.index ? geo.index.array : null;
    const remap = new Map<number, number>();
    const tri: number[] = [];
    for (let k = g.start; k < g.start + g.count; k++) {
      const v = index ? index[k] : k;
      let n = remap.get(v);
      if (n === undefined) { n = remap.size; remap.set(v, n); }
      tri.push(n);
    }
    const order = [...remap.keys()];
    const part = new THREE.BufferGeometry();
    for (const name of ["position", "normal", "uv", "skinIndex", "skinWeight"]) {
      const a = geo.attributes[name] as THREE.BufferAttribute | undefined;
      if (!a) continue;
      const arr = new (a.array.constructor as any)(order.length * a.itemSize);
      order.forEach((v, i) => { for (let c = 0; c < a.itemSize; c++) arr[i * a.itemSize + c] = a.array[v * a.itemSize + c]; });
      part.setAttribute(name, new THREE.BufferAttribute(arr, a.itemSize, a.normalized));
    }
    part.setIndex(tri);
    let targetNames: string[] = [];
    if (key === "head" && keepIdx.length && geo.morphAttributes.position) {
      part.morphAttributes.position = keepIdx.map(({ i }) => {
        const a = geo.morphAttributes.position[i];
        const arr = new Float32Array(order.length * 3);
        order.forEach((v, j) => { arr[j * 3] = a.getX(v); arr[j * 3 + 1] = a.getY(v); arr[j * 3 + 2] = a.getZ(v); });
        return new THREE.BufferAttribute(arr, 3);
      });
      part.morphTargetsRelative = geo.morphTargetsRelative;
      targetNames = keepIdx.map((m) => m.n);
    }
    const m = new THREE.SkinnedMesh(part, mats[key]);
    m.name = `${o.name}_${key}`;
    if (targetNames.length) {
      m.morphTargetDictionary = Object.fromEntries(targetNames.map((n, i) => [n, i]));
      m.morphTargetInfluences = targetNames.map(() => 0);
    }
    m.position.copy(src.position); m.quaternion.copy(src.quaternion); m.scale.copy(src.scale);
    src.parent!.add(m);
    m.bind(src.skeleton, src.bindMatrix);
    m.frustumCulled = false;
    out.push(m);
  }
  src.removeFromParent();

  const glb = (await new GLTFExporter().parseAsync(root, { binary: true, maxTextureSize: 1024 })) as ArrayBuffer;
  return { glb, info: { meshes: out.map((m) => [m.name, m.geometry.attributes.position.count, Object.keys(m.morphTargetDictionary ?? {}).length]), tips: tips.length, morphsKept: keepIdx.map((k) => k.n), bytes: glb.byteLength } };
}
