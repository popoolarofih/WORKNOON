"""HTTP API (FastAPI)."""
from __future__ import annotations

import hmac
import logging
import time
from collections import defaultdict, deque
from contextlib import asynccontextmanager
from typing import Annotated, Any, Literal

from fastapi import Depends, FastAPI, Header, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from . import service
from .config import settings
from .db import Customer, RefundRequest, SessionLocal, engine, get_session
from .llm import build_ai
from .seed import seed

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("refunds")


@asynccontextmanager
async def lifespan(app: FastAPI):
    with SessionLocal() as s:
        n = seed(s, settings.seed_path)
        if n:
            log.info("Database seeded with %d customers", n)
    if settings.requested_provider not in ("auto", "groq", "anthropic", "heuristic"):
        log.warning("Unknown LLM_PROVIDER=%r; falling back to heuristic mode", settings.requested_provider)
    elif settings.requested_provider in ("groq", "anthropic") and not settings.llm_enabled:
        log.warning("LLM_PROVIDER=%s but its API key is not set; running in heuristic mode", settings.requested_provider)
    app.state.ai = build_ai(settings)
    log.info("AI mode: %s", f"{settings.llm_provider} ({settings.llm_model})" if settings.llm_enabled else "heuristic (no API key)")
    yield


app = FastAPI(title="Refund Assistant API", version="1.0.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware, allow_origins=settings.cors_origins, allow_methods=["GET", "POST"],
    allow_headers=["Content-Type", "X-Admin-Token"],
)

DB = Annotated[Session, Depends(get_session)]


# ---- simple in-memory rate limit (per customer) -------------------------------------
_hits: dict[str, deque[float]] = defaultdict(deque)
RATE_LIMIT, RATE_WINDOW_S = 10, 60.0


def _rate_limit(key: str) -> None:
    now = time.monotonic()
    q = _hits[key]
    while q and now - q[0] > RATE_WINDOW_S:
        q.popleft()
    if len(q) >= RATE_LIMIT:
        raise HTTPException(429, "Too many requests, please wait a minute and try again.")
    q.append(now)


def require_admin(x_admin_token: Annotated[str | None, Header()] = None) -> str:
    if not x_admin_token or not hmac.compare_digest(x_admin_token, settings.admin_token):
        raise HTTPException(401, "Invalid or missing admin token")
    return "support-agent"


# ---- schemas ------------------------------------------------------------------------
class RefundRequestIn(BaseModel):
    customer_id: str = Field(min_length=1, max_length=16)
    message: str = Field(min_length=1, max_length=4000)
    order_id: str | None = Field(default=None, max_length=16)


class ReviewIn(BaseModel):
    decision: Literal["approved", "denied"]
    note: str = Field(min_length=3, max_length=1000)


# ---- public / customer endpoints ----------------------------------------------------
@app.get("/api/health")
def health(session: DB) -> dict[str, Any]:
    session.execute(select(1))
    return {"status": "ok", "ai_mode": "llm" if settings.llm_enabled else "heuristic",
            "provider": settings.llm_provider, "model": settings.llm_model}


@app.get("/api/policy")
def policy() -> dict[str, str]:
    return {"markdown": settings.policy_path.read_text()}


@app.get("/api/customers")
def customers(session: DB) -> list[dict[str, Any]]:
    """Demo 'login' list. In production the customer identity would come from the session/JWT."""
    rows = session.scalars(select(Customer).order_by(Customer.id)).all()
    return [{"id": c.id, "name": c.name, "email": c.email, "tier": c.tier, "scenario": c.scenario} for c in rows]


@app.get("/api/customers/{customer_id}/orders")
def customer_orders(customer_id: str, session: DB) -> list[dict[str, Any]]:
    try:
        return service.list_customer_orders(session, customer_id)
    except service.NotFound:
        raise HTTPException(404, "Customer not found")


@app.post("/api/refund-requests")
def create_refund_request(body: RefundRequestIn, request: Request, session: DB) -> dict[str, Any]:
    _rate_limit(body.customer_id)
    try:
        return service.submit_refund_request(
            session, request.app.state.ai, customer_id=body.customer_id, message=body.message,
            order_id=body.order_id, max_chars=settings.max_message_chars,
        )
    except service.NotFound:
        raise HTTPException(404, "Customer not found")
    except ValueError as e:
        raise HTTPException(422, str(e))


