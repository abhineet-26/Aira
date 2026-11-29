"""Real headless Chrome E2E verification for custom-subdomain SameSite=Lax + CSRF auth."""

import base64
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import shutil
import socket
import ssl
import subprocess
import sys
import threading
import time

import pytest

_BACKEND_ROOT = Path(__file__).resolve().parents[1]
_REPO_ROOT = _BACKEND_ROOT.parent


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


class _SpaHandler(SimpleHTTPRequestHandler):
    def do_GET(self) -> None:  # noqa: N802
        target = Path(self.directory) / self.path.lstrip("/").split("?", 1)[0]
        if self.path not in ("", "/") and not target.exists():
            self.path = "/index.html"
        super().do_GET()

    def log_message(self, format: str, *args: object) -> None:  # noqa: A002
        return


class _EvilOriginHandler(SimpleHTTPRequestHandler):
    def do_GET(self) -> None:  # noqa: N802
        body = b"<!doctype html><html><body>Untrusted Origin</body></html>"
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, format: str, *args: object) -> None:  # noqa: A002
        return


def _generate_tls_cert(cert_dir: Path, openssl_bin: str) -> tuple[Path, Path, str]:
    cert_path = cert_dir / "cert.pem"
    key_path = cert_dir / "key.pem"
    ext_path = cert_dir / "ext.cnf"
    ext_path.write_text(
        "[req]\n"
        "distinguished_name=dn\n"
        "x509_extensions=v3_req\n"
        "prompt=no\n"
        "[dn]\n"
        "CN=app.aira.test\n"
        "[v3_req]\n"
        "subjectAltName=DNS:app.aira.test,DNS:api.aira.test,DNS:aira-free.onrender.com,DNS:evil.attacker.invalid,IP:127.0.0.1\n",
        encoding="utf-8",
    )
    subprocess.run(
        [
            openssl_bin,
            "req",
            "-x509",
            "-newkey",
            "rsa:2048",
            "-nodes",
            "-keyout",
            str(key_path),
            "-out",
            str(cert_path),
            "-days",
            "2",
            "-config",
            str(ext_path),
        ],
        check=True,
        capture_output=True,
    )
    pub_der = subprocess.run(
        [openssl_bin, "x509", "-in", str(cert_path), "-pubkey", "-noout"],
        check=True,
        capture_output=True,
    ).stdout
    spki_der = subprocess.run(
        [openssl_bin, "pkey", "-pubin", "-inform", "PEM", "-outform", "DER"],
        input=pub_der,
        check=True,
        capture_output=True,
    ).stdout
    import hashlib

    spki_b64 = base64.b64encode(hashlib.sha256(spki_der).digest()).decode("ascii")
    return cert_path, key_path, spki_b64


