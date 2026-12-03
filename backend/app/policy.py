"""Deterministic refund policy engine.

This module is the single source of truth for refund outcomes. It is pure (no DB, no
network, no clock unless passed in) so every rule is unit-testable, and it takes the
AI's classification only as *input facts* — the model never chooses the outcome.

Rule IDs map 1:1 to data/refund_policy.md.
"""
from __future__ import annotations

from dataclasses import asdict, dataclass, field
from datetime import datetime
from typing import Literal

Decision = Literal["approved", "denied", "escalated"]

REASON_CATEGORIES = (
    "damaged", "defective", "wrong_item", "not_received", "changed_mind", "cancel_order", "other", "unclear",
)

REFUND_WINDOW_DAYS = 30
CHANGE_OF_MIND_WINDOW_DAYS = 14
HIGH_VALUE_THRESHOLD = 500.00
NOT_RECEIVED_GRACE_DAYS = 5
RISK_REFUND_COUNT = 3
MIN_CONFIDENCE = 0.6
NON_REFUNDABLE_CATEGORIES = {"gift_card"}


@dataclass(frozen=True)
class ItemFact:
    item_id: int
    sku: str
    name: str
    category: str
    line_total: float
    final_sale: bool
    refund_status: str  # none | pending_review | refunded


@dataclass(frozen=True)
class OrderFact:
    id: str
    status: str  # processing | shipped | delivered
    ordered_at: datetime
    delivered_at: datetime | None
    expected_delivery_at: datetime | None
    items: tuple[ItemFact, ...]


@dataclass(frozen=True)
class CustomerFact:
    id: str
    account_flags: tuple[str, ...]
    prior_refunds_90d: int


@dataclass(frozen=True)
class Classification:
    """Structured facts extracted from the customer's free text (by the LLM or heuristics)."""
    reason_category: str
    item_skus: tuple[str, ...] = ()
    claimed_amount: float | None = None
    item_condition: str = "unknown"  # unused | used | unknown
    manipulation_detected: bool = False
    conflicting_claims: bool = False
    conflict_notes: str = ""
    confidence: float = 1.0
    summary: str = ""


@dataclass
class ItemResult:
    sku: str
    name: str
    amount: float
    outcome: Decision
    rule: str
    reason: str


@dataclass
class PolicyResult:
    decision: Decision
    refund_amount: float
    requested_amount: float
    rules_applied: list[str]
    risk_flags: list[str]
    item_results: list[ItemResult]
    trace: list[dict]
    customer_reason: str  # short, customer-safe explanation of the main driver

    def to_dict(self) -> dict:
        d = asdict(self)
        return d


@dataclass
class _Ctx:
    trace: list[dict] = field(default_factory=list)
    rules: list[str] = field(default_factory=list)
    flags: list[str] = field(default_factory=list)

    def log(self, rule: str, outcome: str, detail: str) -> None:
        self.trace.append({"rule": rule, "outcome": outcome, "detail": detail})
        if rule not in self.rules and outcome != "pass":
            self.rules.append(rule)

    def flag(self, name: str) -> None:
        if name not in self.flags:
            self.flags.append(name)


def _days_between(later: datetime, earlier: datetime) -> int:
    return (later - earlier).days


