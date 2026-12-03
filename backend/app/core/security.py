import ipaddress
import threading
import time
from collections import defaultdict, deque
from typing import Optional
from urllib.parse import urlparse
from fastapi import Depends, Header, HTTPException, Request
from sqlalchemy.orm import Session
from app.database.models import User
from app.database.session import get_db
from app.services.auth_service import decode_access_token

ALLOWED_YOUTUBE_HOSTS = {
    "youtube.com",
    "www.youtube.com",
    "m.youtube.com",
    "youtu.be",
    "music.youtube.com",
}

_rate_lock = threading.Lock()
_rate_buckets: dict[str, deque[float]] = defaultdict(deque)


def rate_limit(scope: str, max_requests: int, window_seconds: int = 60):
    """FastAPI dependency enforcing an in-memory sliding-window rate limit per client IP."""
    def _checker(request: Request) -> None:
        client_ip = (
            request.headers.get("x-forwarded-for", "").split(",")[0].strip()
            or (request.client.host if request.client else "unknown")
        )
        key = f"{scope}:{client_ip}"
        now = time.time()
        cutoff = now - window_seconds
        with _rate_lock:
            q = _rate_buckets[key]
            while q and q[0] < cutoff:
                q.popleft()
            if len(q) >= max_requests:
                print(f"[SECURITY] Rate limit exceeded: scope={scope} ip={client_ip}")
                raise HTTPException(
                    status_code=429,
                    detail="Too many requests. Please wait a minute and try again.",
                )
            q.append(now)
    return _checker


def validate_youtube_url(raw_url: str) -> str:
    """SSRF protection: strictly allow only public YouTube domains over http/https."""
    clean = (raw_url or "").strip("'\" \t\r\n")
    parsed = urlparse(clean)
    if parsed.scheme not in ("http", "https"):
        raise HTTPException(status_code=400, detail="Only http/https YouTube URLs are allowed.")
    host = (parsed.hostname or "").lower()
    if not host:
        raise HTTPException(status_code=400, detail="Invalid URL host.")
    try:
        ip = ipaddress.ip_address(host)
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved:
            print(f"[SECURITY] Blocked SSRF IP attempt: {host}")
            raise HTTPException(status_code=400, detail="Private or internal addresses are not allowed.")
    except ValueError:
        pass
    if host not in ALLOWED_YOUTUBE_HOSTS:
        print(f"[SECURITY] Blocked non-YouTube URL host: {host}")
        raise HTTPException(status_code=400, detail="Only official YouTube URLs are supported.")
    return clean


def get_current_user(
    authorization: Optional[str] = Header(default=None),
    db: Session = Depends(get_db),
) -> User:
    """Authenticate Bearer JWT access token and return the verified User (IDOR protection)."""
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Authentication required. Please log in.")
    token = authorization.split(" ", 1)[1].strip()
    payload = decode_access_token(token)
    if not payload or not payload.get("sub") or payload.get("typ") != "access":
        raise HTTPException(status_code=401, detail="Session expired or invalid. Please log in again.")
    user = db.query(User).filter(User.user_id == payload["sub"]).first()
    if not user or user.is_verified != 1:
        raise HTTPException(status_code=401, detail="Account not found or not verified.")
    return user
