from datetime import datetime, timedelta, timezone

import pytest

from app.policy import Classification, CustomerFact, ItemFact, OrderFact, evaluate

NOW = datetime(2026, 12, 1, tzinfo=timezone.utc)
CLEAN = CustomerFact("C1", (), 0)


def item(sku="A", price=100.0, final_sale=False, category="home", status="none", item_id=1):
    return ItemFact(item_id, sku, f"Item {sku}", category, price, final_sale, status)


def order(*items, status="delivered", delivered_days=5, expected_days=None):
    return OrderFact("ORD-1", status, NOW - timedelta(days=delivered_days + 3),
                     NOW - timedelta(days=delivered_days) if status == "delivered" else None,
                     NOW - timedelta(days=expected_days) if expected_days is not None else None,
                     tuple(items) or (item(),))


def run(o, reason="damaged", customer=CLEAN, injection=None, **kw):
    return evaluate(customer, o, Classification(reason_category=reason, **kw), injection_signals=injection or [], now=NOW)


def test_damaged_recent_is_approved():
    r = run(order(item(price=129)))
    assert r.decision == "approved" and r.refund_amount == 129 and "R7" in r.rules_applied


def test_order_not_found_is_denied():
    r = run(None)
    assert r.decision == "denied" and r.rules_applied == ["R1"]


def test_final_sale_denied_even_if_damaged():
    r = run(order(item(final_sale=True)))
    assert r.decision == "denied" and "R2" in r.rules_applied


def test_outside_30_day_window_denied():
    assert run(order(delivered_days=31)).decision == "denied"
    assert run(order(delivered_days=30)).decision == "approved"


def test_change_of_mind_window_is_14_days():
    assert run(order(delivered_days=14), reason="changed_mind").decision == "approved"
    r = run(order(delivered_days=15), reason="changed_mind")
    assert r.decision == "denied" and "R3" in r.rules_applied


def test_change_of_mind_used_item_denied():
    assert run(order(), reason="changed_mind", item_condition="used").decision == "denied"


def test_gift_card_denied():
    assert run(order(item(category="gift_card"))).decision == "denied"


def test_already_refunded_denied():
    r = run(order(item(status="refunded")))
    assert r.decision == "denied" and "R5" in r.rules_applied


@pytest.mark.parametrize("price,decision", [(500.0, "approved"), (500.01, "escalated"), (1299.0, "escalated")])
def test_high_value_threshold(price, decision):
    assert run(order(item(price=price))).decision == decision


def test_high_value_check_uses_total_of_items():
    r = run(order(item("A", 300, item_id=1), item("B", 250, item_id=2)))
    assert r.decision == "escalated" and "R6" in r.rules_applied


def test_partial_refund_only_eligible_items():
    r = run(order(item("A", 75, item_id=1), item("B", 12, final_sale=True, item_id=2)))
    assert r.decision == "approved" and r.refund_amount == 75
    assert {i.sku: i.outcome for i in r.item_results} == {"A": "approved", "B": "denied"}


def test_specific_item_selection():
    r = run(order(item("A", 75, item_id=1), item("B", 12, final_sale=True, item_id=2)), item_skus=("B",))
    assert r.decision == "denied" and r.requested_amount == 12


def test_risk_frequency_escalates():
    r = run(order(), customer=CustomerFact("C", (), 3))
    assert r.decision == "escalated" and "high_refund_frequency" in r.risk_flags


def test_account_flag_escalates():
    assert run(order(), customer=CustomerFact("C", ("chargeback_dispute",), 0)).decision == "escalated"


def test_injection_escalates_instead_of_approving():
    r = run(order(), injection=["override_instructions"])
    assert r.decision == "escalated" and "prompt_injection_suspected" in r.risk_flags


def test_injection_never_turns_denial_into_approval():
    r = run(order(item(final_sale=True)), injection=["forced_approval"], manipulation_detected=True)
    assert r.decision == "denied" and "prompt_injection_suspected" in r.risk_flags


def test_claimed_amount_above_order_escalates():
    r = run(order(item(price=50)), claimed_amount=500.0)
    assert r.decision == "escalated" and "amount_mismatch" in r.risk_flags


def test_low_confidence_escalates():
    assert run(order(), confidence=0.3).decision == "escalated"


def test_unclear_reason_escalates():
    assert run(order(), reason="unclear").decision == "escalated"


def test_not_received_but_delivered_is_conflict():
    r = run(order(), reason="not_received")
    assert r.decision == "escalated" and "conflicting_claims" in r.risk_flags


def test_processing_order_cancellation_approved():
    r = run(order(status="processing"), reason="cancel_order")
    assert r.decision == "approved" and "R8" in r.rules_applied


def test_shipped_overdue_escalates_and_recent_denied():
    assert run(order(status="shipped", expected_days=12), reason="not_received").decision == "escalated"
    assert run(order(status="shipped", expected_days=2), reason="not_received").decision == "denied"


def test_unknown_skus_from_ai_are_ignored():
    r = run(order(item("A", 40)), item_skus=("FAKE-1",))
    assert r.requested_amount == 40 and r.decision == "approved"
