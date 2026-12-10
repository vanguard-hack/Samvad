"""End-to-end check of the demo UI (headless Chrome)."""
import asyncio, sys, time
from playwright.async_api import async_playwright
import os
BASE=os.environ.get("QA_BASE_URL","http://localhost:8765")  # static server: repo at /isl, CWASA ref pages at /
OUTDIR=os.environ.get("QA_OUT",".")
CHROME=os.environ.get("CHROME") or None
URL=sys.argv[1] if len(sys.argv)>1 else BASE+"/demo/index.html"
async def main():
  async with async_playwright() as p:
    b=await p.chromium.launch(executable_path=CHROME,args=["--use-gl=swiftshader","--enable-webgl","--ignore-gpu-blocklist"])
    pg=await b.new_page(viewport={"width":1280,"height":820}); errs=[]
    pg.on("pageerror",lambda e:errs.append("pageerror: "+str(e)[:300]))
    pg.on("console",lambda m: errs.append(m.type+": "+m.text[:200]) if m.type in ("error","warning") else None)
    t0=time.time(); await pg.goto(URL)
    await pg.wait_for_selector(".pill-idle",timeout=60000); print("avatar ready in %.1fs"%(time.time()-t0))
    canv=await pg.evaluate("document.querySelectorAll('canvas').length"); print("canvases (StrictMode):",canv)
    await pg.screenshot(path=OUTDIR+"/demo_idle.png")
    await pg.fill("#text","What is your name?")
    await pg.click("button.btn.primary")
    await pg.wait_for_selector(".pill-playing",timeout=10000)
    fps=await pg.evaluate("""()=>new Promise(r=>{let n=0;const t0=performance.now();function f(){n++; if(performance.now()-t0<1000) requestAnimationFrame(f); else r(n);} requestAnimationFrame(f);})""")
    print("fps while signing (software GL, headless):",fps)
    seen=set()
    for i in range(40):
      cur=await pg.evaluate("document.querySelector('.gloss li.now')?.textContent || ''")
      if cur and cur not in seen:
        seen.add(cur); await pg.screenshot(path=f"{OUTDIR}/demo_{len(seen)}_{cur}.png")
      if await pg.query_selector(".pill-idle"): break
      await pg.wait_for_timeout(150)
    print("highlighted:",seen)
    print("gloss chips:",await pg.evaluate("[...document.querySelectorAll('.gloss li')].map(l=>l.textContent+(l.classList.contains('spelled')?'(spelled)':''))"))
    await pg.fill("#text","I ate rice yesterday"); await pg.click("button.btn.primary")
    await pg.wait_for_timeout(1500); await pg.screenshot(path=OUTDIR+"/demo_spelled.png")
    print("chips2:",await pg.evaluate("[...document.querySelectorAll('.gloss li')].map(l=>l.textContent+(l.classList.contains('spelled')?'(spelled)':''))"))
    # avatar toggle: switch to the doctor, sign a question, check the canvas is replaced (not added)
    await pg.click(".avatars button:text-is('Doctor')")
    await pg.wait_for_selector(".pill-idle",timeout=90000)
    print("doctor: canvases",await pg.evaluate("document.querySelectorAll('canvas').length"))
    await pg.click(".avatars button:text-is('Young doctor')")
    await pg.wait_for_selector(".pill-idle",timeout=90000)
    print("after toggle: canvases",await pg.evaluate("document.querySelectorAll('canvas').length"),
          "selected",await pg.evaluate("document.querySelector('.avatars button.on').textContent"))
    await pg.fill("#text","Do you want water?"); await pg.click("button.btn.primary")
    await pg.wait_for_timeout(2200); await pg.screenshot(path=OUTDIR+"/demo_doctor.png")
    await pg.wait_for_selector(".pill-idle",timeout=60000)
    await pg.reload(); await pg.wait_for_selector(".pill-idle",timeout=90000)
    print("after reload, remembered:",await pg.evaluate("document.querySelector('.avatars button.on').textContent"))
    await pg.set_viewport_size({"width":390,"height":844}); await pg.wait_for_timeout(500); await pg.screenshot(path=OUTDIR+"/demo_mobile.png", full_page=True)
    print("errors:",[e for e in errs if "GPU stall" not in e and "favicon" not in e][:8])
    await b.close()
asyncio.run(main())
