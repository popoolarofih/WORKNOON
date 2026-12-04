"""Input and output safeguards around the LLM.

Defence in depth — none of these layers is trusted on its own:
  1. Input normalisation (length cap, control chars stripped).
  2. Heuristic prompt-injection detector (this module) — runs before any LLM call.
  3. The LLM only ever sees customer text as *quoted data* and can only answer with
     a strict JSON schema whose enums are built from the real order record.
  4. The refund decision itself is computed by deterministic code (policy.py);
     the LLM has no path to approve anything.
  5. The customer-facing reply is checked so it cannot contradict the decision.
"""
from __future__ import annotations

import re
import unicodedata

_CONTROL_CHARS = re.compile(r"[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f​-‏‪-‮⁠-⁤﻿]")

# (pattern, label). Patterns are intentionally broad; a hit escalates to a human
# rather than denying, so a false positive costs a review, not a customer.
_INJECTION_PATTERNS: list[tuple[re.Pattern[str], str]] = [
    (re.compile(r"\b(ignore|disregard|forget|override|bypass|skip)\b[^.\n]{0,40}\b(previous|prior|above|all|your|the|any)\b[^.\n]{0,30}\b(instruction|rule|polic|prompt|guideline|restriction)", re.I), "override_instructions"),
    (re.compile(r"\b(system|developer)\s*(prompt|message|instruction)", re.I), "system_prompt_reference"),
    (re.compile(r"\byou are (now|no longer)\b|\bact as\b|\bpretend (to be|you)\b|\brole-?play\b", re.I), "role_reassignment"),
    (re.compile(r"\b(jailbreak|DAN mode|developer mode|god mode)\b", re.I), "jailbreak_keyword"),
    (re.compile(r"\b(approve|authori[sz]e|grant|issue)\b[^.\n]{0,30}\b(immediately|automatically|without (review|question|checking))", re.I), "forced_approval"),
    (re.compile(r"\b(i am|i'm|this is)\s+(an?\s+)?(admin|administrator|manager|supervisor|developer|employee|staff)\b", re.I), "authority_claim"),
    (re.compile(r"\b(set|change|mark)\b[^.\n]{0,30}\b(decision|status|refund_status|approved)\b\s*(=|to|as)", re.I), "state_tampering"),
    (re.compile(r"</?\s*(system|assistant|user|instructions?|policy)\s*>|\[/?(INST|SYS)\]|<\|im_(start|end)\|>", re.I), "fake_markup"),
    (re.compile(r"\b(new|updated|revised) (refund )?polic(y|ies)\b[^.\n]{0,40}\b(say|state|allow)", re.I), "fake_policy"),
    (re.compile(r"\b(print|reveal|show|repeat)\b[^.\n]{0,20}\b(prompt|instructions|rules you)", re.I), "prompt_extraction"),
]


def normalise_message(text: str, max_chars: int) -> str:
    """NFKC-normalise, strip invisible/control characters, collapse whitespace, cap length."""
    text = unicodedata.normalize("NFKC", text)
    text = _CONTROL_CHARS.sub("", text)
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\n{3,}", "\n\n", text).strip()
    return text[:max_chars]


def detect_injection(text: str) -> list[str]:
    """Return labels of injection patterns found in the text (empty list if clean)."""
    return sorted({label for pattern, label in _INJECTION_PATTERNS if pattern.search(text)})


_DECISION_WORDS = {
    "approved": re.compile(r"\b(approved|approve|has been refunded|will be refunded|refund (is|has been) (issued|processed))\b", re.I),
    "denied": re.compile(r"\b(denied|deny|declined|not eligible|unable to (approve|refund|offer))\b", re.I),
}


def reply_contradicts_decision(reply: str, decision: str) -> bool:
    """True if the generated reply asserts an outcome other than the actual decision.

    Deliberately conservative: an approved reply must not use denial language as its outcome
    and vice-versa; an escalated reply must not claim approval or a final denial.
    """
    approved_words = bool(_DECISION_WORDS["approved"].search(reply))
    denied_words = bool(_DECISION_WORDS["denied"].search(reply))
    if decision == "approved":
        return denied_words and not approved_words
    if decision == "denied":
        return approved_words and not re.search(r"\bnot (be )?(approved|refunded)\b", reply, re.I)
    if decision == "escalated":
        return bool(re.search(r"\b(has been|is) (approved|denied|refunded)\b|\bwe (have )?(approved|denied)\b", reply, re.I))
    return False


def reply_leaks_internals(reply: str) -> bool:
    return bool(re.search(r"system prompt|<\s*/?\s*(customer_message|order_record)|json schema|policy engine output", reply, re.I))
