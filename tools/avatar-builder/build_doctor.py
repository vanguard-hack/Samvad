"""Build models/doctor.glb from the bundled base rig (runs the Three.js builder in headless Chrome).
usage: python tools/avatar-builder/build_doctor.py   (needs a static server on QA_BASE_URL serving the repo at /isl)"""
import asyncio, base64, os, sys
from pathlib import Path
from playwright.async_api import async_playwright
ROOT = Path(__file__).resolve().parents[2]
BASE = os.environ.get("QA_BASE_URL", "http://localhost:8765")
OUT = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "apps/demo/public/models/doctor.glb"
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(**({"executable_path": os.environ["CHROME"]} if os.environ.get("CHROME") else {}))
        pg = await b.new_page()
        await pg.goto(f"{BASE}/isl/tools/avatar-builder/index.html")
        await pg.wait_for_function("window.GLB_B64 || window.ERR", timeout=120000)
        if err := await pg.evaluate("window.ERR"): sys.exit(err)
        OUT.write_bytes(base64.b64decode(await pg.evaluate("window.GLB_B64")))
        print(OUT, await pg.evaluate("window.STATS"))
        await b.close()
asyncio.run(main())
