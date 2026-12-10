// Runs in a browser: base model -> doctor -> GLB (exposed on window for the export script).
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";
import { buildDoctor } from "./doctor";

const base = new URLSearchParams(location.search).get("base") ?? "/isl/apps/demo/public/models/ybot.glb";
(async () => {
  const gltf = await new GLTFLoader().loadAsync(base);
  const { body, hands } = buildDoctor(gltf.scene);
  const glb = (await new GLTFExporter().parseAsync(gltf.scene, { binary: true })) as ArrayBuffer;
  let s = ""; const u = new Uint8Array(glb);
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  (window as any).GLB_B64 = btoa(s);
  (window as any).STATS = { bodyVerts: body.geometry.attributes.position.count, handVerts: hands.geometry.attributes.position.count, bytes: glb.byteLength };
})().catch((e) => { (window as any).ERR = String(e?.stack ?? e); });