def test_real_browser_custom_subdomain_auth_with_third_party_cookies_blocked(
    tmp_path: Path,
) -> None:
    env_chrome = (os.environ.get("CHROME_BIN") or "").strip()
    chrome_bin = (
        env_chrome if (env_chrome and Path(env_chrome).exists()) else None
    ) or shutil.which("google-chrome") or shutil.which("chromium")
    node_bin = shutil.which("node")
    openssl_bin = shutil.which("openssl")
    vite_bin = _REPO_ROOT / "node_modules" / ".bin" / "vite"
    require_browser = os.environ.get("AIRA_REQUIRE_BROWSER_E2E") == "1"

    missing = [
        name
        for name, ok in (
            ("google-chrome/chromium", bool(chrome_bin)),
            ("node", bool(node_bin)),
            ("openssl", bool(openssl_bin)),
            ("node_modules/.bin/vite", vite_bin.exists()),
        )
        if not ok
    ]
    if missing:
        msg = f"Browser E2E prerequisites unavailable ({', '.join(missing)})."
        if require_browser:
            pytest.fail(msg)
        pytest.skip(msg)

    assert chrome_bin and node_bin and openssl_bin

    api_port = _free_port()
    web_port = _free_port()
    evil_port = _free_port()

    # 1. Build real production frontend pointing to https://api.aira.test:<api_port>
    dist_dir = tmp_path / "dist"
    build_env = dict(os.environ)
    build_env["VITE_API_BASE_URL"] = f"https://api.aira.test:{api_port}"
    build_env["VITE_AIRA_DATA_MODE"] = "live"
    subprocess.run(
        [str(vite_bin), "build", "--outDir", str(dist_dir)],
        cwd=str(_REPO_ROOT),
        env=build_env,
        check=True,
        capture_output=True,
        text=True,
    )

    cert_path, key_path, spki_hash = _generate_tls_cert(tmp_path, openssl_bin)

    # 2. Launch real HTTPS backend server on api.aira.test:<api_port>
    db_file = tmp_path / "browser_e2e.db"
    backend_runner = tmp_path / "run_api.py"
    backend_runner.write_text(
        "import sys\n"
        f"sys.path.insert(0, '{_BACKEND_ROOT.as_posix()}')\n"
        "import uvicorn\n"
        "from app.core.config import Settings\n"
        "from app.main import create_app\n"
        "settings = Settings(\n"
        "    env='test',\n"
        f"    database_url='sqlite:///{db_file.as_posix()}',\n"
        f"    cors_origins=['https://app.aira.test:{web_port}'],\n"
        "    auth_cookie_secure=True,\n"
        "    auth_cookie_samesite='lax',\n"
        "    auth_cookie_domain=None,\n"
        "    auth_csrf_cookie_domain='aira.test',\n"
        "    jwt_secret='browser-e2e-jwt-secret-key-at-least-32-chars',\n"
        "    _env_file=None,\n"
        ")\n"
        "app = create_app(settings=settings)\n"
        "uvicorn.run(\n"
        "    app,\n"
        "    host='127.0.0.1',\n"
        f"    port={api_port},\n"
        f"    ssl_certfile='{cert_path.as_posix()}',\n"
        f"    ssl_keyfile='{key_path.as_posix()}',\n"
        "    log_level='warning',\n"
        ")\n",
        encoding="utf-8",
    )
    api_proc = subprocess.Popen(
        [sys.executable, str(backend_runner)],
        cwd=str(_BACKEND_ROOT),
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )

    # 3. Serve built frontend over HTTPS (app.aira.test) and attacker origin (evil.attacker.invalid)
    ssl_ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ssl_ctx.load_cert_chain(certfile=str(cert_path), keyfile=str(key_path))

    web_srv = ThreadingHTTPServer(("127.0.0.1", web_port), partial(_SpaHandler, directory=str(dist_dir)))
    web_srv.socket = ssl_ctx.wrap_socket(web_srv.socket, server_side=True)
    web_thread = threading.Thread(target=web_srv.serve_forever, daemon=True)
    web_thread.start()

    evil_srv = ThreadingHTTPServer(("127.0.0.1", evil_port), _EvilOriginHandler)
    evil_srv.socket = ssl_ctx.wrap_socket(evil_srv.socket, server_side=True)
    evil_thread = threading.Thread(target=evil_srv.serve_forever, daemon=True)
    evil_thread.start()

    chrome_profile = tmp_path / "chrome_profile"
    default_dir = chrome_profile / "Default"
    default_dir.mkdir(parents=True)
    # Explicitly block third-party cookies in Chrome profile Preferences
    (default_dir / "Preferences").write_text(
        json.dumps({"profile": {"cookie_controls_mode": 1, "block_third_party_cookies": True}}),
        encoding="utf-8",
    )

    chrome_proc: subprocess.Popen[bytes] | None = None
    try:
        # Wait for backend TLS readiness
        ready_deadline = time.monotonic() + 15.0
        unverified_ctx = ssl._create_unverified_context()
        import urllib.request

        for url_probe in (
            f"https://127.0.0.1:{api_port}/api/v1/health",
            f"https://127.0.0.1:{web_port}/",
        ):
            while time.monotonic() < ready_deadline:
                try:
                    with urllib.request.urlopen(
                        url_probe,
                        context=unverified_ctx,
                        timeout=1.0,
                    ) as resp:
                        if resp.status == 200:
                            break
                except Exception:
                    time.sleep(0.15)
            else:
                stderr_out = (api_proc.stderr.read() if api_proc.stderr else b"").decode(errors="ignore")
                pytest.fail(f"HTTPS test server ({url_probe}) failed to become ready: {stderr_out}")

        chrome_proc = subprocess.Popen(
            [
                chrome_bin,
                "--headless=new",
                "--no-sandbox",
                "--disable-gpu",
                "--disable-dev-shm-usage",
                "--remote-debugging-port=0",
                f"--user-data-dir={chrome_profile}",
                "--host-resolver-rules="
                "MAP app.aira.test 127.0.0.1,"
                "MAP api.aira.test 127.0.0.1,"
                "MAP evil.attacker.invalid 127.0.0.1",
                f"--ignore-certificate-errors-spki-list={spki_hash}",
                "--ignore-certificate-errors",
                "--test-third-party-cookie-phaseout",
                "about:blank",
            ],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
        )

        # Wait for DevToolsActivePort written by Chrome
        devtools_port_file = chrome_profile / "DevToolsActivePort"
        port_deadline = time.monotonic() + 15.0
        while time.monotonic() < port_deadline and not devtools_port_file.exists():
            time.sleep(0.1)
        assert devtools_port_file.exists(), "Chrome did not open DevToolsActivePort"
        lines = devtools_port_file.read_text(encoding="utf-8").splitlines()
        cdp_port = int(lines[0].strip())

        with urllib.request.urlopen(f"http://127.0.0.1:{cdp_port}/json/list", timeout=5.0) as res:
            targets = json.loads(res.read().decode("utf-8"))
        page_ws = next(t["webSocketDebuggerUrl"] for t in targets if t.get("type") == "page")

        driver_js = tmp_path / "cdp_driver.mjs"
        driver_js.write_text(
            f"""
const assert = (cond, msg) => {{
  if (!cond) throw new Error(msg);
}};

const ws = new WebSocket({json.dumps(page_ws)});
let nextId = 1;
const pending = new Map();
const seenUrls = [];
ws.onmessage = (ev) => {{
  const msg = JSON.parse(ev.data);
  if (msg.method === 'Network.requestWillBeSent' && msg.params?.request?.url) {{
    seenUrls.push(msg.params.request.url);
  }}
  if (msg.id && pending.has(msg.id)) {{
    const {{ resolve, reject }} = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) reject(new Error(msg.error.message));
    else resolve(msg.result);
  }}
}};

const send = (method, params = {{}}) =>
  new Promise((resolve, reject) => {{
    const id = nextId++;
    pending.set(id, {{ resolve, reject }});
    ws.send(JSON.stringify({{ id, method, params }}));
  }});

const evalJs = async (expression) => {{
  const res = await send('Runtime.evaluate', {{
    expression,
    awaitPromise: true,
    returnByValue: true,
  }});
  if (res.exceptionDetails) {{
    throw new Error(res.exceptionDetails.text || JSON.stringify(res.exceptionDetails));
  }}
  return res.result ? res.result.value : undefined;
}};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (fn, desc, timeoutMs = 10000) => {{
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {{
    const val = await evalJs(fn);
    if (val) return val;
    await sleep(100);
  }}
  const snippet = await evalJs('document.body ? document.body.innerText.slice(0, 1200) : "<no body>"');
  throw new Error('Timed out waiting for: ' + desc + ' | PAGE TEXT: ' + snippet);
}};

await new Promise((r) => (ws.onopen = r));
await send('Page.enable');
await send('Network.enable');
await send('Emulation.setDeviceMetricsOverride', {{
  width: 1280,
  height: 900,
  deviceScaleFactor: 1,
  mobile: false,
}});

const appOrigin = 'https://app.aira.test:{web_port}';
const apiOrigin = 'https://api.aira.test:{api_port}';
const evilOrigin = 'https://evil.attacker.invalid:{evil_port}';

// 1. Open Settings & Register inside real UI on https://app.aira.test
await send('Page.navigate', {{ url: appOrigin + '/' }});
await waitFor(`(() => !!document.querySelector('button[aria-label="Open Profile and Settings"]'))()`, 'App shell render');

await evalJs(`(() => {{
  document.querySelector('button[aria-label="Open Profile and Settings"]').click();
}})()`);

await waitFor(`(() => Array.from(document.querySelectorAll('button')).some((b) => b.innerText.trim() === 'Register'))()`, 'Auth panel Register tab');
await evalJs(`(() => {{
  const tab = Array.from(document.querySelectorAll('button')).find((b) => b.innerText.trim() === 'Register');
  tab.click();
}})()`);

await waitFor(`(() => !!document.querySelector('input[placeholder="Display name"]'))()`, 'Display name input');
await evalJs(`(() => {{
  const setVal = (el, val) => {{
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(el, val);
    el.dispatchEvent(new Event('input', {{ bubbles: true }}));
  }};
  const nameInput = document.querySelector('input[placeholder="Display name"]');
  const emailInput = document.querySelector('input[placeholder="Email address"]');
  const pwdInput = document.querySelector('input[placeholder="Password (min 12 characters)"]');
  setVal(nameInput, 'Chrome Tester');
  setVal(emailInput, 'chrome-e2e@aira.test');
  setVal(pwdInput, 'CorrectHorseBatteryStaple123!');
  const submit = Array.from(document.querySelectorAll('button[type="submit"]')).find((b) => b.innerText.includes('Create Account'));
  submit.click();
}})()`);

await waitFor(`(() => document.body.innerText.includes('chrome-e2e@aira.test'))()`, 'Signed-in user displayed after register');

// 2. Assert CSRF cookie readable by JS, HttpOnly refresh cookie invisible, zero JWT/refresh token in storage
const domCookiesAfterReg = await evalJs('document.cookie');
assert(domCookiesAfterReg.includes('aira_csrf_token='), 'CSRF cookie must be visible to app.aira.test JS');
assert(!domCookiesAfterReg.includes('aira_refresh_token='), 'HttpOnly refresh cookie must NOT be readable by JS');
const lsDump = await evalJs('JSON.stringify(window.localStorage)');
const ssDump = await evalJs('JSON.stringify(window.sessionStorage)');
for (const dump of [lsDump, ssDump]) {{
  assert(!dump.includes('eyJ'), 'No JWT leaked into browser Web Storage');
  assert(!dump.includes('access_token'), 'No access_token stored in browser Web Storage');
  assert(!dump.includes('refresh_token'), 'No refresh_token stored in browser Web Storage');
}}

const {{ cookies: jar1 }} = await send('Network.getAllCookies');
const refreshCookie1 = jar1.find((c) => c.name === 'aira_refresh_token');
const csrfCookie1 = jar1.find((c) => c.name === 'aira_csrf_token');
assert(refreshCookie1 && refreshCookie1.httpOnly === true, 'Refresh cookie must be HttpOnly in Chrome jar');
assert(refreshCookie1.secure === true && refreshCookie1.sameSite === 'Lax', 'Refresh cookie must be Secure + SameSite=Lax');
assert(refreshCookie1.domain === 'api.aira.test' && refreshCookie1.path === '/api/v1/auth', 'Refresh cookie must stay host-only on api.aira.test');
assert(csrfCookie1 && csrfCookie1.httpOnly === false && csrfCookie1.domain === '.aira.test', 'CSRF cookie must span .aira.test cleanly');

// 3. Reload browser tab (third-party cookies DISABLED in Chrome profile) -> verify silent session restore + rotation
await send('Page.reload', {{ ignoreCache: true }});
await waitFor(`(() => !!document.querySelector('button[aria-label="Open Profile and Settings"]'))()`, 'App shell after reload');
await evalJs(`document.querySelector('button[aria-label="Open Profile and Settings"]').click()`);
await waitFor(`(() => document.body && document.body.innerText.includes('chrome-e2e@aira.test'))()`, 'Session restored via /refresh after browser reload');

const {{ cookies: jar2 }} = await send('Network.getAllCookies');
const refreshCookie2 = jar2.find((c) => c.name === 'aira_refresh_token');
const csrfCookie2 = jar2.find((c) => c.name === 'aira_csrf_token');
assert(refreshCookie2 && refreshCookie2.value !== refreshCookie1.value, 'Refresh token must rotate on reload /refresh');
assert(csrfCookie2 && csrfCookie2.value !== csrfCookie1.value, 'CSRF token must rotate on reload /refresh');

// 4. Navigate to untrusted third-party origin evil.attacker.invalid -> cookies invisible & credentialed refresh blocked
await send('Page.navigate', {{ url: evilOrigin + '/' }});
await waitFor(`(() => document.body && document.body.innerText.includes('Untrusted Origin'))()`, 'Untrusted origin loaded');
const evilDomCookies = await evalJs('document.cookie');
assert(!evilDomCookies.includes('aira_csrf_token') && !evilDomCookies.includes('aira_refresh_token'), 'Third-party origin cannot read cookies');

const evilAttempt = await evalJs(`(async () => {{
  try {{
    const res = await fetch('${{apiOrigin}}/api/v1/auth/refresh', {{
      method: 'POST',
      credentials: 'include',
      headers: {{ 'X-CSRF-Token': '${{csrfCookie2.value}}' }},
    }});
    return {{ ok: res.ok, status: res.status }};
  }} catch (err) {{
    return {{ blockedByBrowser: true, msg: String(err) }};
  }}
}})()`);
assert(evilAttempt.blockedByBrowser === true || evilAttempt.status === 403, 'Cross-origin request from untrusted origin must fail');

// Verify jar refresh cookie stayed intact and unrotated after blocked untrusted call
const {{ cookies: jarAfterEvil }} = await send('Network.getAllCookies');
assert(jarAfterEvil.find((c) => c.name === 'aira_refresh_token')?.value === refreshCookie2.value, 'Refresh token unaffected by untrusted origin');

// 5. Return to app.aira.test, open Settings, and click Sign Out -> verify cookie deletion + reload stays signed out
await send('Page.navigate', {{ url: appOrigin + '/' }});
await waitFor(`(() => !!document.querySelector('button[aria-label="Open Profile and Settings"]'))()`, 'App shell after returning');
await evalJs(`document.querySelector('button[aria-label="Open Profile and Settings"]').click()`);
await waitFor(`(() => Array.from(document.querySelectorAll('button')).some((b) => b.innerText.includes('Sign Out')))()`, 'Sign Out button visible');
await evalJs(`(() => {{
  const btn = Array.from(document.querySelectorAll('button')).find((b) => b.innerText.includes('Sign Out'));
  btn.click();
}})()`);
await waitFor(`(() => !document.body.innerText.includes('chrome-e2e@aira.test'))()`, 'Signed out in DOM');

const {{ cookies: jar3 }} = await send('Network.getAllCookies');
assert(!jar3.some((c) => c.name === 'aira_refresh_token'), 'Refresh cookie must be deleted on logout');
assert(!jar3.some((c) => c.name === 'aira_csrf_token'), 'CSRF cookie must be deleted on logout');
assert(!(await evalJs('document.cookie')).includes('aira_csrf_token'), 'JS must see CSRF cookie deleted');

await send('Page.reload', {{ ignoreCache: true }});
await waitFor(`(() => !!document.querySelector('button[aria-label="Open Profile and Settings"]'))()`, 'App mounted after logout reload');
await sleep(400);
assert(!(await evalJs(`document.body.innerText.includes('chrome-e2e@aira.test')`)), 'Session stays signed out after reload');

ws.close();
console.log('CHROME_E2E_AUTH_VERIFIED');
""",
            encoding="utf-8",
        )

        cdp_res = subprocess.run(
            [node_bin, str(driver_js)],
            check=False,
            capture_output=True,
            text=True,
            timeout=60,
        )
        assert cdp_res.returncode == 0, f"Chrome E2E failed:\nSTDOUT:{cdp_res.stdout}\nSTDERR:{cdp_res.stderr}"
        assert "CHROME_E2E_AUTH_VERIFIED" in cdp_res.stdout
    finally:
        for proc in (chrome_proc, api_proc):
            if proc is not None and proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    proc.wait(timeout=5)
        web_srv.shutdown()
        web_srv.server_close()
        evil_srv.shutdown()
        evil_srv.server_close()


