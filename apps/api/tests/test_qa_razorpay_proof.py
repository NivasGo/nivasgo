"""The QA Razorpay proof only ever runs on QA (staging) with Razorpay TEST keys."""
import pytest

from app.config import settings
from scripts import qa_razorpay_proof as proof


@pytest.mark.parametrize("env, provider, key", [
    ("production", "razorpay", "rzp_test_x"),   # never PROD
    ("development", "razorpay", "rzp_test_x"),  # never a laptop or CI
    ("staging", "simulated", "rzp_test_x"),     # only the real gateway
    ("staging", "razorpay", "rzp_live_x"),      # never live keys
])
def test_refuses_outside_qa_test_mode(monkeypatch, env, provider, key):
    monkeypatch.setattr(settings, "app_env", env)
    monkeypatch.setattr(settings, "payments_provider", provider)
    monkeypatch.setattr(settings, "razorpay_key_id", key)
    with pytest.raises(SystemExit):
        proof.guard()


def test_runs_on_qa_with_test_keys(monkeypatch):
    monkeypatch.setattr(settings, "app_env", "staging")
    monkeypatch.setattr(settings, "payments_provider", "razorpay")
    monkeypatch.setattr(settings, "razorpay_key_id", "rzp_test_x")
    monkeypatch.setattr(settings, "razorpay_key_secret", "s")
    assert proof.guard().name == "razorpay"
