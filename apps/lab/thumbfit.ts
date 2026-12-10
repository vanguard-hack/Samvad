// QA tool: fit thumb pose parameters to target positions in the hand frame (reference rig).
import { applyShape } from "../../packages/avatar-three/src/solver";
import { shapeFor } from "../../packages/avatar-three/src/handshapes";
export function fitThumb(av: any, handshape: string, targets: { t2: number[]; tip: number[] }, iters = 4000) {
  const r = av.rig.hands.right, R = av.rig.root;
  const P = (b: any) => R.worldToLocal(b.getWorldPosition(new av.camera.position.constructor()));
  const base = shapeFor({ handshape } as any);
  const measure = (th: any) => {
    applyShape(r, { ...base, thumb: th }, NaN);
    r.hand.bone.updateMatrixWorld(true);
    const h = P(r.hand.bone), m = P(r.fingers.Middle.joints[0].bone), i1 = P(r.fingers.Index.joints[0].bone), p1 = P(r.fingers.Pinky.joints[0].bone);
    const F = m.clone().sub(h).normalize(), T = i1.clone().sub(p1); T.addScaledVector(F, -T.dot(F)).normalize(); const N = T.clone().cross(F).normalize();
    const L = m.distanceTo(h);
    const loc = (b: any) => { const d = P(b).sub(h); return [d.dot(F) / L, d.dot(N) / L, d.dot(T) / L]; };
    return { t2: loc(r.thumb.joints[1].bone), tip: loc(r.thumb.joints[3].bone) };
  };
  const err = (m: any) => targets.t2.reduce((a, v, i) => a + (m.t2[i] - v) ** 2, 0) * 0.5 + targets.tip.reduce((a, v, i) => a + (m.tip[i] - v) ** 2, 0);
  let best = { abduct: 0.3, flex: [0.3, 0.3, 0.2], roll: 0.2 }, bestE = err(measure(best));
  let step = 0.5;
  for (let k = 0; k < iters; k++) {
    // anatomical limits: base may lift slightly off the palm; middle/end joints only flex
    const LIM = [[-0.7, 1.3], [-0.15, 1.2], [-0.1, 1.2]];
    const clamp = (v: number, [a, b]: number[]) => Math.max(a, Math.min(b, v));
    const c = { abduct: clamp(best.abduct + (Math.random() - 0.5) * step, [-0.8, 1.2]),
      flex: best.flex.map((f, j) => clamp(f + (Math.random() - 0.5) * step, LIM[j])),
      roll: clamp(best.roll + (Math.random() - 0.5) * step, [-0.4, 0.9]) };
    const e = err(measure(c));
    if (e < bestE) { best = c; bestE = e; }
    if (k % 500 === 499) step *= 0.6;
  }
  return { best: { abduct: +best.abduct.toFixed(2), flex: best.flex.map((x) => +x.toFixed(2)), roll: +best.roll.toFixed(2) }, err: +bestE.toFixed(4), result: measure(best) };
}
