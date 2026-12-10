"""Convert H-SiGML (HamNoSys <hns_sign>) files to gestural SiGML (<hamgestural_sign>).

The avatar engine reads gestural SiGML. The HamNoSys -> gestural step is CWASA's own parser +
h2s.xsl stylesheet; this tool runs CWASA in headless Chrome and performs the XSLT step with lxml
(Chrome no longer has XSLTProcessor), so the output matches what CWASA itself would animate.

Requirements: python3 -m pip install playwright lxml && python3 -m playwright install chromium
CWASA: the `static/` folder of shoebham/text_to_isl (js/allcsa.js, css/, jas/) or UEA's distribution.

usage: python convert_hsigml.py --cwasa PATH/TO/text_to_isl/static --src IN_DIR --out OUT_DIR
"""
from __future__ import annotations

import argparse, asyncio, functools, http.server, json, os, shutil, tempfile, threading
from pathlib import Path

import lxml.etree as ET
from playwright.async_api import async_playwright

PAGE = """<!DOCTYPE html><html><head><meta charset="utf-8">
<script>var playerAvailableToPlay=true, tuavatarLoaded=false;</script>
<script src="xslt-shim.js"></script><script src="js/allcsa.js"></script></head>
<body onload="CWASA.init({avs:['marc'],avSettings:{avList:'avs',initAv:'marc'}})">
<div class="CWASAAvatar av0" style="width:64px;height:64px"></div><input class="statusExtra av0"></body></html>"""


def serve(root: Path, captures: dict[str, str]) -> http.server.ThreadingHTTPServer:
    xsl = ET.XSLT(ET.parse(str(root / "jas/loc2021/cwa/h2s.xsl")))

    class Handler(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a): pass

        def do_POST(self):
            body = self.rfile.read(int(self.headers["Content-Length"]))
            try:
                src = ET.fromstring(body)
                out = str(xsl(src)).encode()
                captures[src.get("gloss") or ""] = out.decode()
                code = 200
            except Exception as exc:  # report to the page as an XSLT failure
                out, code = str(exc).encode(), 500
            self.send_response(code); self.send_header("Content-Type", "application/xml"); self.end_headers(); self.wfile.write(out)

    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Handler, directory=str(root)))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


async def run(cwasa: Path, src: Path, out: Path, chrome: str | None) -> dict:
    work = Path(tempfile.mkdtemp())
    shutil.copytree(cwasa, work, dirs_exist_ok=True)
    shutil.copy(Path(__file__).with_name("xslt-shim.js"), work / "xslt-shim.js")
    (work / "convert.html").write_text(PAGE)
    (work / "in").mkdir(exist_ok=True)
    files = sorted(p for p in src.glob("*.sigml"))
    for p in files:
        shutil.copy(p, work / "in" / p.name)
    captures: dict[str, str] = {}
    srv = serve(work, captures)
    url = f"http://127.0.0.1:{srv.server_address[1]}"
    out.mkdir(parents=True, exist_ok=True)
    report = {"converted": [], "failed": {}}
    async with async_playwright() as pw:
        browser = await pw.chromium.launch(**({"executable_path": chrome} if chrome else {}), args=["--use-gl=swiftshader"])
        page = await browser.new_page()
        await page.goto(f"{url}/convert.html")
        await page.wait_for_function("window.CWASA && document.querySelector('.statusExtra')", timeout=60000)
        await page.wait_for_timeout(1500)
        for p in files:
            try:
                root = ET.parse(str(p)).getroot()
                glosses = [s.get("gloss") or "" for s in root.iter("hns_sign")]
                if not glosses:  # already gestural
                    shutil.copy(p, out / p.name); report["converted"].append(p.name); continue
                for g in glosses: captures.pop(g, None)
                await page.evaluate("(u)=>CWASA.playSiGMLURL(u)", f"{url}/in/{p.name}")
                for _ in range(40):
                    if all(g in captures for g in glosses): break
                    await page.wait_for_timeout(100)
                parts = [captures.get(g) for g in glosses]
                if not all(parts):
                    raise ValueError("CWASA could not parse this HamNoSys (fix the notation and retry)")
                (out / p.name).write_text("<sigml>\n" + "\n".join(x.strip() for x in parts) + "\n</sigml>\n")
                report["converted"].append(p.name)
            except Exception as exc:
                report["failed"][p.name] = str(exc)[:200]
        await browser.close()
    srv.shutdown()
    names = sorted(f[:-6] for f in os.listdir(out) if f.endswith(".sigml"))
    (out / "index.json").write_text(json.dumps(names))
    return report


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--cwasa", type=Path, required=True)
    ap.add_argument("--src", type=Path, required=True)
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--chrome", help="path to a Chrome/Chromium binary (optional)")
    a = ap.parse_args()
    r = asyncio.run(run(a.cwasa, a.src, a.out, a.chrome))
    print(f"converted {len(r['converted'])}, failed {len(r['failed'])}")
    for k, v in list(r["failed"].items())[:20]:
        print(f"  {k}: {v}")


if __name__ == "__main__":
    main()
