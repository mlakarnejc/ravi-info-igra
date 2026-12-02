"""Read-only HTTP checks for the RAVI public site. Never submits a score or email."""

import argparse
import json
from urllib.error import HTTPError
from urllib.request import urlopen


def check_site(base_url: str) -> None:
    def get(path: str, expected: int) -> bytes:
        try:
            with urlopen(base_url.rstrip("/") + path, timeout=10) as response:
                status = response.status
                body = response.read() if expected == 200 else b""
        except HTTPError as error:
            status = error.code
            error.close()
            body = b""
        if status != expected:
            raise RuntimeError(f"GET {path}: expected HTTP {expected}, received {status}")
        print(f"GET {path} → {status}")
        return body

    if b"js/app.js" not in get("/", 200):
        raise RuntimeError("The home page does not reference the game script")
    get("/index.html", 200)
    get("/js/app.js?v=smoke", 200)
    get("/css/style.css?v=smoke", 200)
    if not get("/assets/images/Logo.png", 200).startswith(b"\x89PNG\r\n\x1a\n"):
        raise RuntimeError("The logo response is not a PNG")
    get("/assets/images/favicon.svg", 200)
    for stage in range(1, 10):
        get(f"/assets/ravi/ravi-{stage}.webp", 200)
    for scope in ("today", "all"):
        data = json.loads(get(f"/inforavi/api/leaderboard?scope={scope}", 200))
        if data.get("scope") != scope or not isinstance(data.get("top"), list):
            raise RuntimeError(f"Unexpected leaderboard response for {scope}")
    # The certificate handler only accepts POST. A GET confirms the route without sending email.
    get("/inforavi/api/leaderboard/certificate", 405)

    for path in (
        "/assets/images/logo.png",
        "/assets/ravi/missing.webp", "/js/missing.js", "/unknown/",
        "/data/", "/data/leaderboard.db", "/data/leaderboard.db-wal", "/data/leaderboard.db-shm",
        "/leaderboard.sqlite3", "/backend/main.py", "/deploy/nginx-leaderboard.conf",
        "/.git/HEAD", "/%2egit/config", "/.env", "/assets/.env", "/README.md",
        "/inforavi/api/openapi.json", "/inforavi/api/leaderboard/unlisted",
    ):
        get(path, 404)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("base_url", help="Site origin, such as http://127.0.0.1:3000")
    check_site(parser.parse_args().base_url)
