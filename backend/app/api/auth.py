import hmac
from datetime import datetime, timedelta
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session
from app.core.security import get_current_user, rate_limit
from app.database.models import Clip, CreditTransaction, MediaSource, OtpCode, RefreshToken, User, UserCredits
from app.database.session import get_db
from app.services.auth_service import (
    REFRESH_TOKEN_TTL_DAYS,
    create_access_token,
    create_refresh_token_value,
    generate_otp_code,
    hash_password,
    hash_secret_token,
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


class RefreshRequest(BaseModel):
    refresh_token: str = Field(..., min_length=16)


def _normalize_email(email: str) -> str:
    return email.strip().lower()


def _issue_otp(db: Session, email: str, purpose: str) -> str:
    recent = (
        db.query(OtpCode)
        .filter(OtpCode.email == email, OtpCode.purpose == purpose)
        .order_by(OtpCode.created_at.desc())
        .first()
    )
    if recent and recent.created_at > datetime.utcnow() - timedelta(seconds=60):
        raise HTTPException(status_code=429, detail="Please wait 60 seconds before requesting a new code.")

    db.query(OtpCode).filter(OtpCode.email == email, OtpCode.purpose == purpose).delete()
    code = generate_otp_code()
    otp_row = OtpCode(
        email=email,
        purpose=purpose,
        code=hash_secret_token(code),
        attempts=0,
        expires_at=datetime.utcnow() + timedelta(minutes=10),
    )
    db.add(otp_row)
    db.commit()
    try:
        send_otp_email(email, code, purpose)
    except Exception as e:
        print(f"[SECURITY] Failed to send OTP email to {email}: {e}")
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

    candidate_hash = hash_secret_token(code.strip())
    if not hmac.compare_digest(row.code, candidate_hash):
        row.attempts += 1
        db.commit()
        print(f"[SECURITY] Invalid OTP attempt for {email} ({purpose})")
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


def _issue_session(db: Session, user: User) -> dict:
    balance = _ensure_credits(db, user.user_id)
    access_token = create_access_token(user.user_id, user.email)
    raw_refresh = create_refresh_token_value()
    db.add(
        RefreshToken(
            user_id=user.user_id,
            token_hash=hash_secret_token(raw_refresh),
            expires_at=datetime.utcnow() + timedelta(days=REFRESH_TOKEN_TTL_DAYS),
            revoked=0,
        )
    )
    db.commit()
    return {
        "token": access_token,
        "refresh_token": raw_refresh,
        "user": {
            "user_id": user.user_id,
            "email": user.email,
            "full_name": user.full_name or "Creator",
            "balance": balance,
        },
    }


@router.post("/signup", dependencies=[Depends(rate_limit("auth_signup", 8, 60))])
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


@router.post("/verify-otp", dependencies=[Depends(rate_limit("auth_verify", 10, 60))])
def verify_signup_otp(req: VerifyOtpRequest, db: Session = Depends(get_db)):
    email = _normalize_email(req.email)
    user = db.query(User).filter(User.email == email).first()
    if not user:
        raise HTTPException(status_code=404, detail="Account not found.")

    _verify_otp_row(db, email, "SIGNUP", req.otp)
    user.is_verified = 1
    db.commit()
    return _issue_session(db, user)


@router.post("/login", dependencies=[Depends(rate_limit("auth_login", 10, 60))])
def login(req: LoginRequest, db: Session = Depends(get_db)):
    email = _normalize_email(req.email)
    user = db.query(User).filter(User.email == email).first()
    if not user or not verify_password(req.password, user.password_hash):
        print(f"[SECURITY] Failed login attempt for {email}")
        raise HTTPException(status_code=401, detail="Invalid email or password.")

    if user.is_verified != 1:
        _issue_otp(db, email, "SIGNUP")
        raise HTTPException(status_code=403, detail="ACCOUNT_NOT_VERIFIED")

    return _issue_session(db, user)


@router.post("/refresh", dependencies=[Depends(rate_limit("auth_refresh", 20, 60))])
def refresh_session(req: RefreshRequest, db: Session = Depends(get_db)):
    token_hash = hash_secret_token(req.refresh_token.strip())
    stored = db.query(RefreshToken).filter(RefreshToken.token_hash == token_hash).first()
    if not stored or stored.revoked == 1 or stored.expires_at < datetime.utcnow():
        raise HTTPException(status_code=401, detail="Refresh token invalid or expired. Please log in again.")

    user = db.query(User).filter(User.user_id == stored.user_id).first()
    if not user or user.is_verified != 1:
        raise HTTPException(status_code=401, detail="Account not found or not verified.")

    stored.revoked = 1
    db.commit()
    return _issue_session(db, user)


@router.post("/forgot-password", dependencies=[Depends(rate_limit("auth_forgot", 5, 60))])
def forgot_password(req: ForgotPasswordRequest, db: Session = Depends(get_db)):
    email = _normalize_email(req.email)
    user = db.query(User).filter(User.email == email).first()
    if user:
        _issue_otp(db, email, "RESET")
    return {"ok": True, "message": "If an account exists for this email, a reset code has been sent."}


@router.post("/reset-password", dependencies=[Depends(rate_limit("auth_reset", 8, 60))])
def reset_password(req: ResetPasswordRequest, db: Session = Depends(get_db)):
    email = _normalize_email(req.email)
    user = db.query(User).filter(User.email == email).first()
    if not user:
        raise HTTPException(status_code=404, detail="Account not found.")

    _verify_otp_row(db, email, "RESET", req.otp)
    user.password_hash = hash_password(req.new_password)
    user.is_verified = 1
    db.query(RefreshToken).filter(RefreshToken.user_id == user.user_id).update({"revoked": 1})
    db.commit()
    return {"ok": True, "message": "Password updated successfully. You can now log in."}


@router.get("/me")
def get_me(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    balance = _ensure_credits(db, current_user.user_id)
    return {
        "user_id": current_user.user_id,
        "email": current_user.email,
        "full_name": current_user.full_name or "Creator",
        "balance": balance,
    }


@router.delete("/account")
def delete_account(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Permanently delete the authenticated user's account and all associated data."""
    uid = current_user.user_id
    email = current_user.email
    source_ids = [s.source_id for s in db.query(MediaSource).filter(MediaSource.user_id == uid).all()]
    if source_ids:
        db.query(Clip).filter(Clip.source_id.in_(source_ids)).delete(synchronize_session=False)
        db.query(MediaSource).filter(MediaSource.user_id == uid).delete(synchronize_session=False)
    db.query(CreditTransaction).filter(CreditTransaction.user_id == uid).delete(synchronize_session=False)
    db.query(UserCredits).filter(UserCredits.user_id == uid).delete(synchronize_session=False)
    db.query(RefreshToken).filter(RefreshToken.user_id == uid).delete(synchronize_session=False)
    db.query(OtpCode).filter(OtpCode.email == email).delete(synchronize_session=False)
    db.delete(current_user)
    db.commit()
    print(f"[SECURITY] Account deleted: user_id={uid}")
    return {"ok": True, "message": "Account and associated data permanently deleted."}
