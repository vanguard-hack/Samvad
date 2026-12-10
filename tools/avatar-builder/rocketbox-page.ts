// Browser entry: converts a Rocketbox character and exposes the GLB on window for build_rocketbox.py.
//   ?base=/rbx&fbx=Medical_Male_03_facial.fbx&prefix=m153&name=Doctor&extra=stetoskop
//   ?base=/rbxy&fbx=Medical_Male_01_facial.fbx&prefix=m152&name=YoungDoctor&extra=opacity.png
import { convertRocketbox } from "./rocketbox";
const q = new URLSearchParams(location.search);
const base = q.get("base") ?? "/rbx";
const prefix = q.get("prefix") ?? "m153";
const extra = q.get("extra") ?? "stetoskop";
convertRocketbox({
  fbxUrl: `${base}/${q.get("fbx") ?? "Medical_Male_03_facial.fbx"}`,
  textureBase: base,
  name: q.get("name") ?? "Doctor",
  textures: {
    body: [`${prefix}_body_color.jpg`, `${prefix}_body_normal.jpg`],
    head: [`${prefix}_head_color.jpg`, `${prefix}_head_normal.jpg`],
    // "opacity.png": colour+alpha cut-out map without a normal map
    extra: extra.endsWith(".png") ? [`${prefix}_${extra.replace(/\.png$/, "")}_color.png`] : [`${prefix}_${extra}_color.jpg`, `${prefix}_${extra}_normal.jpg`],
  },
}).then(({ glb, info }) => {
  let s = ""; const u = new Uint8Array(glb);
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  (window as any).GLB_B64 = btoa(s); (window as any).INFO = info;
}).catch((e) => { (window as any).ERR = String(e?.stack ?? e); });
