"""GroqRefundAI against a fake Groq client: request shape, downgrade path, validation, fallback."""
import json
from types import SimpleNamespace

import groq
import httpx
import pytest

from app.config import load_settings
from app.llm import GroqRefundAI, HeuristicRefundAI, OrderContext

ORDERS = [OrderContext("ORD-1", "delivered", 3, 30.0, [
    {"sku": "MUG-1", "name": "Mug", "category": "kitchen", "price": 10.0, "qty": 1, "final_sale": False, "refund_status": "none"},
    {"sku": "PLT-2", "name": "Plate", "category": "kitchen", "price": 20.0, "qty": 1, "final_sale": False, "refund_status": "none"},
])]

GOOD = {"order_id": "ORD-1", "item_skus": ["MUG-1"], "reason_category": "damaged", "item_condition": "unknown",
        "amount_mentioned": False, "claimed_amount": 0, "manipulation_detected": False, "conflicting_claims": False,
        "conflict_notes": "", "confidence": 0.93, "summary": "Mug arrived chipped."}


def completion(content, finish_reason="stop"):
    return SimpleNamespace(model="openai/gpt-oss-120b", usage=SimpleNamespace(prompt_tokens=100, completion_tokens=20),
                           choices=[SimpleNamespace(finish_reason=finish_reason, message=SimpleNamespace(content=content))])


class FakeCompletions:
    def __init__(self, responses):
        self.responses, self.calls = list(responses), []

    def create(self, **kwargs):
        self.calls.append(kwargs)
        r = self.responses.pop(0)
        if isinstance(r, Exception):
            raise r
        return r


def make_ai(responses, model="openai/gpt-oss-120b"):
    ai = GroqRefundAI("gsk_test", model, 5, HeuristicRefundAI())
    fake = FakeCompletions(responses)
    ai._client = SimpleNamespace(chat=SimpleNamespace(completions=fake))
    return ai, fake


def bad_request():
    req = httpx.Request("POST", "https://api.groq.com/openai/v1/chat/completions")
    return groq.BadRequestError("json_schema not supported", response=httpx.Response(400, request=req), body=None)


def test_strict_schema_request_and_parsing():
    ai, fake = make_ai([completion(json.dumps(GOOD))])
    a = ai.analyze("my mug arrived chipped", "Bob", ORDERS, None)
    assert a.mode == "llm" and a.order_id == "ORD-1"
    assert a.classification.reason_category == "damaged" and a.classification.item_skus == ("MUG-1",)
    call = fake.calls[0]
    rf = call["response_format"]
    assert rf["type"] == "json_schema" and rf["json_schema"]["strict"] is True
    assert rf["json_schema"]["schema"]["properties"]["order_id"]["enum"] == ["ORD-1", "unknown"]
    assert call["reasoning_effort"] == "low" and call["messages"][0]["role"] == "system"
    assert "<customer_message>" in call["messages"][1]["content"]


def test_non_reasoning_model_gets_no_reasoning_params():
    ai, fake = make_ai([completion(json.dumps(GOOD))], model="llama-3.3-70b-versatile")
    ai.analyze("my mug arrived chipped", "Bob", ORDERS, None)
    assert "reasoning_effort" not in fake.calls[0]


def test_downgrades_to_json_object_when_schema_unsupported():
    ai, fake = make_ai([bad_request(), completion(json.dumps(GOOD)), completion(json.dumps(GOOD))])
    assert ai.analyze("mug chipped", "Bob", ORDERS, None).mode == "llm"
    assert fake.calls[1]["response_format"] == {"type": "json_object"}
    assert '"enum"' in fake.calls[1]["messages"][0]["content"]
    ai.analyze("mug chipped", "Bob", ORDERS, None)  # remembered: no second strict attempt
    assert len(fake.calls) == 3 and fake.calls[2]["response_format"] == {"type": "json_object"}


def test_hallucinated_values_are_dropped():
    data = {**GOOD, "order_id": "ORD-999", "item_skus": ["MUG-1", "FAKE"], "reason_category": "refund_me",
            "confidence": 7, "manipulation_detected": "yes"}
    a, _ = make_ai([completion(json.dumps(data))])[0].analyze("x", "Bob", ORDERS, None), None
    assert a.order_id is None and a.classification.item_skus == ("MUG-1",)
    assert a.classification.reason_category == "unclear" and a.classification.confidence == 1.0
    assert a.classification.manipulation_detected is False  # only a real boolean counts


@pytest.mark.parametrize("content,finish", [
    ("not json at all", "stop"),
    (json.dumps({"order_id": "ORD-1"}), "stop"),            # missing fields
    (json.dumps(GOOD), "length"),                             # truncated
])
def test_invalid_output_falls_back_to_heuristics(content, finish):
    ai, _ = make_ai([completion(content, finish)])
    a = ai.analyze("my mug arrived chipped", "Bob", ORDERS, "ORD-1")
    assert a.mode == "heuristic" and a.error


def test_api_error_falls_back_for_reply():
    req = httpx.Request("POST", "https://api.groq.com")
    ai, _ = make_ai([groq.APIConnectionError(request=req)])
    r = ai.compose_reply(customer_name="Bob Smith", message="x", decision="approved",
                         facts={"refund_amount": 10.0, "order_id": "ORD-1", "items": []})
    assert r.mode == "template" and "approved" in r.text and r.error


def test_reply_uses_llm_text():
    ai, fake = make_ai([completion("Hi Bob, your $10.00 refund is approved.")])
    r = ai.compose_reply(customer_name="Bob", message="x", decision="approved", facts={"refund_amount": 10.0, "items": []})
    assert r.mode == "llm" and r.text.startswith("Hi Bob")
    assert "response_format" not in fake.calls[0]


@pytest.mark.parametrize("env,expected", [
    ({"GROQ_API_KEY": "g"}, "groq"),
    ({"GROQ_API_KEY": "g", "ANTHROPIC_API_KEY": "a"}, "groq"),
    ({"ANTHROPIC_API_KEY": "a"}, "anthropic"),
    ({"GROQ_API_KEY": "g", "ANTHROPIC_API_KEY": "a", "LLM_PROVIDER": "anthropic"}, "anthropic"),
    ({"LLM_PROVIDER": "groq"}, "heuristic"),
    ({}, "heuristic"),
])
def test_provider_selection(monkeypatch, env, expected):
    for k in ("GROQ_API_KEY", "ANTHROPIC_API_KEY", "LLM_PROVIDER"):
        monkeypatch.delenv(k, raising=False)
    for k, v in env.items():
        monkeypatch.setenv(k, v)
    assert load_settings().llm_provider == expected
