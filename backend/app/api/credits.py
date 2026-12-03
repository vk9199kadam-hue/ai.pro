import hashlib
import hmac
import os
from datetime import datetime, timedelta
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel
from sqlalchemy.orm import Session
from app.core.security import get_current_user, rate_limit
from app.database.models import CreditTransaction, User, UserCredits
from app.database.session import get_db

router = APIRouter(prefix="/credits", tags=["Credits & Monetization"])

MAX_DAILY_AD_REWARDS = 10
AD_REWARD_COOLDOWN_SECONDS = 15


class BalanceResponse(BaseModel):
    user_id: str
    balance: int


class ClaimAdRewardRequest(BaseModel):
    user_id: Optional[str] = None
    ad_unit_id: Optional[str] = "rewarded_ad_clip"
    idempotency_key: str


class DeductCreditRequest(BaseModel):
    user_id: Optional[str] = None
    clip_id: str
    idempotency_key: str


@router.get("/balance/{user_id}", response_model=BalanceResponse, dependencies=[Depends(rate_limit("credits_bal", 30, 60))])
def get_user_balance(
    user_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Fetch authenticated user's own credit balance (IDOR protected)."""
    if user_id != current_user.user_id:
        raise HTTPException(status_code=403, detail="Forbidden: cannot access another user's balance.")

    credit_record = db.query(UserCredits).filter(UserCredits.user_id == current_user.user_id).first()
    if not credit_record:
        credit_record = UserCredits(user_id=current_user.user_id, balance=5)
        bonus_tx = CreditTransaction(
            user_id=current_user.user_id,
            amount=5,
            reason="SIGNUP_BONUS",
            idempotency_key=f"bonus_{current_user.user_id}",
        )
        db.add_all([credit_record, bonus_tx])
        db.commit()
    return BalanceResponse(user_id=current_user.user_id, balance=credit_record.balance)


@router.post("/claim-ad-reward", response_model=BalanceResponse, dependencies=[Depends(rate_limit("credits_ad", 12, 60))])
def claim_ad_reward(
    req: ClaimAdRewardRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Reward authenticated user with +2 credits with replay, cooldown, and daily cap protection."""
    uid = current_user.user_id
    existing_tx = db.query(CreditTransaction).filter(
        CreditTransaction.idempotency_key == req.idempotency_key
    ).first()
    if existing_tx:
        credit = db.query(UserCredits).filter(UserCredits.user_id == uid).first()
        return BalanceResponse(user_id=uid, balance=credit.balance if credit else 0)

    since_24h = datetime.utcnow() - timedelta(hours=24)
    recent_ads = (
        db.query(CreditTransaction)
        .filter(
            CreditTransaction.user_id == uid,
            CreditTransaction.reason == "REWARD_AD",
            CreditTransaction.created_at >= since_24h,
        )
        .order_by(CreditTransaction.created_at.desc())
        .all()
    )
    if len(recent_ads) >= MAX_DAILY_AD_REWARDS:
        raise HTTPException(status_code=429, detail="Daily rewarded ad limit reached. Please try again tomorrow.")
    if recent_ads and recent_ads[0].created_at > datetime.utcnow() - timedelta(seconds=AD_REWARD_COOLDOWN_SECONDS):
        raise HTTPException(status_code=429, detail="Please wait a moment before claiming another ad reward.")

    credit = db.query(UserCredits).filter(UserCredits.user_id == uid).first()
    if not credit:
        credit = UserCredits(user_id=uid, balance=5)
        db.add(credit)

    credit.balance += 2
    tx = CreditTransaction(
        user_id=uid,
        amount=2,
        reason="REWARD_AD",
        idempotency_key=req.idempotency_key,
    )
    db.add(tx)
    db.commit()
    return BalanceResponse(user_id=uid, balance=credit.balance)


@router.get("/unity-s2s-callback")
def unity_ads_s2s_callback(
    request: Request,
    sid: str,
    oid: str,
    hmac_sig: str = "",
    db: Session = Depends(get_db),
):
    """
    Unity Ads Server-to-Server (S2S) rewarded callback endpoint.
    Verifies HMAC-SHA256 signature using UNITY_ADS_SECRET_KEY and enforces oid replay protection.
    """
    secret = os.getenv("UNITY_ADS_SECRET_KEY", "").strip()
    if not secret:
        raise HTTPException(status_code=503, detail="Unity Ads S2S secret not configured.")

    params = dict(request.query_params)
    provided_sig = params.pop("hmac", None) or hmac_sig
    if not provided_sig:
        raise HTTPException(status_code=403, detail="Missing HMAC signature.")

    canonical = ",".join(f"{k}={params[k]}" for k in sorted(params.keys()))
    expected_sig = hmac.new(secret.encode("utf-8"), canonical.encode("utf-8"), hashlib.md5).hexdigest()
    expected_sha256 = hmac.new(secret.encode("utf-8"), canonical.encode("utf-8"), hashlib.sha256).hexdigest()
    if not (
        hmac.compare_digest(provided_sig.lower(), expected_sig.lower())
        or hmac.compare_digest(provided_sig.lower(), expected_sha256.lower())
    ):
        raise HTTPException(status_code=403, detail="Invalid Unity Ads S2S signature.")

    tx_key = f"unity_s2s_{oid}"
    if db.query(CreditTransaction).filter(CreditTransaction.idempotency_key == tx_key).first():
        return {"status": "ok", "duplicate": True}

    user = db.query(User).filter(User.user_id == sid).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found.")

    credit = db.query(UserCredits).filter(UserCredits.user_id == sid).first()
    if not credit:
        credit = UserCredits(user_id=sid, balance=5)
        db.add(credit)
    credit.balance += 2
    db.add(CreditTransaction(user_id=sid, amount=2, reason="REWARD_AD_S2S", idempotency_key=tx_key))
    db.commit()
    return {"status": "ok", "balance": credit.balance}


@router.post("/deduct-export", response_model=BalanceResponse, dependencies=[Depends(rate_limit("credits_deduct", 20, 60))])
def deduct_credit_for_export(
    req: DeductCreditRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Deduct 1 credit from the authenticated user when exporting a clip."""
    uid = current_user.user_id
    existing_tx = db.query(CreditTransaction).filter(
        CreditTransaction.idempotency_key == req.idempotency_key
    ).first()
    if existing_tx:
        credit = db.query(UserCredits).filter(UserCredits.user_id == uid).first()
        return BalanceResponse(user_id=uid, balance=credit.balance if credit else 0)

    credit = db.query(UserCredits).filter(UserCredits.user_id == uid).first()
    if not credit or credit.balance < 1:
        raise HTTPException(status_code=402, detail="Insufficient credits. Watch an ad to earn more!")

    credit.balance -= 1
    tx = CreditTransaction(
        user_id=uid,
        amount=-1,
        reason="EXPORT_CLIP",
        idempotency_key=req.idempotency_key,
    )
    db.add(tx)
    db.commit()
    return BalanceResponse(user_id=uid, balance=credit.balance)


@router.get("/unity-s2s-callback")
def unity_ads_s2s_callback(
    request: Request,
    sid: str,
    oid: str,
    hmac_sig: str = "",
    db: Session = Depends(get_db),
):
    """
    Unity Ads Server-to-Server (S2S) rewarded callback endpoint.
    Verifies HMAC-SHA256 signature using UNITY_ADS_SECRET_KEY and enforces oid replay protection.
    """
    secret = os.getenv("UNITY_ADS_SECRET_KEY", "").strip()
    if not secret:
        raise HTTPException(status_code=503, detail="Unity Ads S2S secret not configured.")

    params = dict(request.query_params)
    provided_sig = params.pop("hmac", None) or hmac_sig
    if not provided_sig:
        raise HTTPException(status_code=403, detail="Missing HMAC signature.")

    canonical = ",".join(f"{k}={params[k]}" for k in sorted(params.keys()))
    expected_sig = hmac.new(secret.encode("utf-8"), canonical.encode("utf-8"), hashlib.md5).hexdigest()
    expected_sha256 = hmac.new(secret.encode("utf-8"), canonical.encode("utf-8"), hashlib.sha256).hexdigest()
    if not (
        hmac.compare_digest(provided_sig.lower(), expected_sig.lower())
        or hmac.compare_digest(provided_sig.lower(), expected_sha256.lower())
    ):
        raise HTTPException(status_code=403, detail="Invalid Unity Ads S2S signature.")

    tx_key = f"unity_s2s_{oid}"
    if db.query(CreditTransaction).filter(CreditTransaction.idempotency_key == tx_key).first():
        return {"status": "ok", "duplicate": True}

    user = db.query(User).filter(User.user_id == sid).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found.")

    credit = db.query(UserCredits).filter(UserCredits.user_id == sid).first()
    if not credit:
        credit = UserCredits(user_id=sid, balance=5)
        db.add(credit)
    credit.balance += 2
    db.add(CreditTransaction(user_id=sid, amount=2, reason="REWARD_AD_S2S", idempotency_key=tx_key))
    db.commit()
    return {"status": "ok", "balance": credit.balance}
