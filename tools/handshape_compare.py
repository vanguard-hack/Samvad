"""Render the same handshapes on our avatar and on CWASA (QA). usage: handshape_compare.py OUTDIR"""
import asyncio, re, sys
from playwright.async_api import async_playwright
import os
BASE=os.environ.get("QA_BASE_URL","http://localhost:8765")  # static server: repo at /isl, CWASA ref pages at /
OUTDIR=os.environ.get("QA_OUT",".")
CHROME=os.environ.get("CHROME") or None
OUT=sys.argv[1]; OURS_ONLY='--ours' in sys.argv; ONLY=[a for a in sys.argv[2:] if not a.startswith('--')]
SHAPES=[("fist",""),("fist","out"),("fist","across"),("flat",""),("flat","out"),("finger2",""),("finger2","out"),
        ("finger23",""),("finger23spread",""),("finger2345",""),("pinch12",""),("pinchall",""),("cee12",""),("ceeall",""),
        ("finger2345","","round"),("finger2","","hooked")]
def sig(hs,tp,bend=""):
    a=f'handshape="{hs}"'+(f' thumbpos="{tp}"' if tp else "")+(f' mainbend="{bend}"' if bend else "")
    return f'<sigml><hamgestural_sign gloss="hs"><sign_manual><handconfig {a}/><handconfig extfidir="u"/><handconfig palmor="d"/></sign_manual></hamgestural_sign></sigml>'
async def main():
  async with async_playwright() as p:
    b=await p.chromium.launch(executable_path=CHROME,args=["--use-gl=swiftshader","--enable-webgl","--ignore-gpu-blocklist"])
    pg=await b.new_page(viewport={"width":520,"height":600})
    await pg.goto(BASE+"/isl/apps/lab/index.html?cam=close"); await pg.wait_for_function("window.READY")
    for s in SHAPES:
      name="_".join(x for x in s if x)
      if ONLY and name not in ONLY: continue
      info=await pg.evaluate("(x)=>LAB.loadText(x)",sig(*s))
      await pg.evaluate("(t)=>LAB.seek(t)", 0.42+info["plans"][0]*0.5)
      d=await pg.evaluate("AV.debug()")
      await pg.screenshot(path=f"{OUT}/hs_{name}_ours.png")
    await pg.close()
    if OURS_ONLY: await b.close(); return
    for s in SHAPES:
      name="_".join(x for x in s if x)
      pg=await b.new_page(viewport={"width":560,"height":700}); fr={"n":None}
      def onc(m, fr=fr):
        mm=re.search(r"Complete (\d+) frames",m.text)
        if mm: fr["n"]=int(mm.group(1))
      pg.on("console",onc)
      await pg.goto(BASE+"/cwasa_ref.html"); await pg.wait_for_function("LOG.some(e=>e.ev=='avatarloaded')"); await pg.wait_for_timeout(500)
      await pg.evaluate("CWASA.getLogger('Avatar','debug')")
      await pg.evaluate("""()=>{window.__s=false;CWASA.addHook('avatarframe',()=>{ if(!window.__s){window.__s=true; document.querySelector('.bttnSuspend').click();} });}""")
      await pg.evaluate("(x)=>CWASA.playSiGMLText(x)",sig(*s))
      await pg.wait_for_function("window.__s",timeout=20000); await pg.wait_for_timeout(250)
      n=fr["n"] or 12
      for _ in range(max(0,int(n*0.85)-1)): await pg.click(".bttnNextF")
      await pg.wait_for_timeout(200)
      el=await pg.query_selector(".CWASAAvatar"); await el.screenshot(path=f"{OUT}/hs_{name}_cwasa.png")
      await pg.close()
    await b.close()
asyncio.run(main())
