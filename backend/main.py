from __future__ import annotations

import base64
import hashlib
import logging
import os
import re
import secrets
import smtplib
import sqlite3
import time
import unicodedata
from datetime import datetime
from email.errors import HeaderParseError
from email.headerregistry import Address
from email.message import EmailMessage
from email.utils import formataddr
from pathlib import Path
from zoneinfo import ZoneInfo

from fastapi import FastAPI, HTTPException, Query, Request, Response
from pydantic import BaseModel, ConfigDict, Field, field_validator

APP_TZ = ZoneInfo("Europe/Ljubljana")
DB_PATH = Path(os.getenv("LEADERBOARD_DB", "/opt/inforavi/data/leaderboard.db"))
NICKNAME_RE = re.compile(r"^[A-Za-z0-9ČŠŽčšž _-]{1,12}$")
EMAIL_RE = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]{2,}$")

SMTP_HOST = os.getenv("RAVI_SMTP_HOST", "").strip()
SMTP_PORT = int(os.getenv("RAVI_SMTP_PORT", "587"))
SMTP_USER = os.getenv("RAVI_SMTP_USER", "").strip()
SMTP_PASSWORD = os.getenv("RAVI_SMTP_PASSWORD", "")
SMTP_FROM = os.getenv("RAVI_SMTP_FROM", SMTP_USER).strip()
SMTP_FROM_NAME = os.getenv("RAVI_SMTP_FROM_NAME", "Srednja šola Ravne").strip()
SMTP_USE_TLS = os.getenv("RAVI_SMTP_USE_TLS", "1").strip() != "0"


def positive_setting(name: str, default: int) -> int:
    value = int(os.getenv(name, str(default)))
    if value < 1:
        raise ValueError(f"{name} must be a positive integer")
    return value


CERTIFICATE_TOKEN_TTL = positive_setting("RAVI_CERTIFICATE_TOKEN_TTL_SECONDS", 900)
CERTIFICATE_RATE_WINDOW = positive_setting("RAVI_CERTIFICATE_RATE_WINDOW_SECONDS", 600)
CERTIFICATE_IP_LIMIT = positive_setting("RAVI_CERTIFICATE_IP_LIMIT", 5)
CERTIFICATE_GLOBAL_LIMIT = positive_setting("RAVI_CERTIFICATE_GLOBAL_LIMIT", 30)
logger = logging.getLogger(__name__)

app = FastAPI(title="RAVI INFO MISIJA Leaderboard", docs_url=None, redoc_url=None)


class ScoreIn(BaseModel):
    nickname: str = Field(min_length=1, max_length=12)
    room_times_ms: list[int] = Field(min_length=8, max_length=8)
    total_ms: int
    test_mode: bool = False
    submission_id: str | None = Field(default=None, pattern=r"^[a-f0-9]{64}$")

    @field_validator("nickname")
    @classmethod
    def validate_nickname(cls, value: str) -> str:
        value = value.strip().upper()
        if not NICKNAME_RE.fullmatch(value):
            raise ValueError("Vzdevek lahko vsebuje črke, številke, presledek, _ in -.")
        return value

    @field_validator("room_times_ms")
    @classmethod
    def validate_room_times(cls, value: list[int]) -> list[int]:
        if any(v < 100 for v in value):
            raise ValueError("Vsaka soba mora imeti veljaven čas.")
        if any(v > 30 * 60 * 1000 for v in value):
            raise ValueError("Čas posamezne sobe je predolg.")
        return value


class CertificateIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    certificate_token: str = Field(pattern=r"^[A-Za-z0-9_-]{43}$")
    email: str = Field(min_length=3, max_length=120)

    @field_validator("email")
    @classmethod
    def validate_email(cls, value: str) -> str:
        value = value.strip()
        if not EMAIL_RE.fullmatch(value):
            raise ValueError("E-poštni naslov ni veljaven.")
        try:
            Address(addr_spec=value)
        except (ValueError, HeaderParseError) as exc:
            raise ValueError("E-poštni naslov ni veljaven.") from exc
        return value


def pdf_ascii(value: str) -> str:
    normalized = unicodedata.normalize("NFKD", value)
    return "".join(ch for ch in normalized if ord(ch) < 128)


