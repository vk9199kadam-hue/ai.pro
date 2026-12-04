import os
import shutil
import uuid
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import func
from sqlalchemy.orm import Session
from app.core.security import get_current_user, rate_limit
from app.database.models import AppAnnouncement, Clip, CreditTransaction, MediaSource, OtpCode, RefreshToken, User, UserCredits
from app.database.session import get_db
from app.services.gemini_service import key_pool

router = APIRouter(prefix="/admin", tags=["Admin"])
public_updates_router = APIRouter(prefix="/app", tags=["App Updates"])

DEFAULT_ADMIN_EMAILS = {"vk9199kadam@gmail.com", "ai.promail9199@gmail.com"}


def require_admin(current_user: User = Depends(get_current_user)) -> User:
    raw = os.getenv("ADMIN_EMAILS") or os.getenv("ADMIN_EMAIL") or ""
    allowed = {e.strip().lower() for e in raw.split(",") if e.strip()} or DEFAULT_ADMIN_EMAILS
    if current_user.email.lower() not in allowed:
        print(f"[SECURITY] Unauthorized admin access attempt by {current_user.email}")
        raise HTTPException(status_code=403, detail="Admin access required.")
    return current_user


class AdjustCreditsRequest(BaseModel):
    delta: int
    reason: Optional[str] = "ADMIN_ADJUST"


@router.get("/overview", dependencies=[Depends(rate_limit("admin_overview", 30, 60))])
def get_admin_overview(
    _admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    total_users = db.query(func.count(User.user_id)).scalar() or 0
    verified_users = db.query(func.count(User.user_id)).filter(User.is_verified == 1).scalar() or 0
    active_sessions = (
        db.query(func.count(func.distinct(RefreshToken.user_id)))
        .filter(RefreshToken.revoked == 0)
        .scalar()
        or 0
    )
    total_exports = (
        db.query(func.count(CreditTransaction.transaction_id))
        .filter(CreditTransaction.reason == "EXPORT_CLIP")
        .scalar()
        or 0
    )
    total_ad_rewards = (
        db.query(func.count(CreditTransaction.transaction_id))
        .filter(CreditTransaction.reason == "REWARD_AD")
        .scalar()
        or 0
    )
    total_credits = db.query(func.coalesce(func.sum(UserCredits.balance), 0)).scalar() or 0

    disk = shutil.disk_usage("/")
    db_path = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), "app.db")
    db_size_kb = round(os.path.getsize(db_path) / 1024, 1) if os.path.exists(db_path) else 0

    return {
        "organization": "VK Organization",
        "metrics": {
            "total_users": total_users,
            "verified_users": verified_users,
            "active_sessions": active_sessions,
            "total_exports": total_exports,
            "total_ad_rewards": total_ad_rewards,
            "total_credits_balance": total_credits,
        },
        "infrastructure": {
            "disk_total_gb": round(disk.total / (1024**3), 1),
            "disk_free_gb": round(disk.free / (1024**3), 1),
            "db_size_kb": db_size_kb,
        },
        "gemini_pool": key_pool.get_status(),
    }


