import json
import os
import shutil
import socket
import sqlite3
import subprocess
import sys
import time
import unittest
from contextlib import contextmanager
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from deploy.smoke_test import check_site

ROOT = Path(__file__).resolve().parents[1]
NGINX = os.getenv("RAVI_NGINX") or shutil.which("nginx")


def free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


@contextmanager
def server(command, port, log_path, env=None):
    origin = f"http://127.0.0.1:{port}"
    with log_path.open("w") as log, subprocess.Popen(
        command, cwd=ROOT, env=env, stdout=log, stderr=subprocess.STDOUT
    ) as process:
        try:
            for _ in range(100):
                if process.poll() is not None:
                    raise RuntimeError(log_path.read_text())
                try:
                    with urlopen(origin, timeout=1):
                        break
                except HTTPError:
                    break
                except URLError:
                    time.sleep(0.05)
            else:
                raise RuntimeError(f"Server did not start\n{log_path.read_text()}")
            yield origin
        finally:
            process.terminate()
            try:
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()


class DeploymentTests(unittest.TestCase):
    def assert_status(self, url, expected, payload=None, headers=None):
        data = None if payload is None else json.dumps(payload).encode()
        request = Request(url, data=data, headers={"Content-Type": "application/json", **(headers or {})})
        with self.assertRaises(HTTPError) as raised:
            urlopen(request, timeout=5)
        with raised.exception as error:
            self.assertEqual(error.code, expected)

    def save_score(self, leaderboard_url):
        score = {"nickname": "LOCAL", "room_times_ms": [1500] * 8, "total_ms": 12000}
        request = Request(leaderboard_url, json.dumps(score).encode(), {"Content-Type": "application/json"})
        with urlopen(request, timeout=5) as response:
            saved = json.load(response)
        self.assertEqual(saved["rank"], 1)
        return saved["certificate_token"]

    def test_local_server_serves_public_routes_and_uses_disposable_scores(self):
        with TemporaryDirectory() as work:
            scratch = Path(work)
            port = free_port()
            env = dict(os.environ, LEADERBOARD_DB=str(scratch / "never-use.db"),
                       RAVI_SMTP_PORT="invalid", RAVI_SMTP_HOST="smtp.example.test")
            command = [sys.executable, "devserver.py", "--port", str(port)]
            with server(command, port, scratch / "local.log", env) as origin:
                check_site(origin)
                path = origin + "/inforavi/api/leaderboard"
                self.assert_status(path + "/certificate", 503, {
                    "certificate_token": self.save_score(path), "email": "local@example.test",
                })
                with urlopen(path, timeout=5) as response:
                    self.assertEqual(json.load(response)["top"], [{"nickname": "LOCAL", "total_ms": 12000}])
            self.assertFalse((scratch / "never-use.db").exists())

    @unittest.skipUnless(NGINX, "Install nginx or set RAVI_NGINX to its executable")
    def test_nginx_proxies_both_routes_and_blocks_private_files_and_symlinks(self):
        with TemporaryDirectory() as work:
            scratch = Path(work)
            public_root = scratch / "checkout"
            public_root.mkdir()
            for directory in ("assets", "css", "js"):
                shutil.copytree(ROOT / directory, public_root / directory)
            shutil.copyfile(ROOT / "index.html", public_root / "index.html")
            for path in (".git/HEAD", ".env", "assets/.env", "backend/main.py", "data/leaderboard.db",
                         "deploy/nginx-leaderboard.conf", "README.md", "assets/images/local-secret.png"):
                private = public_root / path
                private.parent.mkdir(parents=True, exist_ok=True)
                private.write_text("private fixture")

            upstream, port = free_port(), free_port()
            while port == upstream:
                port = free_port()
            fragment = (ROOT / "deploy/nginx-leaderboard.conf").read_text()
            fragment = fragment.replace("/opt/inforavi", str(public_root)).replace(":8011/", f":{upstream}/")
            (scratch / "site.conf").write_text(fragment)
            (scratch / "nginx.conf").write_text(f"""
daemon off;
pid nginx.pid;
error_log stderr;
events {{}}
http {{
    access_log off;
    error_page 404 =200 /index.html;
    client_body_temp_path client_body_temp;
    proxy_temp_path proxy_temp;
    fastcgi_temp_path fastcgi_temp;
    uwsgi_temp_path uwsgi_temp;
    scgi_temp_path scgi_temp;
    server {{
        listen 127.0.0.1:{port};
        include site.conf;
    }}
}}
""")
            nginx = [NGINX, "-p", str(scratch) + "/", "-c", "nginx.conf"]
            subprocess.run([*nginx, "-t"], check=True, capture_output=True)
            env = {name: value for name, value in os.environ.items() if not name.startswith("RAVI_SMTP_")}
            db = scratch / "upstream.db"
            env["LEADERBOARD_DB"] = str(db)
            api = [
                sys.executable, "-m", "uvicorn", "backend.main:app",
                "--host", "127.0.0.1", "--port", str(upstream),
                "--proxy-headers", "--forwarded-allow-ips=127.0.0.1",
            ]
            with server(api, upstream, scratch / "api.log", env):
                with server(nginx, port, scratch / "nginx.log") as origin:
                    check_site(origin)
                    path = origin + "/inforavi/api/leaderboard"
                    self.assert_status(path + "/certificate", 422, {})
                    self.assert_status(path + "/certificate", 503, {
                        "certificate_token": self.save_score(path), "email": "local@example.test",
                    }, headers={"X-Forwarded-For": "192.0.2.1"})
                    with sqlite3.connect(db) as conn:
                        self.assertEqual(conn.execute(
                            "SELECT client_ip FROM certificate_grants"
                        ).fetchone(), ("127.0.0.1",))
                    self.assert_status(origin + "/assets/images/local-secret.png", 404)
                    logo = public_root / "assets/images/Logo.png"
                    logo.unlink()
                    self.assert_status(origin + "/assets/images/Logo.png", 404)
                    logo.symlink_to(public_root / "data/leaderboard.db")
                    self.assert_status(origin + "/assets/images/Logo.png", 404)