@app.get("/api/customers/{customer_id}/refund-requests")
def customer_requests(customer_id: str, session: DB) -> list[dict[str, Any]]:
    rows = session.scalars(select(RefundRequest).where(RefundRequest.customer_id == customer_id)
                           .order_by(RefundRequest.id.desc()).limit(50)).all()
    return [service.serialize_request(r, include_internal=False) for r in rows]


# ---- admin endpoints ----------------------------------------------------------------
@app.get("/api/admin/refund-requests")
def admin_list(
    session: DB, _: Annotated[str, Depends(require_admin)],
    decision: Literal["approved", "denied", "escalated"] | None = None,
    status: Literal["open", "closed"] | None = None,
    limit: int = Query(50, ge=1, le=200), offset: int = Query(0, ge=0),
) -> dict[str, Any]:
    q = select(RefundRequest).options(selectinload(RefundRequest.customer))
    count_q = select(func.count(RefundRequest.id))
    if decision:
        q, count_q = q.where(RefundRequest.decision == decision), count_q.where(RefundRequest.decision == decision)
    if status:
        q, count_q = q.where(RefundRequest.status == status), count_q.where(RefundRequest.status == status)
    rows = session.scalars(q.order_by(RefundRequest.id.desc()).limit(limit).offset(offset)).all()
    items = []
    for r in rows:
        items.append({
            "id": r.id, "created_at": service._aware(r.created_at).isoformat(), "customer_name": r.customer.name,
            "customer_id": r.customer_id, "order_id": r.order_id, "decision": r.decision, "status": r.status,
            "decided_by": r.decided_by, "refund_amount": r.refund_amount, "requested_amount": r.requested_amount,
            "reason_category": r.reason_category, "rules_applied": r.rules_applied, "risk_flags": r.risk_flags,
            "summary": (r.ai_analysis or {}).get("classification", {}).get("summary", ""),
            "ai_mode": (r.ai_analysis or {}).get("mode"),
        })
    return {"total": session.scalar(count_q), "items": items}


@app.get("/api/admin/refund-requests/{request_id}")
def admin_detail(request_id: int, session: DB, _: Annotated[str, Depends(require_admin)]) -> dict[str, Any]:
    req = session.get(RefundRequest, request_id)
    if req is None:
        raise HTTPException(404, "Request not found")
    return service.serialize_request(req, include_internal=True)


@app.post("/api/admin/refund-requests/{request_id}/review")
def admin_review(request_id: int, body: ReviewIn, session: DB,
                 reviewer: Annotated[str, Depends(require_admin)]) -> dict[str, Any]:
    try:
        return service.review_request(session, request_id, decision=body.decision, note=body.note, reviewer=reviewer)
    except service.NotFound:
        raise HTTPException(404, "Request not found")
    except service.Conflict as e:
        raise HTTPException(409, str(e))


@app.get("/api/admin/stats")
def admin_stats(session: DB, _: Annotated[str, Depends(require_admin)]) -> dict[str, Any]:
    by_decision = dict(session.execute(select(RefundRequest.decision, func.count()).group_by(RefundRequest.decision)).all())
    open_count = session.scalar(select(func.count()).where(RefundRequest.status == "open")) or 0
    refunded = session.scalar(select(func.coalesce(func.sum(RefundRequest.refund_amount), 0.0))
                              .where(RefundRequest.decision == "approved")) or 0.0
    total = sum(by_decision.values())
    flagged = sum(1 for flags in session.scalars(select(RefundRequest.risk_flags)).all()
                  if flags and ("prompt_injection_suspected" in flags or "ai_flagged_manipulation" in flags))
    return {"total": total, "approved": by_decision.get("approved", 0), "denied": by_decision.get("denied", 0),
            "escalated": by_decision.get("escalated", 0), "open_reviews": open_count,
            "refunded_amount": round(refunded, 2), "injection_attempts": flagged,
            "ai_mode": "llm" if settings.llm_enabled else "heuristic"}


@app.post("/api/admin/reset")
def admin_reset(_: Annotated[str, Depends(require_admin)]) -> dict[str, str]:
    """Wipe requests and restore the seed data (handy for demos)."""
    from .db import Base
    Base.metadata.drop_all(engine)
    with SessionLocal() as s:
        seed(s, settings.seed_path)
    _hits.clear()
    return {"status": "reset"}
