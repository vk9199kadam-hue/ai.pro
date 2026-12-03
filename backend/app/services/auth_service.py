import base64
import hashlib
import hmac
import json
import os
import secrets
import smtplib
import time
import urllib.request
from email.mime.text import MIMEText
from typing import Optional, Dict, Any

JWT_SECRET = os.getenv("JWT_SECRET", "clipsnap-vk-org-default-jwt-secret-change-me")
ACCESS_TOKEN_TTL_SECONDS = 30 * 60  # 30 minutes short-lived access token
REFRESH_TOKEN_TTL_DAYS = 30


def hash_secret_token(raw_value: str) -> str:
    """One-way SHA-256 digest for OTP codes and refresh tokens (never stored in plaintext)."""
    return hashlib.sha256(f"{JWT_SECRET}:{raw_value}".encode("utf-8")).hexdigest()


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, 120_000)
    return f"{salt.hex()}${dk.hex()}"


def verify_password(password: str, stored_hash: Optional[str]) -> bool:
    if not stored_hash or "$" not in stored_hash:
        return False
    salt_hex, dk_hex = stored_hash.split("$", 1)
    try:
        salt = bytes.fromhex(salt_hex)
        expected = bytes.fromhex(dk_hex)
    except ValueError:
        return False
    candidate = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, 120_000)
    return hmac.compare_digest(candidate, expected)


def _b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(text: str) -> bytes:
    pad = "=" * (-len(text) % 4)
    return base64.urlsafe_b64decode(text + pad)


def create_access_token(user_id: str, email: str) -> str:
    header = _b64url(json.dumps({"alg": "HS256", "typ": "JWT"}).encode("utf-8"))
    payload = _b64url(
        json.dumps(
            {
                "sub": user_id,
                "email": email,
                "typ": "access",
                "exp": int(time.time()) + ACCESS_TOKEN_TTL_SECONDS,
            }
        ).encode("utf-8")
    )
    signing_input = f"{header}.{payload}".encode("ascii")
    sig = _b64url(hmac.new(JWT_SECRET.encode("utf-8"), signing_input, hashlib.sha256).digest())
    return f"{header}.{payload}.{sig}"


def create_refresh_token_value() -> str:
    return secrets.token_urlsafe(48)


def decode_access_token(token: str) -> Optional[Dict[str, Any]]:
    try:
        parts = token.split(".")
        if len(parts) != 3:
            return None
        header_b64, payload_b64, sig_b64 = parts
        signing_input = f"{header_b64}.{payload_b64}".encode("ascii")
        expected_sig = _b64url(
            hmac.new(JWT_SECRET.encode("utf-8"), signing_input, hashlib.sha256).digest()
        )
        if not hmac.compare_digest(sig_b64, expected_sig):
            return None
        payload = json.loads(_b64url_decode(payload_b64).decode("utf-8"))
        if payload.get("exp", 0) < time.time():
            return None
        return payload
    except Exception:
        return None


def generate_otp_code() -> str:
    return f"{secrets.randbelow(900000) + 100000}"


def send_otp_email(to_email: str, otp_code: str, purpose: str) -> str:
    """
    Sends a 6-digit OTP email via Resend (RESEND_API_KEY) or SMTP (SMTP_USER + SMTP_PASS).
    Returns 'resend', 'smtp', or 'console' when email credentials are not configured yet.
    """
    subject = (
        "ClipSnap AI — Verify Your Account"
        if purpose == "SIGNUP"
        else "ClipSnap AI — Reset Your Password"
    )
    body = (
        f"Hello,\n\n"
        f"Your ClipSnap AI verification code is: {otp_code}\n\n"
        f"This code expires in 10 minutes. If you did not request this, please ignore this email.\n\n"
        f"— VK Organization"
    )

    resend_key = (os.getenv("RESEND_API_KEY") or "").strip()
    if resend_key:
        from_addr = (os.getenv("RESEND_FROM") or "ClipSnap AI <onboarding@resend.dev>").strip()
        req = urllib.request.Request(
            "https://api.resend.com/emails",
            data=json.dumps({
                "from": from_addr,
                "to": [to_email],
                "subject": subject,
                "text": body,
            }).encode("utf-8"),
            headers={
                "Authorization": f"Bearer {resend_key}",
                "Content-Type": "application/json",
            },
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=10) as resp:
            if 200 <= resp.status < 300:
                return "resend"

    smtp_user = (os.getenv("SMTP_USER") or "").strip()
    smtp_pass = (os.getenv("SMTP_PASS") or "").strip()
    if smtp_user and smtp_pass:
        smtp_host = (os.getenv("SMTP_HOST") or "smtp.gmail.com").strip()
        smtp_port = int(os.getenv("SMTP_PORT") or "465")
        msg = MIMEText(body)
        msg["Subject"] = subject
        msg["From"] = os.getenv("SMTP_FROM") or smtp_user
        msg["To"] = to_email
        with smtplib.SMTP_SSL(smtp_host, smtp_port, timeout=10) as server:
            server.login(smtp_user, smtp_pass)
            server.sendmail(msg["From"], [to_email], msg.as_string())
        return "smtp"

    print(f"[auth] OTP for {to_email} ({purpose}): {otp_code}")
    return "console"

