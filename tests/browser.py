"""Browser smoke test, no physical LAN interface opened. Requires Playwright + Chromium."""
import os
from pathlib import Path
import subprocess
import sys
import time
import tempfile
from PIL import Image
from playwright.sync_api import sync_playwright, expect

root=Path(__file__).resolve().parents[1]
script="""
import main
from ipaddress import ip_network
main.PRIVATE.append(ip_network('127.0.0.0/8'))
main.networks=lambda:{'127.0.0.2':'Demo'}
main.uvicorn.run(main.make_app(),host='127.0.0.1',port=8765,proxy_headers=False,access_log=False)
"""
proc=subprocess.Popen([os.environ.get("SERVER_PYTHON",sys.executable),"-c",script],cwd=root)
try:
    with tempfile.TemporaryDirectory() as t, sync_playwright() as pw:
        browser=pw.chromium.launch(channel=os.environ.get('BROWSER_CHANNEL'),args=['--no-proxy-server'])
        desk=browser.new_page(viewport={'width':1366,'height':768})
        errors=[]
        desk.on("pageerror",lambda e:errors.append(str(e)))
        launch="http://127.0.0.1:8765/"
        for _ in range(50):
            if proc.poll() is not None: raise RuntimeError("test port in use")
            try:
                desk.goto(launch)
                break
            except Exception:
                time.sleep(.1)
        expect(desk.locator("#setup")).to_be_visible()
        for w,h in [(1366,768),(390,844),(768,1024),(1920,1080)]:
            desk.set_viewport_size({"width":w,"height":h})
            assert desk.evaluate("document.documentElement.scrollWidth<=innerWidth")
            if os.getenv('SHOTS'):
                desk.screenshot(path=os.path.join(os.environ["SHOTS"],f"view-{w}.png"))
        desk.set_viewport_size({"width":1366,"height":768})
        desk.click("#demo")
        expect(desk.locator("#start")).to_be_enabled()
        desk.click("#start")
        expect(desk.locator("#prelude")).to_be_visible()
        desk.click("#back")
        desk.click("#add")
        for i in range(2):
            path=Path(t)/f"test{i}.png"
            Image.new("RGB",(440,500),("white","beige")[i]).save(path)
            desk.locator("[type=file]").nth(i).set_input_files(path)
        desk.click("#launch")
        expect(desk.locator("#devicePair")).to_be_visible(timeout=10000)
        desk.click("#devicePair")
        expect(desk.locator("#matrix svg")).to_be_visible()
        code=desk.inner_text("#digits")
        assert len(code)==10
        guest=browser.new_page(ignore_https_errors=True,viewport={"width":390,"height":844})
        guest.on("pageerror",lambda e:errors.append(str(e)))
        guest.goto("https://127.0.0.2:9473/#"+code)
        guest.click("#join button")
        expect(guest.locator("#caption")).to_contain_text("乐手")
        guest.click("#start")
        desk.click("#pair .dismiss")
        desk.click("#start")
        expect(desk.locator("#sync")).to_contain_text("2 人")
        desk.click("#start")
        expect(guest.locator("#prelude")).to_be_visible()
        desk.click("#start")
        expect(guest.locator("#prelude")).to_be_hidden()
        desk.click("#end")
        expect(desk.locator("#setup")).to_be_visible()
        desk.goto((root/"docs/index.html").as_uri())
        desk.locator("[type=file]").set_input_files(path)
        desk.click("#launch")
        expect(desk.locator("#start")).to_be_enabled()
        assert not errors, errors
        browser.close()
        print("Desktop, mobile, static, host/guest, QR, playback, pause and finish passed.")
finally:
    proc.terminate()
    proc.wait(timeout=10)
