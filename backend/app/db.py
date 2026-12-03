"""Database models (SQLAlchemy 2.0) and session handling."""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Iterator

from sqlalchemy import (
    JSON, Boolean, DateTime, Float, ForeignKey, Integer, String, Text, create_engine, event,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column, relationship, sessionmaker

from .config import settings


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class Base(DeclarativeBase):
    pass


class Customer(Base):
    __tablename__ = "customers"
    id: Mapped[str] = mapped_column(String(16), primary_key=True)
    name: Mapped[str] = mapped_column(String(120))
    email: Mapped[str] = mapped_column(String(200), unique=True)
    tier: Mapped[str] = mapped_column(String(20), default="standard")
    member_since: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    account_flags: Mapped[list[str]] = mapped_column(JSON, default=list)
    prior_refunds_90d: Mapped[int] = mapped_column(Integer, default=0)
    scenario: Mapped[str] = mapped_column(Text, default="")
    orders: Mapped[list["Order"]] = relationship(back_populates="customer", order_by="Order.ordered_at.desc()")


class Order(Base):
    __tablename__ = "orders"
    id: Mapped[str] = mapped_column(String(16), primary_key=True)
    customer_id: Mapped[str] = mapped_column(ForeignKey("customers.id"), index=True)
    status: Mapped[str] = mapped_column(String(20))  # processing | shipped | delivered
    ordered_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    delivered_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    expected_delivery_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    customer: Mapped[Customer] = relationship(back_populates="orders")
    items: Mapped[list["OrderItem"]] = relationship(back_populates="order", order_by="OrderItem.id")

    @property
    def total(self) -> float:
        return round(sum(i.price * i.qty for i in self.items), 2)


class OrderItem(Base):
    __tablename__ = "order_items"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    order_id: Mapped[str] = mapped_column(ForeignKey("orders.id"), index=True)
    sku: Mapped[str] = mapped_column(String(32))
    name: Mapped[str] = mapped_column(String(200))
    category: Mapped[str] = mapped_column(String(40))
    price: Mapped[float] = mapped_column(Float)
    qty: Mapped[int] = mapped_column(Integer, default=1)
    final_sale: Mapped[bool] = mapped_column(Boolean, default=False)
    # none | pending_review | refunded
    refund_status: Mapped[str] = mapped_column(String(20), default="none")
    order: Mapped[Order] = relationship(back_populates="items")

    @property
    def line_total(self) -> float:
        return round(self.price * self.qty, 2)


class RefundRequest(Base):
    __tablename__ = "refund_requests"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, index=True)
    customer_id: Mapped[str] = mapped_column(ForeignKey("customers.id"), index=True)
    order_id: Mapped[str | None] = mapped_column(String(16), nullable=True, index=True)
    message: Mapped[str] = mapped_column(Text)
    # approved | denied | escalated
    decision: Mapped[str] = mapped_column(String(20), index=True)
    # automated | human
    decided_by: Mapped[str] = mapped_column(String(20), default="automated")
    # open (awaiting human) | closed
    status: Mapped[str] = mapped_column(String(20), default="closed", index=True)
    refund_amount: Mapped[float] = mapped_column(Float, default=0.0)
    requested_amount: Mapped[float] = mapped_column(Float, default=0.0)
    reason_category: Mapped[str] = mapped_column(String(40), default="unclear")
    rules_applied: Mapped[list[str]] = mapped_column(JSON, default=list)
    risk_flags: Mapped[list[str]] = mapped_column(JSON, default=list)
    item_results: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    rule_trace: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    ai_analysis: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    customer_reply: Mapped[str] = mapped_column(Text, default="")
    reviewer_note: Mapped[str | None] = mapped_column(Text, nullable=True)
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    customer: Mapped[Customer] = relationship()
    events: Mapped[list["AuditEvent"]] = relationship(back_populates="request", order_by="AuditEvent.id")


class AuditEvent(Base):
    __tablename__ = "audit_events"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    request_id: Mapped[int] = mapped_column(ForeignKey("refund_requests.id"), index=True)
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    actor: Mapped[str] = mapped_column(String(40))  # system | ai | policy_engine | admin
    event: Mapped[str] = mapped_column(String(60))
    detail: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    request: Mapped[RefundRequest] = relationship(back_populates="events")


def make_engine(url: str):
    kwargs: dict[str, Any] = {}
    if url.startswith("sqlite"):
        kwargs["connect_args"] = {"check_same_thread": False}
    engine = create_engine(url, **kwargs)
    if url.startswith("sqlite"):
        @event.listens_for(engine, "connect")
        def _sqlite_pragmas(dbapi_conn, _):  # pragma: no cover - trivial
            cur = dbapi_conn.cursor()
            cur.execute("PRAGMA foreign_keys=ON")
            cur.execute("PRAGMA journal_mode=WAL")
            cur.close()
    return engine


engine = make_engine(settings.database_url)
SessionLocal = sessionmaker(bind=engine, expire_on_commit=False)


def get_session() -> Iterator[Session]:
    session = SessionLocal()
    try:
        yield session
    finally:
        session.close()