def test_real_browser_same_origin_render_auth_with_third_party_cookies_blocked(
    tmp_path: Path,
) -> None:
    """Verify zero-cost single-origin Render *.onrender.com serving, SPA fallback, and auth in Chrome."""
    env_chrome = (os.environ.get("CHROME_BIN") or "").strip()
    chrome_bin = (
        env_chrome if (env_chrome and Path(env_chrome).exists()) else None
    ) or shutil.which("google-chrome") or shutil.which("chromium")
    node_bin = shutil.which("node")
    openssl_bin = shutil.which("openssl")
    vite_bin = _REPO_ROOT / "node_modules" / ".bin" / "vite"
    require_browser = os.environ.get("AIRA_REQUIRE_BROWSER_E2E") == "1"

    missing = [
        name
        for name, ok in (
            ("google-chrome/chromium", bool(chrome_bin)),
            ("node", bool(node_bin)),
            ("openssl", bool(openssl_bin)),
            ("node_modules/.bin/vite", vite_bin.exists()),
        )
        if not ok
    ]
    if missing:
        msg = f"Browser E2E prerequisites unavailable ({', '.join(missing)})."
        if require_browser:
            pytest.fail(msg)
        pytest.skip(msg)

    assert chrome_bin and node_bin and openssl_bin

    port = _free_port()
    evil_port = _free_port()

    # 1. Build production Vite bundle WITHOUT VITE_API_BASE_URL -> must emit relative /api/v1/* calls
    dist_dir = tmp_path / "dist"
    build_env = dict(os.environ)
    build_env.pop("VITE_API_BASE_URL", None)
    build_env["VITE_AIRA_DATA_MODE"] = "live"
    subprocess.run(
        [str(vite_bin), "build", "--outDir", str(dist_dir)],
        cwd=str(_REPO_ROOT),
        env=build_env,
        check=True,
        capture_output=True,
        text=True,
    )
    assert (dist_dir / "index.html").is_file()

    cert_path, key_path, spki_hash = _generate_tls_cert(tmp_path, openssl_bin)

    # 2. Launch single-origin HTTPS FastAPI server serving both built dist/ and /api/v1/*
    #    with host-only cookies (cookie domains unset) and exact Render-assigned origin
    db_file = tmp_path / "same_origin_e2e.db"
    backend_runner = tmp_path / "run_same_origin_api.py"
    backend_runner.write_text(
        "import sys\n"
        f"sys.path.insert(0, '{_BACKEND_ROOT.as_posix()}')\n"
        "import uvicorn\n"
        "from app.core.config import Settings\n"
        "from app.main import create_app\n"
        "settings = Settings(\n"
        "    env='test',\n"
        f"    database_url='sqlite:///{db_file.as_posix()}',\n"
        f"    render_external_url='https://aira-free.onrender.com:{port}',\n"
        f"    cors_origins=['https://aira-free.onrender.com:{port}'],\n"
        "    auth_cookie_secure=True,\n"
        "    auth_cookie_samesite='lax',\n"
        "    auth_cookie_domain=None,\n"
        "    auth_csrf_cookie_domain=None,\n"
        "    trusted_proxy_cidrs=[],\n"
        f"    frontend_dist_dir='{dist_dir.as_posix()}',\n"
        "    jwt_secret='same-origin-browser-e2e-secret-32chars!!',\n"
        "    _env_file=None,\n"
        ")\n"
        "app = create_app(settings=settings)\n"
        "uvicorn.run(\n"
        "    app,\n"
        "    host='127.0.0.1',\n"
        f"    port={port},\n"
        "    workers=1,\n"
        f"    ssl_certfile='{cert_path.as_posix()}',\n"
        f"    ssl_keyfile='{key_path.as_posix()}',\n"
        "    log_level='warning',\n"
        ")\n",
        encoding="utf-8",
    )
    api_proc = subprocess.Popen(
        [sys.executable, str(backend_runner)],
        cwd=str(_BACKEND_ROOT),
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )

    ssl_ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ssl_ctx.load_cert_chain(certfile=str(cert_path), keyfile=str(key_path))
    evil_srv = ThreadingHTTPServer(("127.0.0.1", evil_port), _EvilOriginHandler)
    evil_srv.socket = ssl_ctx.wrap_socket(evil_srv.socket, server_side=True)
    evil_thread = threading.Thread(target=evil_srv.serve_forever, daemon=True)
    evil_thread.start()

    chrome_profile = tmp_path / "chrome_profile_same_origin"
    default_dir = chrome_profile / "Default"
    default_dir.mkdir(parents=True)
    (default_dir / "Preferences").write_text(
        json.dumps({"profile": {"cookie_controls_mode": 1, "block_third_party_cookies": True}}),
        encoding="utf-8",
    )

    chrome_proc: subprocess.Popen[bytes] | None = None
    try:
        ready_deadline = time.monotonic() + 15.0
        unverified_ctx = ssl._create_unverified_context()
        import urllib.request

        while time.monotonic() < ready_deadline:
            try:
                with urllib.request.urlopen(
                    f"https://127.0.0.1:{port}/api/v1/health",
                    context=unverified_ctx,
                    timeout=1.0,
                ) as resp:
                    if resp.status == 200:
                        break
            except Exception:
                time.sleep(0.15)
        else:
            stderr_out = (api_proc.stderr.read() if api_proc.stderr else b"").decode(errors="ignore")
            pytest.fail(f"Same-origin HTTPS server failed to become ready: {stderr_out}")

        chrome_proc = subprocess.Popen(
            [
                chrome_bin,
                "--headless=new",
                "--no-sandbox",
                "--disable-gpu",
                "--disable-dev-shm-usage",
                "--remote-debugging-port=0",
                f"--user-data-dir={chrome_profile}",
                "--host-resolver-rules="
                "MAP aira-free.onrender.com 127.0.0.1,"
                "MAP evil.attacker.invalid 127.0.0.1",
                f"--ignore-certificate-errors-spki-list={spki_hash}",
                "--ignore-certificate-errors",
                "--test-third-party-cookie-phaseout",
                "about:blank",
            ],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
        )

        devtools_port_file = chrome_profile / "DevToolsActivePort"
        port_deadline = time.monotonic() + 15.0
        while time.monotonic() < port_deadline and not devtools_port_file.exists():
            time.sleep(0.1)
        assert devtools_port_file.exists(), "Chrome did not open DevToolsActivePort"
        cdp_port = int(devtools_port_file.read_text(encoding="utf-8").splitlines()[0].strip())

        with urllib.request.urlopen(f"http://127.0.0.1:{cdp_port}/json/list", timeout=5.0) as res:
            targets = json.loads(res.read().decode("utf-8"))
        page_ws = next(t["webSocketDebuggerUrl"] for t in targets if t.get("type") == "page")

        driver_js = tmp_path / "cdp_same_origin_driver.mjs"
        driver_js.write_text(
            f"""
const assert = (cond, msg) => {{
  if (!cond) throw new Error(msg);
}};

const ws = new WebSocket({json.dumps(page_ws)});
let nextId = 1;
const pending = new Map();
const seenUrls = [];
ws.onmessage = (ev) => {{
  const msg = JSON.parse(ev.data);
  if (msg.method === 'Network.requestWillBeSent' && msg.params?.request?.url) {{
    seenUrls.push(msg.params.request.url);
  }}
  if (msg.id && pending.has(msg.id)) {{
    const {{ resolve, reject }} = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) reject(new Error(msg.error.message));
    else resolve(msg.result);
  }}
}};

const send = (method, params = {{}}) =>
  new Promise((resolve, reject) => {{
    const id = nextId++;
    pending.set(id, {{ resolve, reject }});
    ws.send(JSON.stringify({{ id, method, params }}));
  }});

const evalJs = async (expression) => {{
  const res = await send('Runtime.evaluate', {{
    expression,
    awaitPromise: true,
    returnByValue: true,
  }});
  if (res.exceptionDetails) {{
    throw new Error(res.exceptionDetails.text || JSON.stringify(res.exceptionDetails));
  }}
  return res.result ? res.result.value : undefined;
}};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (fn, desc, timeoutMs = 10000) => {{
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {{
    const val = await evalJs(fn);
    if (val) return val;
    await sleep(100);
  }}
  const snippet = await evalJs('document.body ? document.body.innerText.slice(0, 1200) : "<no body>"');
  throw new Error('Timed out waiting for: ' + desc + ' | PAGE TEXT: ' + snippet);
}};

await new Promise((r) => (ws.onopen = r));
await send('Page.enable');
await send('Network.enable');
await send('Emulation.setDeviceMetricsOverride', {{
  width: 1280,
  height: 900,
  deviceScaleFactor: 1,
  mobile: false,
}});

const appOrigin = 'https://aira-free.onrender.com:{port}';
const evilOrigin = 'https://evil.attacker.invalid:{evil_port}';

// 1. Verify SPA fallback on client route and JSON 404 on unknown /api/* route
await send('Page.navigate', {{ url: appOrigin + '/planner' }});
await waitFor(`(() => !!document.querySelector('button[aria-label="Open Profile and Settings"]'))()`, 'SPA fallback shell render');

const unknownApiRes = await evalJs(`(async () => {{
  const res = await fetch('/api/v1/does-not-exist');
  const ct = res.headers.get('content-type') || '';
  const body = await res.json();
  return {{ status: res.status, ct, code: body.code }};
}})()`);
assert(unknownApiRes.status === 404, 'Unknown /api/* route must return 404');
assert(unknownApiRes.ct.includes('application/json') && unknownApiRes.code === 'http_404', 'Unknown /api/* must return JSON error, not SPA HTML');

// 2. Register via relative same-origin API call
await evalJs(`document.querySelector('button[aria-label="Open Profile and Settings"]').click()`);
await waitFor(`(() => Array.from(document.querySelectorAll('button')).some((b) => b.innerText.trim() === 'Register'))()`, 'Register tab');
await evalJs(`Array.from(document.querySelectorAll('button')).find((b) => b.innerText.trim() === 'Register').click()`);
await waitFor(`(() => !!document.querySelector('input[placeholder="Display name"]'))()`, 'Display name input');
await evalJs(`(() => {{
  const setVal = (el, val) => {{
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(el, val);
    el.dispatchEvent(new Event('input', {{ bubbles: true }}));
  }};
  setVal(document.querySelector('input[placeholder="Display name"]'), 'Render Free User');
  setVal(document.querySelector('input[placeholder="Email address"]'), 'same-origin@aira.test');
  setVal(document.querySelector('input[placeholder="Password (min 12 characters)"]'), 'CorrectHorseBatteryStaple123!');
  Array.from(document.querySelectorAll('button[type="submit"]')).find((b) => b.innerText.includes('Create Account')).click();
}})()`);
await waitFor(`(() => document.body.innerText.includes('same-origin@aira.test'))()`, 'Signed-in user displayed');

// 3. Verify BOTH cookies are strictly host-only on aira-free.onrender.com (never Domain=onrender.com)
const domCookies1 = await evalJs('document.cookie');
assert(domCookies1.includes('aira_csrf_token='), 'Host-only CSRF cookie must be readable by same-origin JS');
assert(!domCookies1.includes('aira_refresh_token='), 'HttpOnly refresh cookie must remain invisible to JS');
const lsDump = await evalJs('JSON.stringify(window.localStorage)');
const ssDump = await evalJs('JSON.stringify(window.sessionStorage)');
for (const dump of [lsDump, ssDump]) {{
  assert(!dump.includes('eyJ') && !dump.includes('access_token') && !dump.includes('refresh_token'), 'No tokens in Web Storage');
}}

const {{ cookies: jar1 }} = await send('Network.getAllCookies');
const ref1 = jar1.find((c) => c.name === 'aira_refresh_token');
const csrf1 = jar1.find((c) => c.name === 'aira_csrf_token');
assert(ref1 && ref1.httpOnly === true && ref1.secure === true && ref1.sameSite === 'Lax', 'Refresh cookie security attrs');
assert(ref1.domain === 'aira-free.onrender.com' && ref1.path === '/api/v1/auth', 'Refresh cookie strictly host-only');
assert(csrf1 && csrf1.httpOnly === false && csrf1.domain === 'aira-free.onrender.com' && csrf1.path === '/', 'CSRF cookie strictly host-only on same origin');

// 4. Reload browser on SPA route with third-party cookies disabled -> silent refresh + rotation
await send('Page.reload', {{ ignoreCache: true }});
await waitFor(`(() => !!document.querySelector('button[aria-label="Open Profile and Settings"]'))()`, 'App shell after reload');
await evalJs(`document.querySelector('button[aria-label="Open Profile and Settings"]').click()`);
await waitFor(`(() => document.body.innerText.includes('same-origin@aira.test'))()`, 'Session restored after reload');

const {{ cookies: jar2 }} = await send('Network.getAllCookies');
const ref2 = jar2.find((c) => c.name === 'aira_refresh_token');
const csrf2 = jar2.find((c) => c.name === 'aira_csrf_token');
assert(ref2 && ref2.value !== ref1.value, 'Refresh token rotated on same-origin reload');
assert(csrf2 && csrf2.value !== csrf1.value, 'CSRF token rotated on same-origin reload');

// 5. Untrusted third-party origin cannot read cookies or mutate session
await send('Page.navigate', {{ url: evilOrigin + '/' }});
await waitFor(`(() => document.body && document.body.innerText.includes('Untrusted Origin'))()`, 'Untrusted origin loaded');
const evilAttempt = await evalJs(`(async () => {{
  try {{
    const res = await fetch('${{appOrigin}}/api/v1/auth/refresh', {{
      method: 'POST',
      credentials: 'include',
      headers: {{ 'X-CSRF-Token': '${{csrf2.value}}' }},
    }});
    return {{ status: res.status }};
  }} catch (err) {{
    return {{ blockedByBrowser: true }};
  }}
}})()`);
assert(evilAttempt.blockedByBrowser === true || evilAttempt.status === 403, 'Untrusted origin rejected');

// 6. Sign Out revokes session, clears host-only cookies, and stays signed out across reload
await send('Page.navigate', {{ url: appOrigin + '/' }});
await waitFor(`(() => !!document.querySelector('button[aria-label="Open Profile and Settings"]'))()`, 'Returned to same-origin app');
await evalJs(`document.querySelector('button[aria-label="Open Profile and Settings"]').click()`);
await waitFor(`(() => Array.from(document.querySelectorAll('button')).some((b) => b.innerText.includes('Sign Out')))()`, 'Sign Out visible');
await evalJs(`Array.from(document.querySelectorAll('button')).find((b) => b.innerText.includes('Sign Out')).click()`);
await waitFor(`(() => !document.body.innerText.includes('same-origin@aira.test'))()`, 'Signed out in DOM');

const {{ cookies: jar3 }} = await send('Network.getAllCookies');
assert(!jar3.some((c) => c.name === 'aira_refresh_token' || c.name === 'aira_csrf_token'), 'Both cookies deleted on logout');
await send('Page.reload', {{ ignoreCache: true }});
await waitFor(`(() => !!document.querySelector('button[aria-label="Open Profile and Settings"]'))()`, 'Shell after logout reload');
await sleep(300);
assert(!(await evalJs(`document.body.innerText.includes('same-origin@aira.test')`)), 'Stays signed out after reload');
assert(!seenUrls.some((u) => u.includes('localhost:8000')), 'Production build must never send requests to localhost:8000');
assert(seenUrls.some((u) => u.startsWith(appOrigin + '/api/v1/auth/register')), 'Auth calls must hit exact same-origin URL');
assert(seenUrls.some((u) => u.startsWith(appOrigin + '/api/v1/auth/refresh')), 'Refresh calls must hit exact same-origin URL');

ws.close();
console.log('CHROME_E2E_SAME_ORIGIN_RENDER_VERIFIED');
""",
            encoding="utf-8",
        )

        cdp_res = subprocess.run(
            [node_bin, str(driver_js)],
            check=False,
            capture_output=True,
            text=True,
            timeout=60,
        )
        assert cdp_res.returncode == 0, f"Same-origin Chrome E2E failed:\nSTDOUT:{cdp_res.stdout}\nSTDERR:{cdp_res.stderr}"
        assert "CHROME_E2E_SAME_ORIGIN_RENDER_VERIFIED" in cdp_res.stdout
    finally:
        for proc in (chrome_proc, api_proc):
            if proc is not None and proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    proc.wait(timeout=5)
        evil_srv.shutdown()
        evil_srv.server_close()
