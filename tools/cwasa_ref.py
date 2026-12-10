"""Reference renders from the original CWASA avatar, paused at a fraction of each sign (QA only)."""
import asyncio, re, sys
from playwright.async_api import async_playwright
import os
BASE=os.environ.get("QA_BASE_URL","http://localhost:8765")  # static server: repo at /isl, CWASA ref pages at /
OUTDIR=os.environ.get("QA_OUT",".")
CHROME=os.environ.get("CHROME") or None
OUT=sys.argv[1]; GL=sys.argv[2].split(","); FR=float(sys.argv[3]) if len(sys.argv)>3 else 0.5
async def main():
  async with async_playwright() as p:
    b=await p.chromium.launch(executable_path=CHROME,args=["--use-gl=swiftshader","--enable-webgl","--ignore-gpu-blocklist"])
    for g in GL:
      pg=await b.new_page(viewport={"width":560,"height":700}); frames={"n":None}
      def onc(m):
        mm=re.search(r"Complete (\d+) frames",m.text)
        if mm: frames["n"]=int(mm.group(1))
      pg.on("console",onc)
      await pg.goto(BASE+"/cwasa_ref.html")
      await pg.wait_for_function("LOG.some(e=>e.ev=='avatarloaded')"); await pg.wait_for_timeout(800)
      await pg.evaluate("CWASA.getLogger('Avatar','debug')")
      await pg.evaluate("""()=>{window.__s=false;CWASA.addHook('avatarframe',()=>{ if(!window.__s){window.__s=true; document.querySelector('.bttnSuspend').click();} });}""")
      await pg.evaluate(f"CWASA.playSiGMLURL('{BASE}/gestural/{g}.sigml')")
      await pg.wait_for_function("window.__s",timeout=20000); await pg.wait_for_timeout(300)
      n=frames["n"] or 20; k=max(0,int(n*FR)-1)
      for _ in range(k): await pg.click(".bttnNextF")
      await pg.wait_for_timeout(250)
      el=await pg.query_selector(".CWASAAvatar")
      await el.screenshot(path=f"{OUT}/{g}_cwasa.png"); print(g,"frames",n,"shown",k+1)
      await pg.close()
    await b.close()
asyncio.run(main())