@router.get("/users", dependencies=[Depends(rate_limit("admin_users", 30, 60))])
def list_users(
    q: str = "",
    _admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    query = db.query(User).order_by(User.created_at.desc())
    if q.strip():
        like = f"%{q.strip().lower()}%"
        query = query.filter(User.email.ilike(like) | User.full_name.ilike(like))
    users = query.limit(100).all()

    credits_map = {
        c.user_id: c.balance
        for c in db.query(UserCredits).filter(UserCredits.user_id.in_([u.user_id for u in users])).all()
    } if users else {}

    return {
        "users": [
            {
                "user_id": u.user_id,
                "email": u.email,
                "full_name": u.full_name or "—",
                "is_verified": bool(u.is_verified),
                "balance": credits_map.get(u.user_id, 0),
                "created_at": u.created_at.isoformat() if u.created_at else None,
            }
            for u in users
        ]
    }


@router.post("/users/{user_id}/credits", dependencies=[Depends(rate_limit("admin_credits", 30, 60))])
def adjust_user_credits(
    user_id: str,
    req: AdjustCreditsRequest,
    _admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    user = db.query(User).filter(User.user_id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found.")

    credit = db.query(UserCredits).filter(UserCredits.user_id == user_id).first()
    if not credit:
        credit = UserCredits(user_id=user_id, balance=0)
        db.add(credit)

    credit.balance = max(0, credit.balance + req.delta)
    db.add(
        CreditTransaction(
            user_id=user_id,
            amount=req.delta,
            reason=(req.reason or "ADMIN_ADJUST")[:50],
            idempotency_key=f"adm_{uuid.uuid4().hex}",
        )
    )
    db.commit()
    return {"user_id": user_id, "balance": credit.balance}


@router.delete("/users/{user_id}", dependencies=[Depends(rate_limit("admin_delete", 20, 60))])
def admin_delete_user(
    user_id: str,
    admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    if user_id == admin.user_id:
        raise HTTPException(status_code=400, detail="Cannot delete your own active admin account.")
    user = db.query(User).filter(User.user_id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found.")

    source_ids = [s.source_id for s in db.query(MediaSource).filter(MediaSource.user_id == user_id).all()]
    if source_ids:
        db.query(Clip).filter(Clip.source_id.in_(source_ids)).delete(synchronize_session=False)
        db.query(MediaSource).filter(MediaSource.user_id == user_id).delete(synchronize_session=False)
    db.query(CreditTransaction).filter(CreditTransaction.user_id == user_id).delete(synchronize_session=False)
    db.query(UserCredits).filter(UserCredits.user_id == user_id).delete(synchronize_session=False)
    db.query(RefreshToken).filter(RefreshToken.user_id == user_id).delete(synchronize_session=False)
    db.query(OtpCode).filter(OtpCode.email == user.email).delete(synchronize_session=False)
    db.delete(user)
    db.commit()
    print(f"[SECURITY] Admin {admin.email} deleted user {user.email}")
    return {"ok": True}


@router.get("/activity", dependencies=[Depends(rate_limit("admin_activity", 30, 60))])
def get_recent_activity(
    _admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    txs = (
        db.query(CreditTransaction, User.email)
        .join(User, User.user_id == CreditTransaction.user_id)
        .order_by(CreditTransaction.created_at.desc())
        .limit(30)
        .all()
    )
    return {
        "events": [
            {
                "id": tx.transaction_id,
                "email": email,
                "amount": tx.amount,
                "reason": tx.reason,
                "created_at": tx.created_at.isoformat() if tx.created_at else None,
            }
            for tx, email in txs
        ]
    }


class CreateAnnouncementRequest(BaseModel):
    title: str
    message: str
    version_tag: Optional[str] = None
    update_url: Optional[str] = None


@public_updates_router.get("/updates", dependencies=[Depends(rate_limit("app_updates", 60, 60))])
def get_public_app_updates(db: Session = Depends(get_db)):
    """Public endpoint returning active AVer app updates and news for the mobile Home screen."""
    rows = (
        db.query(AppAnnouncement)
        .filter(AppAnnouncement.is_active == 1)
        .order_by(AppAnnouncement.created_at.desc())
        .limit(5)
        .all()
    )
    return {
        "updates": [
            {
                "id": r.id,
                "title": r.title,
                "message": r.message,
                "version_tag": r.version_tag,
                "update_url": r.update_url,
                "created_at": r.created_at.isoformat() if r.created_at else None,
            }
            for r in rows
        ]
    }


@router.get("/updates", dependencies=[Depends(rate_limit("admin_updates_list", 30, 60))])
def list_admin_updates(
    _admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    rows = db.query(AppAnnouncement).order_by(AppAnnouncement.created_at.desc()).limit(20).all()
    return {
        "updates": [
            {
                "id": r.id,
                "title": r.title,
                "message": r.message,
                "version_tag": r.version_tag,
                "update_url": r.update_url,
                "is_active": bool(r.is_active),
                "created_at": r.created_at.isoformat() if r.created_at else None,
            }
            for r in rows
        ]
    }


@router.post("/updates", dependencies=[Depends(rate_limit("admin_updates_create", 20, 60))])
def create_admin_update(
    req: CreateAnnouncementRequest,
    _admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    title = req.title.strip()
    message = req.message.strip()
    if not title or not message:
        raise HTTPException(status_code=400, detail="Title and message are required.")
    item = AppAnnouncement(
        id=str(uuid.uuid4()),
        title=title[:200],
        message=message[:1000],
        version_tag=(req.version_tag or "").strip()[:40] or None,
        update_url=(req.update_url or "").strip()[:500] or None,
        is_active=1,
    )
    db.add(item)
    db.commit()
    return {"ok": True, "id": item.id}


@router.delete("/updates/{update_id}")
def delete_admin_update(
    update_id: str,
    _admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    row = db.query(AppAnnouncement).filter(AppAnnouncement.id == update_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Update not found.")
    db.delete(row)
    db.commit()
    return {"ok": True}
