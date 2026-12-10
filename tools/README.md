# Tools

| Tool | Purpose |
|---|---|
| `convert/convert_hsigml.py` | HamNoSys (H-SiGML) → gestural SiGML for `data/lexicon`, using CWASA's own parser and `h2s.xsl` (needs the CWASA files from `shoebham/text_to_isl/static`). |
| `run-ts-test.sh` | Bundle and run a TypeScript test with esbuild + `node:test`. |
| `build-lab.sh` | Build the QA lab page (`apps/lab`). |
| `build-demo-esbuild.sh` | Smoke-test build of the demo without Vite. |
| `build-offline.py` | Single self-contained HTML file of the demo (app, three.js, model, lexicon); opens with a double-click. |
| `lab_shots.py`, `lab_debug.py` | Render signs at given points in time; print target vs actual wrist positions. |
| `cwasa_ref.py`, `handshape_compare.py`, `hs_grid.py`, `montage.py` | Side-by-side comparisons with CWASA. |
| `stress.py` | Run every dictionary sign through the solver (errors, NaN, IK miss, timing). |
| `demo_e2e.py` | End-to-end UI test of the demo (including the avatar toggle). |
| `avatar-builder/build_rocketbox.py` | Rocketbox FBX → `doctor.glb` (see docs/AVATARS.md). |
| `avatar-builder/build_doctor.py` | Fallback: procedural doctor built in code. |

Adding a sign:

1. Write it in HamNoSys, as an `<hns_sign>` in H-SiGML.
2. Convert it with `python tools/convert/convert_hsigml.py --cwasa <text_to_isl>/static --src new --out data/lexicon`.
3. Check it in the lab: `npm run lab`, then open `/apps/lab/`.
