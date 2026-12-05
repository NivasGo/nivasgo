"""TOTP_REQUIRED=false: the authenticator step is off for local and QA (development, test, staging) and
production refuses to start with it."""
import pytest
from fastapi.testclient import TestClient

from app.config import Settings, check_startup_settings, settings
from tests.conftest import completed_upload, make_user


def test_production_refuses_totp_off():
    problems = check_startup_settings(Settings(app_env="production", totp_required=False))
    assert "TOTP_REQUIRED must be true in production" in problems
    on = check_startup_settings(Settings(app_env="production", totp_required=True))
    assert "TOTP_REQUIRED must be true in production" not in on


@pytest.mark.parametrize("env", ["development", "test", "staging"])
def test_totp_off_is_allowed_outside_production(env):
    s = Settings(app_env=env, totp_required=False, allow_simulated_payments=env == "staging")
    assert check_startup_settings(s) == []


def test_production_api_does_not_start_with_totp_off(monkeypatch):
    from app.main import app
    monkeypatch.setattr(settings, "app_env", "production")
    monkeypatch.setattr(settings, "totp_required", False)
    with pytest.raises(RuntimeError, match="TOTP_REQUIRED must be true in production"):
        with TestClient(app):
            pass


def test_totp_is_on_by_default():
    assert Settings().totp_required is True


def test_with_totp_off_an_admin_works_without_an_authenticator(client, db, world, girls_pg, monkeypatch):
    admin = make_user(db, "+919800000061", "QA Admin", [("platform_admin", None)])
    doc = client.post(f"/v1/properties/{girls_pg['property']['id']}/compliance-documents",
                      headers=world["owner"]["h"], json={"doc_type": "fire_noc", "doc_number": "F9",
                                                         "issued_on": "2026-01-01",
                                                         "upload_id": completed_upload(db, world["owner"]["id"],
                                                                                       girls_pg["property"]["id"])}).json()
    url = f"/v1/admin/compliance-documents/{doc['id']}/verify"
    me = client.get("/v1/me", headers=admin["h"]).json()
    assert me["mfa"]["qa_off"] is False and me["mfa"]["required"] is True and me["mfa"]["satisfied"] is False
    assert client.post(url, headers=admin["h"]).json()["code"] == "totp_required"

    monkeypatch.setattr(settings, "totp_required", False)
    me = client.get("/v1/me", headers=admin["h"]).json()
    assert me["mfa"]["qa_off"] is True and me["mfa"]["required"] is False and me["mfa"]["satisfied"] is True
    assert client.post(url, headers=admin["h"]).status_code == 200
