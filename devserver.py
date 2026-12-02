"""Run the static game and leaderboard API on one local origin."""

import argparse
import os
from pathlib import Path
from tempfile import TemporaryDirectory

import uvicorn
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse

ROOT = Path(__file__).resolve().parent
LEADERBOARD_PATH = "/inforavi/api/leaderboard"
PUBLIC_FILES = (
    "index.html",
    "css/style.css",
    "js/app.js",
    "assets/images/Logo.png",
    "assets/images/favicon.svg",
    *(f"assets/ravi/ravi-{stage}.webp" for stage in range(1, 10)),
)


def serve_file(request: Request) -> FileResponse:
    relative = Path(request.url.path.lstrip("/") or "index.html")
    path = ROOT / relative
    if not path.is_file() or path.resolve() != path:
        raise HTTPException(status_code=404)
    return FileResponse(path)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=3000)
    args = parser.parse_args()
    with TemporaryDirectory(prefix="ravi-dev-") as directory:
        os.environ["LEADERBOARD_DB"] = str(Path(directory) / "leaderboard.db")
        for name in tuple(os.environ):
            if name.startswith("RAVI_SMTP_"):
                del os.environ[name]

        from backend.main import app as api, get_leaderboard, post_certificate, post_leaderboard

        app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None, lifespan=api.router.lifespan_context)
        app.add_api_route(LEADERBOARD_PATH, get_leaderboard, methods=["GET"])
        app.add_api_route(LEADERBOARD_PATH, post_leaderboard, methods=["POST"])
        app.add_api_route(LEADERBOARD_PATH + "/certificate", post_certificate, methods=["POST"])
        for path in ("/", *(f"/{filename}" for filename in PUBLIC_FILES)):
            app.add_api_route(path, serve_file, methods=["GET", "HEAD"])

        uvicorn.run(app, host="127.0.0.1", port=args.port)


if __name__ == "__main__":
    main()
