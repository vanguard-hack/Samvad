import asyncio, json, sys
from playwright.async_api import async_playwright
import os
BASE=os.environ.get("QA_BASE_URL","http://localhost:8765")  # static server: repo at /isl, CWASA ref pages at /
OUTDIR=os.environ.get("QA_OUT",".")
CHROME=os.environ.get("CHROME") or None
GL=sys.argv[1].split(","); FR=[float(x) for x in (sys.argv[2] if len(sys.argv)>2 else "0.5").split(",")]
async def main():
  async with async_playwright() as p:
    b=await p.chromium.launch(executable_path=CHROME,args=["--use-gl=swiftshader"])
    pg=await b.new_page(); await pg.goto(f"{BASE}/isl/apps/lab/index.html?model={os.environ.get('MODEL','ybot')}"); await pg.wait_for_function("window.READY||window.ERR")
    for g in GL:
      info=await pg.evaluate("(g)=>LAB.load([g])",g)
      for f in FR:
        await pg.evaluate("(t)=>LAB.seek(t)", info["duration"]*f)
        d=await pg.evaluate("AV.debug()")
        r=lambda v:[round(x,3) for x in v]
        print(g,f,"R tgt",r(d["right"]["target"]),"act",r(d["right"]["actual"]),"elb",r(d["right"]["elbow"]),"| L tgt",r(d["left"]["target"]),"act",r(d["left"]["actual"]))
    print("chin",d["chin"],"chest",d["chest"],"rest",d["rest"])
    await b.close()
asyncio.run(main())
