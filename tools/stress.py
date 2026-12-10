from pathlib import Path
import asyncio, json, os, sys
from playwright.async_api import async_playwright
import os
BASE=os.environ.get("QA_BASE_URL","http://localhost:8765")  # static server: repo at /isl, CWASA ref pages at /
OUTDIR=os.environ.get("QA_OUT",".")
CHROME=os.environ.get("CHROME") or None
LEX=str(Path(__file__).resolve().parents[1] / "data" / "lexicon")
gl=sorted(f[:-6] for f in os.listdir(LEX) if f.endswith(".sigml"))
if os.environ.get("LIMIT"): gl=gl[::max(1,len(gl)//int(os.environ["LIMIT"]))]
async def main():
  async with async_playwright() as p:
    b=await p.chromium.launch(executable_path=CHROME,args=["--use-gl=swiftshader"])
    pg=await b.new_page(); errs=[]; pg.on("pageerror",lambda e:errs.append(str(e)[:200]))
    await pg.goto(f"{BASE}/isl/apps/lab/index.html?model={os.environ.get('MODEL','ybot')}"); await pg.wait_for_function("window.READY")
    if os.environ.get("NOCOLLIDE"): await pg.evaluate("AV.handCollision=false")
    allr=[]; secs=[]
    for i in range(0,len(gl),100):
      r=await pg.evaluate("([g,n])=>LAB.stress(g, n)",[gl[i:i+100], int(os.environ.get("STEPS","10"))]); allr+=r["results"]; secs.append(r["seekMs"])
    bad=[x for x in allr if x.get("error") or x.get("nan") or x.get("missing")]
    miss=sorted(x["maxMiss"] for x in allr if "maxMiss" in x)
    print("signs",len(allr),"errors/nan/missing",len(bad)); print(bad[:10])
    print("IK miss (mm): median %.2f p99 %.1f max %.1f"%(miss[len(miss)//2]*1000, miss[int(len(miss)*.99)]*1000, miss[-1]*1000))
    print("worst:",[ (x["g"],round(x["maxMiss"]*1000)) for x in sorted(allr,key=lambda x:-x.get("maxMiss",0))[:8]])
    col=[x for x in allr if "pen0" in x]
    for key,label in (("pen0","overlap without collision"),("pen1","overlap beyond tolerance, with collision")):
      v=sorted(x[key] for x in col); n=sum(1 for x in v if x>0.004)
      print("%s: signs >4mm %d/%d, max %.0f mm"%(label,n,len(v),v[-1]*1000))
    print("worst crossings:",[(x["g"],round(x["pen0"]*1000),round(x["pen1"]*1000),round(x["worstT"],2)) for x in sorted(col,key=lambda x:-x["pen0"])[:12]])
    print("solve+render per seek (ms, software GL):",secs[0])
    print("page errors:",errs[:3])
    json.dump(allr,open(os.environ.get("STRESS_OUT","stress.json"),"w"))
    await b.close()
asyncio.run(main())
