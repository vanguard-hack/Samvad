"""Convert a Rocketbox character (default Medical_Male_03 -> apps/demo/public/models/doctor.glb).
Other characters: ROCKETBOX_QUERY="base=/rbxy&fbx=Medical_Male_01_facial.fbx&prefix=m152&name=YoungDoctor&extra=opacity.png"

Prepare a folder with the FBX and its textures as JPEG (see docs/AVATARS.md), serve it at <QA_BASE_URL>/rbx
together with the repo at /isl, then run:  python tools/avatar-builder/build_rocketbox.py [OUT.glb]"""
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
        await pg.goto(f"{BASE}/isl/tools/avatar-builder/rocketbox.html?{os.environ.get('ROCKETBOX_QUERY', '')}")
        await pg.wait_for_function("window.GLB_B64 || window.ERR", timeout=170000)
        if err := await pg.evaluate("window.ERR"): sys.exit(err)
        OUT.write_bytes(base64.b64decode(await pg.evaluate("window.GLB_B64")))
        print(OUT, await pg.evaluate("window.INFO"))
        await b.close()
asyncio.run(main())
