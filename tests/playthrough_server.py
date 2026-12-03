"""Local dev server with the real certificate builder and an in-process SMTP mock."""

import json
import runpy
import sys
from pathlib import Path
from unittest.mock import patch

import uvicorn

capture = Path(sys.argv.pop(1))
run_uvicorn = uvicorn.run


def run_with_mock_smtp(*args, **kwargs):
    from backend import main

    def capture_message(message, *, to_addrs):
        pdf = next(message.iter_attachments()).get_payload(decode=True)
        capture.write_text(json.dumps({
            "recipients": to_addrs,
            "body": message.get_body().get_content(),
            "pdf": pdf.startswith(b"%PDF-"),
        }))

    with (
        patch.multiple(main, SMTP_HOST="smtp.example.test", SMTP_FROM="ravi@example.test"),
        patch.object(main.smtplib, "SMTP") as smtp,
    ):
        smtp.return_value.__enter__.return_value.send_message.side_effect = capture_message
        run_uvicorn(*args, **kwargs)


with patch.object(uvicorn, "run", run_with_mock_smtp):
    runpy.run_module("devserver", run_name="__main__")
