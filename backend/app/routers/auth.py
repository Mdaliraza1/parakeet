from fastapi import APIRouter, Depends, HTTPException, Response
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.db import get_db
from app.models import User
from app.schemas import Credentials, UserOut
from app.security import COOKIE, DUMMY_HASH, current_user, passwords, set_login_cookie

router = APIRouter(prefix="/api/auth", tags=["auth"])


@router.post("/register", response_model=UserOut, status_code=201)
async def register(body: Credentials, response: Response, db: AsyncSession = Depends(get_db)):
    if not get_settings().allow_registration:
        raise HTTPException(403, "Registration is closed.")
    user = User(email=body.email.lower(), password_hash=passwords.hash(body.password))
    db.add(user)
    try:
        await db.commit()
    except IntegrityError:
        raise HTTPException(409, "That email is already registered.") from None
    set_login_cookie(response, user.id)
    return user


@router.post("/login", response_model=UserOut)
async def login(body: Credentials, response: Response, db: AsyncSession = Depends(get_db)):
    user = await db.scalar(select(User).where(User.email == body.email.lower()))
    valid = passwords.verify(body.password, user.password_hash if user else DUMMY_HASH)
    if not user or not valid:
        raise HTTPException(401, "Wrong email or password.")
    set_login_cookie(response, user.id)
    return user


@router.post("/logout", status_code=204)
async def logout(response: Response):
    response.delete_cookie(COOKIE)


@router.get("/me", response_model=UserOut)
async def me(user: User = Depends(current_user)):
    return user
