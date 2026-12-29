import uuid
from datetime import UTC, datetime, timedelta

import jwt
from fastapi import Cookie, Depends, HTTPException, Response
from pwdlib import PasswordHash
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.db import get_db
from app.models import User

COOKIE = "interviewpilot_session"
passwords = PasswordHash.recommended()
# Verified when the email is unknown, so response time does not reveal which emails exist.
DUMMY_HASH = passwords.hash("not-a-real-password")


def set_login_cookie(response: Response, user_id: uuid.UUID) -> None:
    settings = get_settings()
    lifetime = timedelta(hours=settings.access_token_hours)
    token = jwt.encode(
        {"sub": str(user_id), "exp": datetime.now(UTC) + lifetime},
        settings.jwt_secret.get_secret_value(),
        algorithm="HS256",
    )
    response.set_cookie(
        COOKIE,
        token,
        max_age=int(lifetime.total_seconds()),
        httponly=True,
        samesite="lax",
        secure=settings.cookie_secure,
    )


async def current_user(
    token: str | None = Cookie(default=None, alias=COOKIE), db: AsyncSession = Depends(get_db)
) -> User:
    unauthorized = HTTPException(401, "Please sign in.")
    if not token:
        raise unauthorized
    try:
        claims = jwt.decode(
            token,
            get_settings().jwt_secret.get_secret_value(),
            algorithms=["HS256"],
            options={"require": ["exp", "sub"]},
        )
        user_id = uuid.UUID(claims["sub"])
    except (jwt.InvalidTokenError, ValueError):
        raise unauthorized from None
    user = await db.get(User, user_id)
    if user is None:
        raise unauthorized
    return user