def evaluate(
    customer: CustomerFact,
    order: OrderFact | None,
    cls: Classification,
    *,
    injection_signals: list[str],
    now: datetime,
) -> PolicyResult:
    ctx = _Ctx()
    if injection_signals:
        ctx.flag("prompt_injection_suspected")
        ctx.log("R10", "info", f"Heuristic injection detector matched: {', '.join(injection_signals)}")
    if cls.manipulation_detected:
        ctx.flag("ai_flagged_manipulation")
        ctx.log("R10", "info", "AI analysis flagged an attempt to manipulate the assistant or policy")

    # ---- R1: ownership ---------------------------------------------------------------
    if order is None:
        ctx.log("R1", "deny", "Order not found on this customer's account")
        return PolicyResult("denied", 0.0, 0.0, ctx.rules, ctx.flags, [], ctx.trace,
                            "We couldn't find that order on your account.")
    ctx.log("R1", "pass", f"Order {order.id} belongs to customer {customer.id}")

    order_skus = {i.sku for i in order.items}
    unknown = [s for s in cls.item_skus if s not in order_skus]
    selected = [i for i in order.items if i.sku in cls.item_skus] or list(order.items)
    if unknown:
        ctx.log("R10", "info", f"Ignored item references not in the order: {unknown}")
    requested_amount = round(sum(i.line_total for i in selected), 2)
    ctx.log("scope", "info", f"Items in scope: {[i.sku for i in selected]} (${requested_amount:.2f})")

    results: list[ItemResult] = []

    # ---- R8: orders not yet delivered ------------------------------------------------
    if order.status == "processing":
        for i in selected:
            if i.refund_status != "none":
                results.append(ItemResult(i.sku, i.name, i.line_total, "denied", "R5", "Already refunded or under review"))
            else:
                results.append(ItemResult(i.sku, i.name, i.line_total, "approved", "R8", "Order not shipped yet; cancellation"))
        ctx.log("R8", "approve", "Order is still processing and can be cancelled for a full refund")
    elif order.status == "shipped":
        expected = order.expected_delivery_at
        overdue_days = _days_between(now, expected) if expected else 0
        if expected and overdue_days > NOT_RECEIVED_GRACE_DAYS:
            outcome: Decision = "escalated"
            reason = f"Shipped, expected {overdue_days} days ago; needs carrier investigation"
            ctx.flag("possible_lost_package")
        else:
            outcome = "denied"
            reason = "Shipped and still inside the delivery window"
        for i in selected:
            results.append(ItemResult(i.sku, i.name, i.line_total, outcome, "R8", reason))
        ctx.log("R8", "escalate" if outcome == "escalated" else "deny", reason)
    else:
        days = _days_between(now, order.delivered_at) if order.delivered_at else 0
        ctx.log("R3", "info", f"Delivered {days} day(s) ago")
        for i in selected:
            results.append(_evaluate_delivered_item(i, cls, days, ctx))

    # ---- Escalation overlays (never turn a denial into an approval) -------------------
    to_escalate: list[tuple[str, str]] = []
    if customer.prior_refunds_90d >= RISK_REFUND_COUNT:
        ctx.flag("high_refund_frequency")
        to_escalate.append(("R9", f"{customer.prior_refunds_90d} refunds in the last 90 days"))
    if customer.account_flags:
        ctx.flag("account_risk_flag")
        to_escalate.append(("R9", f"Account flags: {', '.join(customer.account_flags)}"))
    if injection_signals or cls.manipulation_detected:
        to_escalate.append(("R10", "Request attempts to instruct or manipulate the refund assistant"))
    if cls.conflicting_claims:
        ctx.flag("conflicting_claims")
        to_escalate.append(("R10", f"Conflicting claims: {cls.conflict_notes or 'see AI analysis'}"))
    if cls.claimed_amount is not None and cls.claimed_amount > requested_amount + 0.01:
        ctx.flag("amount_mismatch")
        to_escalate.append(("R10", f"Customer claims ${cls.claimed_amount:.2f} but items total ${requested_amount:.2f}"))
    if cls.confidence < MIN_CONFIDENCE:
        ctx.flag("low_confidence")
        to_escalate.append(("R10", f"Classification confidence {cls.confidence:.2f} below {MIN_CONFIDENCE}"))

    if any(r.outcome in ("approved", "escalated") for r in results):
        for rule, why in to_escalate:
            ctx.log(rule, "escalate", why)
        if to_escalate:
            for r in results:
                if r.outcome == "approved":
                    r.outcome, r.rule, r.reason = "escalated", to_escalate[0][0], to_escalate[0][1]
    elif to_escalate:
        for rule, why in to_escalate:
            ctx.log(rule, "info", f"{why} (recorded; request already not approvable)")

    # ---- R6: high value --------------------------------------------------------------
    refundable = round(sum(r.amount for r in results if r.outcome in ("approved", "escalated")), 2)
    if refundable > HIGH_VALUE_THRESHOLD and any(r.outcome == "approved" for r in results):
        ctx.flag("high_value")
        ctx.log("R6", "escalate", f"Refund total ${refundable:.2f} exceeds ${HIGH_VALUE_THRESHOLD:.0f}")
        for r in results:
            if r.outcome == "approved":
                r.outcome, r.rule, r.reason = "escalated", "R6", "High-value refund requires human review"

    for r in results:
        if r.rule not in ctx.rules:
            ctx.rules.append(r.rule)

    if any(r.outcome == "escalated" for r in results):
        decision: Decision = "escalated"
    elif any(r.outcome == "approved" for r in results):
        decision = "approved"
    else:
        decision = "denied"

    driver = next((r for r in results if r.outcome == decision), results[0] if results else None)
    customer_reason = driver.reason if driver else ""
    ctx.log("decision", decision, f"Refundable amount ${refundable:.2f} of ${requested_amount:.2f} requested")
    return PolicyResult(decision, refundable if decision != "denied" else 0.0, requested_amount,
                        ctx.rules, ctx.flags, results, ctx.trace, customer_reason)


def _evaluate_delivered_item(i: ItemFact, cls: Classification, days: int, ctx: _Ctx) -> ItemResult:
    def res(outcome: Decision, rule: str, reason: str) -> ItemResult:
        ctx.log(rule, {"approved": "approve", "denied": "deny", "escalated": "escalate"}[outcome], f"{i.sku}: {reason}")
        return ItemResult(i.sku, i.name, i.line_total, outcome, rule, reason)

    if i.refund_status != "none":
        return res("denied", "R5", f"Item already {i.refund_status.replace('_', ' ')}")
    if i.category in NON_REFUNDABLE_CATEGORIES:
        return res("denied", "R4", "Gift cards are not refundable")
    if i.final_sale:
        return res("denied", "R2", "Final-sale items are not eligible for refunds")

    reason = cls.reason_category
    if reason in ("damaged", "defective", "wrong_item"):
        if days > REFUND_WINDOW_DAYS:
            return res("denied", "R3", f"Delivered {days} days ago; the {REFUND_WINDOW_DAYS}-day window has passed")
        label = {"damaged": "Arrived damaged", "defective": "Defective item", "wrong_item": "Wrong item received"}[reason]
        return res("approved", "R7", f"{label}, within {REFUND_WINDOW_DAYS} days of delivery")
    if reason in ("changed_mind", "cancel_order"):
        if days > CHANGE_OF_MIND_WINDOW_DAYS:
            return res("denied", "R3", f"Change-of-mind returns must be within {CHANGE_OF_MIND_WINDOW_DAYS} days; delivered {days} days ago")
        if cls.item_condition == "used":
            return res("denied", "R3", "Change-of-mind returns must be unused")
        return res("approved", "R3", f"Change of mind within {CHANGE_OF_MIND_WINDOW_DAYS} days, item unused")
    if reason == "not_received":
        ctx.flag("conflicting_claims")
        return res("escalated", "R10", "Customer reports non-delivery but the carrier marked it delivered")
    return res("escalated", "R10", "Reason for the refund could not be determined")
