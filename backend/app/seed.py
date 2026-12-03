"""Loads the synthetic CRM dataset into the database (idempotent)."""
from __future__ import annotations

import json
import logging
from datetime import datetime, timedelta, timezone
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.orm import Session

from .db import Base, Customer, Order, OrderItem

log = logging.getLogger(__name__)


def _ago(now: datetime, days: int | None) -> datetime | None:
    return None if days is None else now - timedelta(days=days)


def seed(session: Session, seed_path: Path, *, now: datetime | None = None, force: bool = False) -> int:
    """Insert seed data. Returns number of customers inserted (0 if already seeded)."""
    Base.metadata.create_all(session.get_bind())
    if not force and session.scalar(select(Customer.id).limit(1)):
        return 0
    now = now or datetime.now(timezone.utc)
    data = json.loads(seed_path.read_text())
    for c in data["customers"]:
        customer = Customer(
            id=c["id"], name=c["name"], email=c["email"], tier=c["tier"],
            member_since=_ago(now, c["member_since_days_ago"]),
            account_flags=c["account_flags"], prior_refunds_90d=c["prior_refunds_90d"],
            scenario=c.get("scenario", ""),
        )
        session.add(customer)
        for o in c["orders"]:
            order = Order(
                id=o["id"], customer_id=c["id"], status=o["status"],
                ordered_at=_ago(now, o["ordered_days_ago"]),
                delivered_at=_ago(now, o.get("delivered_days_ago")),
                expected_delivery_at=_ago(now, o.get("expected_delivery_days_ago")),
            )
            session.add(order)
            for it in o["items"]:
                session.add(OrderItem(
                    order_id=o["id"], sku=it["sku"], name=it["name"], category=it["category"],
                    price=it["price"], qty=it["qty"], final_sale=it["final_sale"],
                    refund_status="refunded" if it.get("refunded") else "none",
                ))
    session.commit()
    log.info("Seeded %d customers", len(data["customers"]))
    return len(data["customers"])