def pdf_escape(value: str) -> str:
    return pdf_ascii(value).replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")


def format_ms(ms: int) -> str:
    total_tenths = max(0, ms // 100)
    minutes, tenths = divmod(total_tenths, 600)
    seconds, tenth = divmod(tenths, 10)
    return f"{minutes:02d}:{seconds:02d}.{tenth}"


def build_certificate_pdf(nickname: str, total_ms: int, played_date: str) -> bytes:
    """Create the RAVI INFO MISIJA certificate as a landscape A4 PDF."""
    try:
        from io import BytesIO
        from reportlab.lib.colors import Color, HexColor
        from reportlab.lib.pagesizes import A4, landscape
        from reportlab.lib.units import mm
        from reportlab.lib.utils import ImageReader
        from reportlab.pdfbase import pdfmetrics
        from PIL import Image, ImageEnhance
        from reportlab.pdfbase.ttfonts import TTFont
        from reportlab.pdfgen import canvas
    except ImportError as exc:
        raise RuntimeError("Za izdelavo diplome manjka paket reportlab.") from exc

    regular_candidates = [
        "/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    ]
    bold_candidates = [
        "/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    ]

    regular_font = next((p for p in regular_candidates if Path(p).exists()), None)
    bold_font = next((p for p in bold_candidates if Path(p).exists()), None)

    if regular_font and bold_font:
        if "RaviSans" not in pdfmetrics.getRegisteredFontNames():
            pdfmetrics.registerFont(TTFont("RaviSans", regular_font))
        if "RaviSans-Bold" not in pdfmetrics.getRegisteredFontNames():
            pdfmetrics.registerFont(TTFont("RaviSans-Bold", bold_font))
        font_regular = "RaviSans"
        font_bold = "RaviSans-Bold"
    else:
        font_regular = "Helvetica"
        font_bold = "Helvetica-Bold"

    try:
        date_label = datetime.fromisoformat(played_date).strftime("%d. %m. %Y")
    except ValueError:
        date_label = played_date

    buffer = BytesIO()
    width, height = landscape(A4)
    pdf = canvas.Canvas(buffer, pagesize=(width, height))

    navy = HexColor("#07111D")
    panel = HexColor("#0D1B2A")
    red = HexColor("#E53945")
    white = HexColor("#F5F7FA")
    muted = HexColor("#9EB0C3")
    cyan = HexColor("#56D7E8")
    green = HexColor("#7FE0B7")
    line = HexColor("#334A60")
    dark_screen = HexColor("#091823")
    robot_body = HexColor("#1C3144")

    project_root = Path(__file__).resolve().parent.parent
    school_logo_path = project_root / "assets" / "images" / "Logo.png"
    ravi_image_path = project_root / "assets" / "ravi" / "ravi-9.webp"

    pdf.setFillColor(navy)
    pdf.rect(0, 0, width, height, fill=1, stroke=0)

    # Subtle technical grid.
    pdf.setStrokeColor(Color(0.22, 0.38, 0.52, alpha=0.16))
    pdf.setLineWidth(0.35)
    for x in range(0, int(width), 24):
        pdf.line(x, 0, x, height)
    for y in range(0, int(height), 24):
        pdf.line(0, y, width, y)

    margin = 15 * mm
    pdf.setStrokeColor(line)
    pdf.setLineWidth(1.2)
    pdf.roundRect(margin, margin, width - 2 * margin, height - 2 * margin, 8, stroke=1, fill=0)

    x0 = margin + 5 * mm

    # Header + official school logo.
    if school_logo_path.exists():
        try:
            logo = ImageReader(str(school_logo_path))
            logo_w, logo_h = logo.getSize()
            target_h = 20 * mm
            target_w = target_h * (logo_w / logo_h)
            target_w = min(target_w, 58 * mm)
            logo_x = width - margin - target_w - 7 * mm
            logo_y = height - margin - 25 * mm
            pdf.drawImage(
                logo,
                logo_x,
                logo_y,
                width=target_w,
                height=target_h,
                preserveAspectRatio=True,
                mask="auto",
            )
        except Exception as exc:
            print(f"Certificate logo render failed: {exc}")

    pdf.setFont(font_bold, 11)
    pdf.setFillColor(red)
    pdf.drawString(x0, height - margin - 12 * mm, "SREDNJA ŠOLA RAVNE  //  INFORMATIVNI DAN")

    pdf.setFont(font_bold, 30)
    pdf.setFillColor(white)
    pdf.drawString(x0, height - margin - 29 * mm, "RAVI INFO MISIJA")

    pdf.setFont(font_regular, 12)
    pdf.setFillColor(muted)
    pdf.drawString(x0, height - margin - 40 * mm, "DIPLOMA O USPEŠNO OPRAVLJENI MISIJI")

    # Recipient.
    y = height - margin - 64 * mm
    pdf.setFont(font_regular, 11)
    pdf.setFillColor(muted)
    pdf.drawString(x0, y, "MISIJO JE USPEŠNO OPRAVIL/A")

    display_name = nickname[:18]
    name_size = 34 if len(display_name) <= 10 else 28 if len(display_name) <= 14 else 23
    pdf.setFont(font_bold, name_size)
    pdf.setFillColor(white)
    pdf.drawString(x0, y - 16 * mm, display_name)

    pdf.setStrokeColor(red)
    pdf.setLineWidth(2.6)
    pdf.line(x0, y - 20 * mm, x0 + 110 * mm, y - 20 * mm)

    pdf.setFont(font_regular, 11.5)
    pdf.setFillColor(white)
    pdf.drawString(x0, y - 31 * mm, "Uspešno si obnovil/a RAVI-ja in opravil/a vseh 8")
    pdf.drawString(x0, y - 38 * mm, "računalniških izzivov.")

    # Mission result cards.
    box_y = 44 * mm
    box_w = 48 * mm
    gap = 5 * mm
    metrics = [
        ("ČAS MISIJE", format_ms(total_ms), red),
        ("MODULI", "8 / 8", cyan),
        ("RAVI STATUS", "100 % ONLINE", green),
    ]

    for index, (label, value, accent) in enumerate(metrics):
        bx = x0 + index * (box_w + gap)
        pdf.setFillColor(panel)
        pdf.roundRect(bx, box_y, box_w, 25 * mm, 6, fill=1, stroke=0)
        pdf.setStrokeColor(accent)
        pdf.setLineWidth(1.2)
        pdf.roundRect(bx, box_y, box_w, 25 * mm, 6, fill=0, stroke=1)

        pdf.setFont(font_bold, 8)
        pdf.setFillColor(muted)
        pdf.drawString(bx + 4 * mm, box_y + 16 * mm, label)

        value_size = 15 if len(value) <= 11 else 12.5
        pdf.setFont(font_bold, value_size)
        pdf.setFillColor(accent)
        pdf.drawString(bx + 4 * mm, box_y + 7 * mm, value)

    # Activated modules.
    pdf.setFont(font_bold, 8)
    pdf.setFillColor(muted)
    pdf.drawString(x0, 31 * mm, "AKTIVIRANI MODULI")

    modules = ["OPREMA", "PYTHON", "SPLET", "PODATKI", "OMREŽJA", "VARNOST", "APLIKACIJE", "AI"]
    chip_w = 18 * mm
    for index, module in enumerate(modules):
        bx = x0 + index * (chip_w + 1.6 * mm)
        pdf.setFillColor(HexColor("#102334"))
        pdf.roundRect(bx, 20 * mm, chip_w, 8 * mm, 3, fill=1, stroke=0)
        pdf.setFont(font_bold, 5.4)
        pdf.setFillColor(white)
        pdf.drawCentredString(bx + chip_w / 2, 23 * mm, module)

    # Official RAVI artwork from the game (final stage 9).
    rx = width - margin - 92 * mm
    ry = 30 * mm

    # Draw the official RAVI artwork directly on the certificate grid.
    if hasattr(pdf, "setFillAlpha"):
        pdf.setFillAlpha(1)
    if hasattr(pdf, "setStrokeAlpha"):
        pdf.setStrokeAlpha(1)

    if ravi_image_path.exists():
        try:
            # ReportLab can render WebP alpha incorrectly on a dark PDF background.
            # Convert the official RAVI artwork to PNG in memory first.
            with Image.open(ravi_image_path) as source:
                source = source.convert("RGBA")

                # Keep the official RAVI artwork transparent so the certificate grid remains
                # visible behind and around the robot.
                ravi_png = BytesIO()
                source.save(ravi_png, format="PNG")
                ravi_png.seek(0)

                ravi = ImageReader(ravi_png)
                img_w, img_h = ravi.getSize()

                target_h = 138 * mm
                target_w = target_h * (img_w / img_h)
                if target_w > 100 * mm:
                    target_w = 100 * mm
                    target_h = target_w * (img_h / img_w)

                ravi_x = rx + (94 * mm - target_w) / 2
                ravi_y = ry - 4 * mm

                pdf.drawImage(
                    ravi,
                    ravi_x,
                    ravi_y,
                    width=target_w,
                    height=target_h,
                    preserveAspectRatio=True,
                    mask="auto",
                )
        except Exception as exc:
            print(f"Certificate RAVI render failed: {exc}")

    pdf.setFont(font_bold, 8)
    pdf.setFillColor(red)
    pdf.drawCentredString(rx + 46 * mm, ry - 2 * mm, "RAVI // ONLINE")

    # Footer.
    pdf.setFont(font_regular, 7.5)
    pdf.setFillColor(muted)
    pdf.drawString(x0, 8 * mm, f"{date_label}  •  Srednja šola Ravne")
    pdf.drawRightString(
        width - margin - 5 * mm,
        8 * mm,
        "RAVI INFO MISIJA  •  MISSION COMPLETE",
    )

    pdf.showPage()
    pdf.save()
    return buffer.getvalue()


def send_certificate_email(email: str, nickname: str, total_ms: int, played_date: str) -> None:
    if not SMTP_HOST or not SMTP_FROM:
        raise RuntimeError("Pošiljanje diplom na strežniku še ni nastavljeno.")

    pdf = build_certificate_pdf(nickname, total_ms, played_date)
    msg = EmailMessage()
    msg["Subject"] = "Tvoja diploma – RAVI INFO MISIJA"
    msg["From"] = formataddr((SMTP_FROM_NAME, SMTP_FROM))
    msg["To"] = Address(addr_spec=email)
    msg.set_content(
        f"""Pozdravljen/a {nickname},

uspešno si obnovil/a RAVI-ja in opravil/a vseh 8 računalniških izzivov.

Tvoj čas: {format_ms(total_ms)}

V priponki je diploma za uspešno opravljeno RAVI INFO MISIJO.

Srednja šola Ravne
Informativni dan
"""
    )
    msg.add_attachment(
        pdf,
        maintype="application",
        subtype="pdf",
        filename="RAVI-INFO-MISIJA-diploma.pdf",
    )

    with smtplib.SMTP(SMTP_HOST, SMTP_PORT, timeout=12) as smtp:
        smtp.ehlo()
        if SMTP_USE_TLS:
            smtp.starttls()
            smtp.ehlo()
        if SMTP_USER:
            smtp.login(SMTP_USER, SMTP_PASSWORD)
        smtp.send_message(msg, to_addrs=[email])


def connect() -> sqlite3.Connection:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def init_db() -> None:
    with connect() as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS scores (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                nickname TEXT NOT NULL,
                total_ms INTEGER NOT NULL,
                room1_ms INTEGER NOT NULL,
                room2_ms INTEGER NOT NULL,
                room3_ms INTEGER NOT NULL,
                room4_ms INTEGER NOT NULL,
                room5_ms INTEGER NOT NULL,
                room6_ms INTEGER NOT NULL,
                room7_ms INTEGER NOT NULL,
                room8_ms INTEGER NOT NULL,
                played_date TEXT NOT NULL,
                created_at TEXT NOT NULL
            )
            """
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_scores_date_total ON scores (played_date, total_ms)"
        )

        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS certificate_grants (
                score_id INTEGER PRIMARY KEY,
                token_digest TEXT NOT NULL UNIQUE,
                expires_at INTEGER NOT NULL,
                claimed_at INTEGER,
                client_ip TEXT
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS score_submissions (
                submission_digest TEXT PRIMARY KEY NOT NULL,
                score_id INTEGER NOT NULL
            )
            """
        )
        conn.execute("CREATE INDEX IF NOT EXISTS idx_certificate_expiry ON certificate_grants (expires_at)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_certificate_claims ON certificate_grants (claimed_at)")


@app.on_event("startup")
def startup() -> None:
    init_db()


def today_key() -> str:
    return datetime.now(APP_TZ).date().isoformat()


def best_scores(conn: sqlite3.Connection, limit: int = 10, scope: str = "today") -> list[dict]:
    if scope == "all":
        rows = conn.execute(
            """
            SELECT s.nickname, s.total_ms
            FROM scores s
            JOIN (
                SELECT nickname, MIN(total_ms) AS best_ms
                FROM scores
                GROUP BY nickname
            ) b
              ON b.nickname = s.nickname AND b.best_ms = s.total_ms
            GROUP BY s.nickname
            ORDER BY s.total_ms ASC, MIN(s.id) ASC
            LIMIT ?
            """,
            (limit,),
        ).fetchall()
    else:
        rows = conn.execute(
            """
            SELECT s.nickname, s.total_ms
            FROM scores s
            JOIN (
                SELECT nickname, MIN(total_ms) AS best_ms
                FROM scores
                WHERE played_date = ?
                GROUP BY nickname
            ) b
              ON b.nickname = s.nickname AND b.best_ms = s.total_ms
            WHERE s.played_date = ?
            GROUP BY s.nickname
            ORDER BY s.total_ms ASC, MIN(s.id) ASC
            LIMIT ?
            """,
            (today_key(), today_key(), limit),
        ).fetchall()

    return [{"nickname": row["nickname"], "total_ms": row["total_ms"]} for row in rows]


@app.get("/health")
def health() -> dict:
    return {"ok": True}


@app.get("/leaderboard")
def get_leaderboard(
    limit: int = Query(default=10, ge=1, le=50),
    scope: str = Query(default="today", pattern="^(today|all)$"),
) -> dict:
    with connect() as conn:
        return {"date": today_key(), "scope": scope, "top": best_scores(conn, limit, scope)}


@app.post("/leaderboard")
def post_leaderboard(score: ScoreIn, response: Response) -> dict:
    if score.test_mode:
        raise HTTPException(status_code=400, detail="Testni rezultati se ne shranjujejo.")

    calculated = sum(score.room_times_ms)
    if abs(calculated - score.total_ms) > 25:
        raise HTTPException(status_code=400, detail="Skupni čas se ne ujema s časi sob.")

    if score.total_ms < 8_000:
        raise HTTPException(status_code=400, detail="Skupni čas je prenizek.")
    if score.total_ms > 2 * 60 * 60 * 1000:
        raise HTTPException(status_code=400, detail="Skupni čas je predolg.")

    now = datetime.now(APP_TZ)
    played_date = now.date().isoformat()

    submission_digest = None
    if score.submission_id is None:
        token = secrets.token_urlsafe(32)
    else:
        key = bytes.fromhex(score.submission_id)
        submission_digest = hashlib.sha256(key).hexdigest()
        # A retry returns the original certificate token without storing its plaintext.
        token = base64.urlsafe_b64encode(hashlib.sha256(b"ravi:certificate:" + key).digest()).decode().rstrip("=")

    now_seconds = int(now.timestamp())
    with connect() as conn:
        conn.execute("BEGIN IMMEDIATE")
        previous = None
        if submission_digest is not None:
            previous = conn.execute(
                """
                SELECT s.* FROM score_submissions d JOIN scores s ON s.id = d.score_id
                WHERE d.submission_digest = ?
                """,
                (submission_digest,),
            ).fetchone()

        if previous is not None:
            times = [previous[f"room{room}_ms"] for room in range(1, 9)]
            if (previous["nickname"], times, previous["total_ms"]) != (
                score.nickname, score.room_times_ms, score.total_ms
            ):
                raise HTTPException(status_code=409, detail="Rezultat te misije je že shranjen.")
            played_date = previous["played_date"]
        else:
            saved = conn.execute(
                """
                INSERT INTO scores (
                    nickname, total_ms,
                    room1_ms, room2_ms, room3_ms, room4_ms,
                    room5_ms, room6_ms, room7_ms, room8_ms,
                    played_date, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    score.nickname,
                    score.total_ms,
                    *score.room_times_ms,
                    played_date,
                    now.isoformat(timespec="seconds"),
                ),
            )
            conn.execute(
                """
                INSERT INTO certificate_grants (score_id, token_digest, expires_at)
                VALUES (?, ?, ?)
                """,
                (saved.lastrowid, hashlib.sha256(token.encode()).hexdigest(), now_seconds + CERTIFICATE_TOKEN_TTL),
            )
            if submission_digest is not None:
                conn.execute(
                    "INSERT INTO score_submissions (submission_digest, score_id) VALUES (?, ?)",
                    (submission_digest, saved.lastrowid),
                )
            conn.execute(
                """
                DELETE FROM certificate_grants
                WHERE expires_at <= ? AND (claimed_at IS NULL OR claimed_at <= ?)
                """,
                (now_seconds, now_seconds - CERTIFICATE_RATE_WINDOW),
            )
        conn.commit()

        all_best = best_scores(conn, 1000, "today")
        rank = next(
            (index + 1 for index, row in enumerate(all_best) if row["nickname"] == score.nickname),
            None,
        )
        top = best_scores(conn, 10, "today")

    for row in top:
        row["is_current"] = row["nickname"] == score.nickname

    response.headers["Cache-Control"] = "no-store"
    return {
        "ok": True,
        "date": played_date,
        "certificate_token": token,
        "rank": rank,
        "top": top,
    }


@app.post("/leaderboard/certificate")
def post_certificate(certificate: CertificateIn, request: Request) -> dict:
    digest = hashlib.sha256(certificate.certificate_token.encode()).hexdigest()
    # Use the ASGI peer address, including proxy handling configured by Uvicorn.
    client_ip = request.client.host if request.client else "unknown"

    with connect() as conn:
        # Serialize eligibility, quota checks and claims across requests and workers.
        conn.execute("BEGIN IMMEDIATE")
        now = int(time.time())
        score = conn.execute(
            """
            SELECT s.nickname, s.total_ms, s.played_date, g.score_id, g.expires_at, g.claimed_at
            FROM certificate_grants g JOIN scores s ON s.id = g.score_id
            WHERE g.token_digest = ?
            """,
            (digest,),
        ).fetchone()
        if score is None or score["expires_at"] <= now:
            raise HTTPException(status_code=403, detail="Rezultat ni upravičen do diplome.")
        if score["claimed_at"] is not None:
            raise HTTPException(status_code=409, detail="Zahteva za diplomo je bila že obdelana.")

        global_count, client_count = conn.execute(
            """
            SELECT COUNT(*), COUNT(CASE WHEN client_ip = ? THEN 1 END)
            FROM certificate_grants WHERE claimed_at > ?
            """,
            (client_ip, now - CERTIFICATE_RATE_WINDOW),
        ).fetchone()
        if global_count >= CERTIFICATE_GLOBAL_LIMIT or client_count >= CERTIFICATE_IP_LIMIT:
            raise HTTPException(
                status_code=429,
                detail="Preveč zahtev za diplomo. Poskusi pozneje.",
                headers={"Retry-After": str(CERTIFICATE_RATE_WINDOW)},
            )

        conn.execute(
            "UPDATE certificate_grants SET claimed_at = ?, client_ip = ? WHERE score_id = ?",
            (now, client_ip, score["score_id"]),
        )

    # Commit the claim before SMTP. A failed or ambiguous send still consumes it.
    try:
        send_certificate_email(certificate.email, score["nickname"], score["total_ms"], score["played_date"])
    except Exception as exc:
        logger.warning("Certificate delivery failed (%s)", type(exc).__name__)
        raise HTTPException(status_code=503, detail="Diplome trenutno ni bilo mogoče poslati.") from exc

    return {"ok": True, "sent": True}
