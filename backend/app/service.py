"""Refund request orchestration: guards -> AI analysis -> policy engine -> AI reply -> persistence."""
from __future__ import annotations

import logging
import re
from dataclasses import asdict
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from . import guards
from .db import AuditEvent, Customer, Order, OrderItem, RefundRequest, utcnow
from .llm import HeuristicRefundAI, OrderContext, RefundAI
from .policy import Classification, CustomerFact, ItemFact, OrderFact, evaluate

log = logging.getLogger(__name__)

_ORDER_REF = re.compile(r"\bORD-?\s?(\d{4})\b", re.I)


class NotFound(Exception):
    pass


class Conflict(Exception):
    pass


def _aware(dt: datetime | None) -> datetime | None:
    if dt is not None and dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt


def order_context(order: Order, now: datetime) -> OrderContext:
    delivered = _aware(order.delivered_at)
    return OrderContext(
        id=order.id, status=order.status,
        days_since_delivery=(now - delivered).days if delivered else None,
        total=order.total,
        items=[{"sku": i.sku, "name": i.name, "category": i.category, "price": i.price, "qty": i.qty,
                "final_sale": i.final_sale, "refund_status": i.refund_status} for i in order.items],
    )


def order_fact(order: Order) -> OrderFact:
    return OrderFact(
        id=order.id, status=order.status, ordered_at=_aware(order.ordered_at),
        delivered_at=_aware(order.delivered_at), expected_delivery_at=_aware(order.expected_delivery_at),
        items=tuple(ItemFact(i.id, i.sku, i.name, i.category, i.line_total, i.final_sale, i.refund_status) for i in order.items),
    )


def _load_customer(session: Session, customer_id: str) -> Customer:
    customer = session.scalar(
        select(Customer).where(Customer.id == customer_id)
        .options(selectinload(Customer.orders).selectinload(Order.items))
    )
    if customer is None:
        raise NotFound("customer not found")
    return customer


def submit_refund_request(
    session: Session, ai: RefundAI, *, customer_id: str, message: str, order_id: str | None,
    max_chars: int, now: datetime | None = None,
) -> dict[str, Any]:
    """Process one customer message. Returns either a needs_info prompt or a persisted decision."""
    now = now or datetime.now(timezone.utc)
    customer = _load_customer(session, customer_id)
    clean = guards.normalise_message(message, max_chars)
    if not clean:
        raise ValueError("message is empty")
    injection = guards.detect_injection(clean)
    orders_ctx = [order_context(o, now) for o in customer.orders]

    # A client-supplied order id that isn't this customer's is treated exactly like
    # "not found" (R1) — we never reveal whether another customer's order exists.
    owned_ids = {o.id for o in customer.orders}
    mentioned_ids = {f"ORD-{m}" for m in _ORDER_REF.findall(clean)}
    foreign_mentions = sorted(mentioned_ids - owned_ids)
    foreign_order_ref = (order_id is not None and order_id not in owned_ids) or (
        bool(foreign_mentions) and not (mentioned_ids & owned_ids) and order_id is None)
    selected = order_id if order_id in owned_ids else None

    analysis = ai.analyze(clean, customer.name, orders_ctx, selected)
    cls = analysis.classification
    resolved_order_id = selected or analysis.order_id

    if resolved_order_id is None and not foreign_order_ref:
        # Not enough information to evaluate; ask the customer instead of guessing. The frontend
        # re-submits the same message with the chosen order, so guards still run on it then.
        return {
            "type": "needs_info",
            "reply": (f"Hi {customer.name.split()[0]}, I can help with that. Which order is this about? "
                      "Please pick one below."),
            "orders": [{"id": o.id, "status": o.status, "total": o.total,
                        "items": [i["name"] for i in o.items]} for o in orders_ctx],
            "ai_mode": analysis.mode,
        }

    order = next((o for o in customer.orders if o.id == resolved_order_id), None)
    result = evaluate(
        CustomerFact(customer.id, tuple(customer.account_flags or ()), customer.prior_refunds_90d),
        order_fact(order) if order else None,
        cls, injection_signals=injection, now=now,
    )
    if foreign_order_ref:
        result.risk_flags.append("foreign_order_reference")
        result.trace.insert(0, {"rule": "R1", "outcome": "info",
                                "detail": f"Referenced order {order_id or foreign_mentions[0]!r} which is not on this account"})

    facts = {
        "order_id": resolved_order_id or "your order",
        "refund_amount": result.refund_amount,
        "reason": result.customer_reason,
        "items": [{"name": r.name, "amount": r.amount, "outcome": r.outcome, "reason": r.reason} for r in result.item_results],
    }
    reply = ai.compose_reply(customer_name=customer.name, message=clean, decision=result.decision, facts=facts)
    reply_guard = None
    if guards.reply_contradicts_decision(reply.text, result.decision) or guards.reply_leaks_internals(reply.text):
        reply_guard = "LLM reply contradicted the decision or leaked internals; replaced with template"
        log.warning(reply_guard)
        reply = HeuristicRefundAI().compose_reply(customer_name=customer.name, message=clean,
                                                  decision=result.decision, facts=facts)

    req = RefundRequest(
        created_at=now, customer_id=customer.id, order_id=resolved_order_id, message=clean,
        decision=result.decision, decided_by="automated",
        status="open" if result.decision == "escalated" else "closed",
        refund_amount=result.refund_amount, requested_amount=result.requested_amount,
        reason_category=cls.reason_category, rules_applied=result.rules_applied,
        risk_flags=result.risk_flags, item_results=[asdict(r) for r in result.item_results],
        rule_trace=result.trace,
        ai_analysis={
            "mode": analysis.mode, "model": analysis.model, "latency_ms": analysis.latency_ms,
            "error": analysis.error, "usage": analysis.usage,
            "classification": asdict(cls), "detected_order_id": analysis.order_id,
            "injection_signals": injection, "reply_mode": reply.mode, "reply_error": reply.error,
            "reply_guard": reply_guard,
        },
        customer_reply=reply.text,
    )
    session.add(req)
    session.flush()

    # Lock item state so the same items can't be refunded twice (R5).
    if order is not None:
        by_sku = {i.sku: i for i in order.items}
        for r in result.item_results:
            item = by_sku.get(r.sku)
            if item is None or item.refund_status != "none":
                continue
            if r.outcome == "approved":
                item.refund_status = "refunded"
            elif r.outcome == "escalated":
                item.refund_status = "pending_review"

    _audit(session, req.id, "system", "request_received", {"chars": len(clean), "order_id_param": order_id})
    if injection:
        _audit(session, req.id, "guard", "injection_signals", {"signals": injection})
    _audit(session, req.id, "ai", "analysis", {"mode": analysis.mode, "summary": cls.summary,
                                              "reason": cls.reason_category, "confidence": cls.confidence,
                                              "error": analysis.error})
    _audit(session, req.id, "policy_engine", "decision", {"decision": result.decision, "rules": result.rules_applied,
                                                         "amount": result.refund_amount})
    if reply_guard:
        _audit(session, req.id, "guard", "reply_replaced", {"why": reply_guard})
    session.commit()
    return {"type": "decision", "request": serialize_request(req, include_internal=False)}


