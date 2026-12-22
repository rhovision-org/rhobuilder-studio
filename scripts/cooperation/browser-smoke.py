"""Exercise the built artifact with a local ChromeDriver and a matching Chromium."""
import functools
import http.server
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import threading
import time
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[2]


def wait(check):
    deadline = time.monotonic() + 15
    while time.monotonic() < deadline:
        value = check()
        if value:
            return value
        time.sleep(0.1)
    raise RuntimeError("Browser did not reach expected state")


def main():
    directory = ROOT / "dist"
    assert (directory / "cooperation.html").is_file(), "Build Visual RhoBuilder first"
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=directory)
    with http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler) as site:
        threading.Thread(target=site.serve_forever, daemon=True).start()
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        base = "http://127.0.0.1:" + str(port)

        def call(method, route, payload=None):
            data = json.dumps(payload).encode() if payload is not None else None
            req = Request(base + route, data=data, method=method, headers={"Content-Type": "application/json"})
            with urlopen(req, timeout=20) as res:
                return json.load(res)["value"]

        def driver_ready():
            try:
                return call("GET", "/status")["ready"]
            except OSError:
                return False

        driver = subprocess.Popen(["chromedriver", "--port=" + str(port)], stdout=subprocess.DEVNULL)
        session = None
        try:
            wait(driver_ready)
            chrome = {"args": ["--headless", "--disable-dev-shm-usage"]}
            binary = os.getenv("CHROMIUM") or shutil.which("chromium-browser") or shutil.which("chromium")
            if binary:
                chrome["binary"] = binary
            session = "/session/" + call("POST", "/session", {"capabilities": {
                "alwaysMatch": {"browserName": "chrome", "goog:chromeOptions": chrome}}})["sessionId"]

            def js(source):
                return call("POST", session + "/execute/sync", {"script": source, "args": []})

            def status():
                return js('return document.getElementById("status")?.textContent')

            def click(button):
                js("document.getElementById(" + json.dumps(button) + ").click()")

            call("POST", session + "/url", {"url": "http://127.0.0.1:" + str(site.server_port) + "/"})
            js('document.querySelector(\'a[href="./cooperation.html"]\').click()')
            wait(lambda: status() == "Alice · record need on Playground")
            click("fault")
            wait(lambda: status() == "Submitted · reply lost")
            call("POST", session + "/refresh", {})
            wait(lambda: status() == "Executed · awaiting model finality")
            assert js('return document.querySelectorAll("#records li").length') == 4
            assert js('return [...document.querySelectorAll("#records li")].filter(li => li.textContent.includes(" · confirmation · ")).length') == 1
            click("advance")
            wait(lambda: status() == "Bob · record fulfillment on Testnet")
            for title in ["Executed · awaiting model finality", "Alice · record acknowledgment on Playground",
                          "Executed · awaiting model finality", "Cooperatively closed in the model"]:
                click("advance")
                wait(lambda: status() == title)
            assert js('return document.querySelectorAll("#records li").length') == 6
            print("PASS browser: lost reply, page reload, one confirmation, finality gate, six records")
        finally:
            try:
                if session:
                    call("DELETE", session)
            finally:
                driver.terminate()
                driver.wait(timeout=10)
                site.shutdown()


if __name__ == "__main__":
    main()
