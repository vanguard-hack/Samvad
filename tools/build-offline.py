"""Build a single self-contained HTML file of the demo (app + three.js + model + lexicon).

Open it by double-clicking: no install, no server, works offline (file://).
usage: python tools/build-offline.py [OUT.html]
env:   ESBUILD (default: npx esbuild), THREE_DIR (default: node_modules/three), NODE_PATH for react
"""
from __future__ import annotations

import base64, json, os, shlex, subprocess, sys, tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "apps/demo/ISL-Signer-offline.html"
ESBUILD = shlex.split(os.environ.get("ESBUILD", "npx esbuild"))
THREE = Path(os.environ.get("THREE_DIR", ROOT / "node_modules/three"))

with tempfile.TemporaryDirectory() as tmp:
    js = Path(tmp) / "app.js"
    subprocess.run([*ESBUILD, str(ROOT / "apps/demo/src/main.tsx"), "--bundle", "--format=esm", "--target=es2022",
        "--jsx=automatic", "--minify", "--log-level=warning",
        f"--alias:@isl/sigml-core={ROOT}/packages/sigml-core/src/index.ts",
        f"--alias:@isl/avatar-three={ROOT}/packages/avatar-three/src/index.ts",
        f"--alias:@isl/react={ROOT}/packages/react/src/index.ts",
        f"--alias:three={THREE}/build/three.module.js", f"--alias:three/addons={THREE}/examples/jsm",
        '--define:import.meta.env.VITE_API_BASE=""', '--define:import.meta.env.VITE_MODEL_BASE=""',
        '--define:import.meta.env.VITE_LEXICON_URL=""', '--define:process.env.NODE_ENV="production"',
        f"--outfile={js}"], check=True)
    code = js.read_text(encoding="utf-8")
    css = js.with_suffix(".css").read_text(encoding="utf-8")

lex = {p.stem: p.read_text(encoding="utf-8") for p in sorted((ROOT / "data/lexicon").glob("*.sigml"))}
MODELS = {"robot": "ybot.glb", "doctor": "doctor.glb", "youngDoctor": "doctor-young.glb"}
models = {k: "data:model/gltf-binary;base64," + base64.b64encode((ROOT / "apps/demo/public/models" / f).read_bytes()).decode()
          for k, f in MODELS.items()}
data = json.dumps({"models": models, "lexicon": lex}, separators=(",", ":"))
safe = lambda s: s.replace("</script", "<\\/script").replace("<!--", "<\\!--")

html = f"""<!doctype html>
<html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0">
<link rel="icon" href="data:,"><title>ISL Signer (offline)</title><style>{css}</style></head>
<body><div id="root"></div>
<script>window.__ISL_OFFLINE__ = {safe(data)};</script>
<script type="module">{safe(code)}</script>
</body></html>"""
OUT.parent.mkdir(parents=True, exist_ok=True)
OUT.write_text(html, encoding="utf-8")
print(f"wrote {OUT} ({OUT.stat().st_size / 1e6:.1f} MB, {len(lex)} signs)")
