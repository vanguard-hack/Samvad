"""Failure-path checks for the demo: model 404, stalled download, no WebGL. Each must end in a visible error, never an endless 'loading'."""
import asyncio, os, sys
from playwright.async_api import async_playwright

URL = sys.argv[1] if len(sys.argv) > 1 else os.environ.get("QA_BASE_URL", "http://localhost:8765") + "/demo/index.html"
OUTDIR = os.environ.get("QA_OUT", ".")
CHROME = os.environ.get("CHROME") or None
GL = ["--use-gl=swiftshader", "--enable-webgl", "--ignore-gpu-blocklist"]


async def case(p, name, args, route=None, init=None):
    b = await p.chromium.launch(executable_path=CHROME, args=args)
    pg = await b.new_page(viewport={"width": 1280, "height": 820})
    if init:
        await pg.add_init_script(init)
    if route:
        await pg.route("**/models/*.glb", route)
    await pg.goto(URL)
    try:
        await pg.wait_for_selector(".pill-error", timeout=40000)
        msg = await pg.inner_text(".stage-overlay.error")
        await pg.screenshot(path=f"{OUTDIR}/fail_{name}.png")
        print(f"{name}: OK ->", " | ".join(msg.split("\n")))
        if name == "404":  # Retry after the server recovers
            await pg.unroute("**/models/*.glb")
            await pg.click("text=Retry")
            await pg.wait_for_selector(".pill-idle", timeout=30000)
            print("  retry after recovery: ready")
    except Exception as e:
        print(f"{name}: FAIL", await pg.inner_text(".pill"), e)
    await b.close()


async def main():
    async with async_playwright() as p:
        await case(p, "404", GL, route=lambda r: r.fulfill(status=404, body="not found"))
        async def stall(r):
            await asyncio.sleep(60)
        await case(p, "stall", GL, route=stall, init="localStorage.setItem('isl-signer.avatar','robot')")
        await case(p, "nowebgl", GL, init="HTMLCanvasElement.prototype.getContext=function(){return null}")

asyncio.run(main())
