import asyncio
import os
import time
from datetime import datetime, timedelta
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from app.core.config import settings
from app.api.analyze import router as analyze_router
from app.api.credits import router as credits_router
from app.api.auth import router as auth_router
from app.api.admin import router as admin_router, public_updates_router
from app.database.models import OtpCode, RefreshToken, SecurityAuditLog
from app.database.session import SessionLocal, init_db

app = FastAPI(
    title=settings.PROJECT_NAME,
    version=settings.VERSION,
    description="Cloud Intelligence Gateway for AI Viral Shorts Mobile SaaS"
)

# Ensure media directory exists and mount static media serving
MEDIA_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "media")
os.makedirs(os.path.join(MEDIA_DIR, "clips"), exist_ok=True)
app.mount("/media", StaticFiles(directory=MEDIA_DIR), name="media")

MEDIA_CLEANUP_TTL_SECONDS = 24 * 3600


def _cleanup_expired_media_files():
    """Remove temporary media/clip files older than 24 hours to protect disk space."""
    now = time.time()
    for root, _dirs, files in os.walk(MEDIA_DIR):
        for name in files:
            path = os.path.join(root, name)
            try:
                if now - os.path.getmtime(path) > MEDIA_CLEANUP_TTL_SECONDS:
                    os.remove(path)
            except OSError:
                pass


def _cleanup_expired_auth_and_logs():
    """DPDP Rule 8 & 6(1)(e): purge expired OTPs (>24h), old revoked tokens (>30d), and >1-year audit logs."""
    db = SessionLocal()
    try:
        now = datetime.utcnow()
        db.query(OtpCode).filter(OtpCode.created_at < now - timedelta(hours=24)).delete()
        db.query(RefreshToken).filter(
            RefreshToken.created_at < now - timedelta(days=30),
            (RefreshToken.revoked == 1) | (RefreshToken.expires_at < now),
        ).delete()
        db.query(SecurityAuditLog).filter(SecurityAuditLog.created_at < now - timedelta(days=365)).delete()
        db.commit()
    except Exception:
        db.rollback()
    finally:
        db.close()


async def _periodic_media_cleanup():
    while True:
        _cleanup_expired_media_files()
        _cleanup_expired_auth_and_logs()
        await asyncio.sleep(6 * 3600)


# Initialize Database tables and start background media cleanup
@app.on_event("startup")
async def on_startup():
    init_db()
    asyncio.create_task(_periodic_media_cleanup())


@app.middleware("http")
async def add_security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "no-referrer"
    return response


# CORS setup for trusted web origins
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.CORS_ORIGINS,
    allow_origin_regex=settings.CORS_ORIGIN_REGEX,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Include API Routers
app.include_router(auth_router, prefix=settings.API_V1_STR)
app.include_router(admin_router, prefix=settings.API_V1_STR)
app.include_router(public_updates_router, prefix=settings.API_V1_STR)
app.include_router(analyze_router, prefix=settings.API_V1_STR)
app.include_router(credits_router, prefix=settings.API_V1_STR)

@app.get("/healthz")
async def health_check():
    """Health check endpoint for monitoring."""
    return {
        "status": "healthy",
        "service": settings.PROJECT_NAME,
        "version": settings.VERSION
    }

@app.get("/")
async def root():
    return {
        "message": "AI Viral Shorts Gateway is running. Visit /docs for OpenAPI specifications."
    }
