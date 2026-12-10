"""Render signs from the lab page at fixed times (deterministic) for visual QA.
usage: lab_shots.py OUTDIR gloss[,gloss...] [fractions] [cam]"""
import asyncio, json, sys
from playwright.async_api import async_playwright
import os
BASE=os.environ.get("QA_BASE_URL","http://localhost:8765")  # static server: repo at /isl, CWASA ref pages at /
OUTDIR=os.environ.get("QA_OUT",".")
CHROME=os.environ.get("CHROME") or None
OUT=sys.argv[1]; GL=sys.argv[2].split(","); FR=[float(x) for x in (sys.argv[3] if len(sys.argv)>3 else "0.5").split(",")]
CAM=sys.argv[4] if len(sys.argv)>4 else "front"
URL=f"{BASE}/isl/apps/lab/index.html?cam={CAM}&model={os.environ.get('MODEL','ybot')}"
async def main():
  async with async_playwright() as p:
    b=await p.chromium.launch(executable_path=CHROME,args=["--use-gl=swiftshader","--enable-webgl","--ignore-gpu-blocklist"])
    pg=await b.new_page(viewport={"width":520,"height":600}); errs=[]
    pg.on("pageerror",lambda e:errs.append(str(e)[:300])); pg.on("console",lambda m: errs.append(m.text[:300]) if m.type=="error" else None)
    await pg.goto(URL); await pg.wait_for_function("window.READY||window.ERR",timeout=60000)
    if await pg.evaluate("window.ERR"): print("ERR", await pg.evaluate("window.ERR")); return
    for g in GL:
      info=await pg.evaluate("(g)=>LAB.load([g])",g)
      if info["missing"]: print(g,"missing"); continue
      d=info["duration"]
      for f in FR:
        await pg.evaluate("(t)=>LAB.seek(t)", 0.42 + info["plans"][0]*f)
        await pg.screenshot(path=f"{OUT}/{g}_{int(f*100):03d}_{CAM}.png")
      print(g, "dur %.2f"%d)
    if errs: print("errors:",errs[:5])
    await b.close()
asyncio.run(main())
