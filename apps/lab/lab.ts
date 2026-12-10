import { fitThumb } from "./thumbfit";
import { SignAvatar, staticLexicon } from "@isl/avatar-three";
import { parseSigml, planSign } from "@isl/sigml-core";
const el = document.getElementById("stage")!;
const lex = staticLexicon("/isl/data/lexicon");
(async () => {
  const av = await SignAvatar.create({ container: el, modelUrl: "/isl/apps/demo/public/models/" + (new URLSearchParams(location.search).get("model") ?? "ybot") + ".glb", background: "#e9edf3",
    camera: (new URLSearchParams(location.search).get("cam") as any) ?? "front", onError: (e) => console.error(e) });
  (window as any).AV = av;
  (window as any).LAB = {
    async load(glosses: string[]) {
      const r = await lex.lookup(glosses);
      const p = av.play(r.signs); av.pause(); (window as any).__p = p;
      return { missing: r.missing, duration: av.duration, plans: r.signs.map((s) => planSign(s).duration) };
    },
    seek: (t: number) => av.seek(t),
    async loadText(sigml: string) {
      const signs = parseSigml(sigml);
      const p = av.play(signs); av.pause(); (window as any).__p = p;
      return { missing: [], duration: av.duration, plans: signs.map((s) => planSign(s).duration) };
    },
    parse: parseSigml,
    fitThumb: (hs: string, t: any) => fitThumb(av, hs, t),
    /** QA: run every sign through the solver at several times; report errors, IK miss and solve time */
    async stress(glosses: string[], steps = 12) {
      const out: any[] = [];
      const times: number[] = [];
      for (const g of glosses) {
        const r = await lex.lookup([g]);
        if (!r.signs.length) { out.push({ g, missing: true }); continue; }
        try {
          const p = av.play(r.signs); av.pause(); void p;
          let maxMiss = 0, nan = false, pen0 = -1, pen1 = -1, worstT = 0;
          for (let k = 0; k <= steps; k++) {
            const t0 = performance.now();
            av.seek((av.duration * k) / steps, false);
            times.push(performance.now() - t0);
            const d = av.debug();
            if (d.collision.depthBefore > pen0) { pen0 = d.collision.depthBefore; worstT = (av.duration * k) / steps; }
            pen1 = Math.max(pen1, d.collision.depthAfter - d.collision.tolerance);
            for (const side of ["right", "left"] as const) {
              const a = d[side].actual, b = d[side].target;
              const miss = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
              if (!Number.isFinite(miss)) nan = true; else maxMiss = Math.max(maxMiss, miss);
            }
          }
          out.push({ g, maxMiss, nan, pen0, pen1, worstT });
        } catch (e: any) { out.push({ g, error: String(e?.message ?? e) }); }
      }
      av.stop();
      times.sort((a, b) => a - b);
      return { results: out, seekMs: { median: times[times.length >> 1], p95: times[Math.floor(times.length * 0.95)] } };
    },
  };
  (window as any).READY = true;
})().catch((e) => { (window as any).ERR = String(e?.stack ?? e); });
