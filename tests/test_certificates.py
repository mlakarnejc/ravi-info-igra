import sqlite3
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Event
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend import main


SCORE = {"nickname": "Ravi", "room_times_ms": [1500] * 8, "total_ms": 12000}
EMAIL = "player@example.test"


class CertificateTests(unittest.TestCase):
    def setUp(self):
        directory = self.enterContext(TemporaryDirectory())
        self.db = Path(directory) / "leaderboard.db"
        self.enterContext(patch.multiple(
            main,
            DB_PATH=self.db,
            CERTIFICATE_TOKEN_TTL=900,
            CERTIFICATE_RATE_WINDOW=600,
            CERTIFICATE_IP_LIMIT=5,
            CERTIFICATE_GLOBAL_LIMIT=30,
        ))
        self.smtp = self.enterContext(patch.object(main.smtplib, "SMTP", side_effect=AssertionError("SMTP must be mocked")))
        self.client = self.enterContext(TestClient(main.app, client=("192.0.2.1", 50000)))

    def save_score(self, **fields):
        response = self.client.post("/leaderboard", json={**SCORE, **fields})
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.headers["Cache-Control"], "no-store")
        return response.json()

    def send(self, token, email=EMAIL, client=None):
        return (client or self.client).post(
            "/leaderboard/certificate", json={"certificate_token": token, "email": email}
        )

    def test_test_score_cannot_be_saved_and_old_rows_survive_startup(self):
        result = self.save_score()
        # Simulate the installed database before the grants table existed.
        with sqlite3.connect(self.db) as conn:
            conn.execute("DROP TABLE certificate_grants")
        main.init_db()
        response = self.client.post("/leaderboard", json={**SCORE, "test_mode": True})
        self.assertEqual(response.status_code, 400)
        for scope in ("today", "all"):
            rows = self.client.get("/leaderboard", params={"scope": scope}).json()["top"]
            self.assertEqual(rows, [{"nickname": "RAVI", "total_ms": 12000}])
        with sqlite3.connect(self.db) as conn:
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM scores").fetchone()[0], 1)
        self.assertEqual(self.send(result["certificate_token"]).status_code, 403)

    def test_certificate_requires_eligible_unexpired_score_and_single_address(self):
        self.assertEqual(self.client.post("/leaderboard/certificate", json={**SCORE, "email": EMAIL}).status_code, 422)
        self.assertEqual(self.send("a" * 43).status_code, 403)
        token = self.save_score()["certificate_token"]
        self.assertEqual(self.send(token, "one,two@example.test").status_code, 422)
        with sqlite3.connect(self.db) as conn:
            conn.execute("UPDATE certificate_grants SET expires_at = 0")
        self.assertEqual(self.send(token).status_code, 403)
        self.smtp.assert_not_called()

    def test_certificate_uses_saved_score_and_sends_one_pdf_to_one_recipient(self):
        saved = self.save_score()
        token = saved["certificate_token"]
        self.assertNotIn("certificate_token", self.client.get("/leaderboard").json())
        with patch.multiple(main, SMTP_HOST="smtp.example.test", SMTP_FROM="ravi@example.test",
                            SMTP_USER="", SMTP_PASSWORD="", SMTP_USE_TLS=True):
            self.smtp.side_effect = None
            self.assertEqual(self.send(token).status_code, 200)
        smtp = self.smtp.return_value.__enter__.return_value
        smtp.starttls.assert_called_once()
        message = smtp.send_message.call_args.args[0]
        self.assertEqual(smtp.send_message.call_args.kwargs["to_addrs"], [EMAIL])
        self.assertIn("RAVI", message.get_body().get_content())
        self.assertIn("00:12.0", message.get_body().get_content())
        self.assertTrue(next(message.iter_attachments()).get_payload(decode=True).startswith(b"%PDF-"))
        self.assertEqual(self.send(token, "other@example.test").status_code, 409)
        smtp.send_message.assert_called_once()
        with sqlite3.connect(self.db) as conn:
            dump = "\n".join(conn.iterdump())
        self.assertNotIn(EMAIL, dump)
        self.assertNotIn(token, dump)

    def test_parallel_replay_during_send_is_rejected(self):
        token = self.save_score()["certificate_token"]
        started, release = Event(), Event()

        def mock_send(*args):
            started.set()
            self.assertTrue(release.wait(5))

        with patch.object(main, "send_certificate_email", side_effect=mock_send) as send:
            with ThreadPoolExecutor(max_workers=1) as pool:
                original = pool.submit(self.send, token)
                try:
                    self.assertTrue(started.wait(5))
                    self.assertEqual(self.send(token).status_code, 409)
                finally:
                    release.set()
                self.assertEqual(original.result(timeout=5).status_code, 200)
            send.assert_called_once()

    def test_send_failure_consumes_token(self):
        token = self.save_score()["certificate_token"]
        with patch.object(main, "send_certificate_email", side_effect=TimeoutError) as send:
            self.assertEqual(self.send(token).status_code, 503)
            self.assertEqual(self.send(token).status_code, 409)
            send.assert_called_once()

    def test_per_ip_and_global_quotas_release_after_window(self):
        tokens = [self.save_score()["certificate_token"] for _ in range(3)]
        second = TestClient(main.app, client=("192.0.2.2", 50000))
        with patch.multiple(main, CERTIFICATE_IP_LIMIT=1, CERTIFICATE_GLOBAL_LIMIT=2):
            with patch.object(main, "send_certificate_email") as send:
                self.assertEqual(self.send(tokens[0]).status_code, 200)
                ip_limited = self.send(tokens[1])
                self.assertEqual(ip_limited.status_code, 429)
                self.assertEqual(ip_limited.headers["Retry-After"], "600")
                self.assertEqual(self.send(tokens[1], client=second).status_code, 200)
                third = TestClient(main.app, client=("192.0.2.3", 50000))
                self.assertEqual(self.send(tokens[2], client=third).status_code, 429)
                self.assertEqual(send.call_count, 2)
                with sqlite3.connect(self.db) as conn:
                    conn.execute("UPDATE certificate_grants SET claimed_at = ? WHERE claimed_at IS NOT NULL",
                                 (int(time.time()) - 601,))
                self.assertEqual(self.send(tokens[2]).status_code, 200)

    def test_concurrent_score_retry_returns_original_grant_without_duplicate_rows(self):
        key = "a" * 64
        with ThreadPoolExecutor(max_workers=2) as pool:
            attempts = list(pool.map(lambda _: self.save_score(submission_id=key), range(2)))
        self.assertEqual(attempts[0]["certificate_token"], attempts[1]["certificate_token"])
        conflict = self.client.post("/leaderboard", json={**SCORE, "nickname": "OTHER", "submission_id": key})
        self.assertEqual(conflict.status_code, 409)
        with sqlite3.connect(self.db) as conn:
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM scores").fetchone()[0], 1)
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM certificate_grants").fetchone()[0], 1)
        with patch.object(main, "send_certificate_email") as send:
            self.assertEqual(self.send(attempts[1]["certificate_token"]).status_code, 200)
            self.assertEqual(self.send(attempts[0]["certificate_token"]).status_code, 409)
            send.assert_called_once()

    def test_time_display_uses_completed_tenths_and_validation_keeps_boundaries(self):
        self.assertEqual(main.format_ms(59_999), "00:59.9")
        self.assertEqual(main.format_ms(60_000), "01:00.0")
        self.save_score(room_times_ms=[100, 1_900, 1_000, 1_000, 1_000, 1_000, 1_000, 1_000], total_ms=8_025)
        invalid = self.client.post("/leaderboard", json={
            **SCORE, "room_times_ms": [100, 1_900, 1_000, 1_000, 1_000, 1_000, 1_000, 1_000], "total_ms": 8_026,
        })
        self.assertEqual(invalid.status_code, 400)