def review_request(session: Session, request_id: int, *, decision: str, note: str, reviewer: str) -> dict[str, Any]:
    req = session.get(RefundRequest, request_id)
    if req is None:
        raise NotFound("request not found")
    if req.status != "open":
        raise Conflict("request is not awaiting review")
    if decision not in ("approved", "denied"):
        raise ValueError("decision must be approved or denied")

    order = session.scalar(select(Order).where(Order.id == req.order_id).options(selectinload(Order.items))) if req.order_id else None
    pending_skus = {r["sku"] for r in req.item_results if r["outcome"] == "escalated"}
    amount = 0.0
    if order is not None:
        for item in order.items:
            if item.sku in pending_skus and item.refund_status == "pending_review":
                item.refund_status = "refunded" if decision == "approved" else "none"
                if decision == "approved":
                    amount += item.line_total
    approved_auto = sum(r["amount"] for r in req.item_results if r["outcome"] == "approved")

    previous = req.decision
    req.decision = decision
    req.decided_by = "human"
    req.status = "closed"
    req.reviewer_note = note
    req.reviewed_at = utcnow()
    req.refund_amount = round(amount + approved_auto, 2) if decision == "approved" else round(approved_auto, 2)
    _audit(session, req.id, f"admin:{reviewer}", "human_review",
           {"from": previous, "to": decision, "note": note, "amount": req.refund_amount})
    session.commit()
    session.refresh(req)
    return serialize_request(req, include_internal=True)


def _audit(session: Session, request_id: int, actor: str, event: str, detail: dict[str, Any]) -> None:
    session.add(AuditEvent(request_id=request_id, actor=actor, event=event, detail=detail))


def serialize_request(req: RefundRequest, *, include_internal: bool) -> dict[str, Any]:
    base = {
        "id": req.id,
        "created_at": _aware(req.created_at).isoformat(),
        "order_id": req.order_id,
        "decision": req.decision,
        "status": req.status,
        "refund_amount": req.refund_amount,
        "reply": req.customer_reply,
        "items": [{"sku": r["sku"], "name": r["name"], "amount": r["amount"], "outcome": r["outcome"]} for r in req.item_results],
    }
    if not include_internal:
        return base
    return {
        **base,
        "customer": {"id": req.customer.id, "name": req.customer.name, "email": req.customer.email,
                     "tier": req.customer.tier} if req.customer else None,
        "message": req.message,
        "decided_by": req.decided_by,
        "requested_amount": req.requested_amount,
        "reason_category": req.reason_category,
        "rules_applied": req.rules_applied,
        "risk_flags": req.risk_flags,
        "item_results": req.item_results,
        "rule_trace": req.rule_trace,
        "ai_analysis": req.ai_analysis,
        "reviewer_note": req.reviewer_note,
        "reviewed_at": _aware(req.reviewed_at).isoformat() if req.reviewed_at else None,
        "events": [{"at": _aware(e.at).isoformat(), "actor": e.actor, "event": e.event, "detail": e.detail} for e in req.events],
    }


def list_customer_orders(session: Session, customer_id: str) -> list[dict[str, Any]]:
    customer = _load_customer(session, customer_id)
    now = datetime.now(timezone.utc)
    out = []
    for o in customer.orders:
        ctx = order_context(o, now)
        out.append({"id": o.id, "status": o.status, "ordered_at": _aware(o.ordered_at).isoformat(),
                    "delivered_at": _aware(o.delivered_at).isoformat() if o.delivered_at else None,
                    "days_since_delivery": ctx.days_since_delivery, "total": o.total, "items": ctx.items})
    return out
