from datetime import datetime, timedelta
from typing import Optional
from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session
from app.database.session import get_db
from app.database.models import CreditTransaction, OtpCode, User, UserCredits
from app.services.auth_service import (
    create_access_token,
    decode_access_token,
    generate_otp_code,
    hash_password,
    send_otp_email,
    verify_password,
)

router = APIRouter(prefix="/auth", tags=["Authentication"])


class SignupRequest(BaseModel):
    full_name: str = Field(..., min_length=2, max_length=120)
    email: str = Field(..., min_length=5, max_length=255)
    password: str = Field(..., min_length=6, max_length=128)


class VerifyOtpRequest(BaseModel):
    email: str
    otp: str = Field(..., min_length=4, max_length=10)


class LoginRequest(BaseModel):
    email: str
    password: str


class ForgotPasswordRequest(BaseModel):
    email: str


class ResetPasswordRequest(BaseModel):
    email: str
    otp: str = Field(..., min_length=4, max_length=10)
    new_password: str = Field(..., min_length=6, max_length=128)


def _normalize_email(email: str) -> str:
    return email.strip().lower()


def _issue_otp(db: Session, email: str, purpose: str) -> str:
    db.query(OtpCode).filter(OtpCode.email == email, OtpCode.purpose == purpose).delete()
    code = generate_otp_code()
    otp_row = OtpCode(
        email=email,
        purpose=purpose,
        code=code,
        attempts=0,
        expires_at=datetime.utcnow() + timedelta(minutes=10),
    )
    db.add(otp_row)
    db.commit()
    try:
        send_otp_email(email, code, purpose)
    except Exception as e:
        print(f"[auth] Failed to send OTP email to {email}: {e}")
    return code


def _verify_otp_row(db: Session, email: str, purpose: str, code: str) -> None:
    row = (
        db.query(OtpCode)
        .filter(OtpCode.email == email, OtpCode.purpose == purpose)
        .order_by(OtpCode.created_at.desc())
        .first()
    )
    if not row:
        raise HTTPException(status_code=400, detail="No verification code found. Please request a new one.")
    if row.expires_at < datetime.utcnow():
        raise HTTPException(status_code=400, detail="Verification code expired. Please request a new one.")
    if row.attempts >= 5:
        raise HTTPException(status_code=429, detail="Too many failed attempts. Please request a new code.")
    if row.code != code.strip():
        row.attempts += 1
        db.commit()
        raise HTTPException(status_code=400, detail="Invalid verification code.")
    db.delete(row)
    db.commit()


def _ensure_credits(db: Session, user_id: str) -> int:
    credit = db.query(UserCredits).filter(UserCredits.user_id == user_id).first()
    if not credit:
        credit = UserCredits(user_id=user_id, balance=5)
        bonus_tx = CreditTransaction(
            user_id=user_id,
            amount=5,
            reason="SIGNUP_BONUS",
            idempotency_key=f"bonus_{user_id}",
        )
        db.add_all([credit, bonus_tx])
        db.commit()
        return 5
    return credit.balance


@router.post("/signup")
def signup(req: SignupRequest, db: Session = Depends(get_db)):
    email = _normalize_email(req.email)
    if "@" not in email or "." not in email:
        raise HTTPException(status_code=400, detail="Please enter a valid email address.")

    existing = db.query(User).filter(User.email == email).first()
    if existing and existing.is_verified == 1:
        raise HTTPException(status_code=409, detail="An account with this email already exists. Please log in.")

    if existing:
        existing.full_name = req.full_name.strip()
        existing.password_hash = hash_password(req.password)
        db.commit()
    else:
        user = User(
            email=email,
            full_name=req.full_name.strip(),
            password_hash=hash_password(req.password),
            is_verified=0,
        )
        db.add(user)
        db.commit()

    _issue_otp(db, email, "SIGNUP")
    return {"ok": True, "message": "6-digit verification code sent to your email.", "email": email}


@router.post("/verify-otp")
def verify_signup_otp(req: VerifyOtpRequest, db: Session = Depends(get_db)):
    email = _normalize_email(req.email)
    user = db.query(User).filter(User.email == email).first()
    if not user:
        raise HTTPException(status_code=404, detail="Account not found.")

    _verify_otp_row(db, email, "SIGNUP", req.otp)
    user.is_verified = 1
    db.commit()

    balance = _ensure_credits(db, user.user_id)
    token = create_access_token(user.user_id, user.email)
    return {
        "token": token,
        "user": {
            "user_id": user.user_id,
            "email": user.email,
            "full_name": user.full_name or "Creator",
            "balance": balance,
        },
    }


@router.post("/login")
def login(req: LoginRequest, db: Session = Depends(get_db)):
    email = _normalize_email(req.email)
    user = db.query(User).filter(User.email == email).first()
    if not user or not verify_password(req.password, user.password_hash):
        raise HTTPException(status_code=401, detail="Invalid email or password.")

    if user.is_verified != 1:
        _issue_otp(db, email, "SIGNUP")
        raise HTTPException(status_code=403, detail="ACCOUNT_NOT_VERIFIED")

    balance = _ensure_credits(db, user.user_id)
    token = create_access_token(user.user_id, user.email)
    return {
        "token": token,
        "user": {
            "user_id": user.user_id,
            "email": user.email,
            "full_name": user.full_name or "Creator",
            "balance": balance,
        },
    }


@router.post("/forgot-password")
def forgot_password(req: ForgotPasswordRequest, db: Session = Depends(get_db)):
    email = _normalize_email(req.email)
    user = db.query(User).filter(User.email == email).first()
    if user:
        _issue_otp(db, email, "RESET")
    return {"ok": True, "message": "If an account exists for this email, a reset code has been sent."}


@router.post("/reset-password")
def reset_password(req: ResetPasswordRequest, db: Session = Depends(get_db)):
    email = _normalize_email(req.email)
    user = db.query(User).filter(User.email == email).first()
    if not user:
        raise HTTPException(status_code=404, detail="Account not found.")

    _verify_otp_row(db, email, "RESET", req.otp)
    user.password_hash = hash_password(req.new_password)
    user.is_verified = 1
    db.commit()
    return {"ok": True, "message": "Password updated successfully. You can now log in."}


@router.get("/me")
def get_me(authorization: Optional[str] = Header(default=None), db: Session = Depends(get_db)):
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Missing authentication token.")
    payload = decode_access_token(authorization.split(" ", 1)[1].strip())
    if not payload or not payload.get("sub"):
        raise HTTPException(status_code=401, detail="Invalid or expired token.")
    user = db.query(User).filter(User.user_id == payload["sub"]).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found.")
    balance = _ensure_credits(db, user.user_id)
    return {
        "user_id": user.user_id,
        "email": user.email,
        "full_name": user.full_name or "Creator",
        "balance": balance,
    }
