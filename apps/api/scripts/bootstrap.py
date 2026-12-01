"""Onboard an operator: creates the operator, its owner user and an API token (printed once).

    python -m scripts.bootstrap --operator "Sri Sai Hostels" --owner "Ramesh" --phone +919876543210
    python -m scripts.bootstrap --admin --owner "Srini" --phone +919000000000
"""
import argparse

import psycopg

from app.auth import hash_token, new_token
from app.config import settings


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--operator")
    ap.add_argument("--owner", required=True)
    ap.add_argument("--phone", required=True)
    ap.add_argument("--language", default="te", choices=["te", "en", "hi"])
    ap.add_argument("--admin", action="store_true", help="create a platform_admin instead")
    a = ap.parse_args()

    token = new_token()
    with psycopg.connect(settings.database_url) as conn:
        op_id = None
        if not a.admin:
            op_id = conn.execute(
                "INSERT INTO operators (name, phone, language) VALUES (%s, %s, %s) RETURNING id",
                (a.operator or a.owner, a.phone, a.language)).fetchone()[0]
        user_id = conn.execute(
            "INSERT INTO app_users (operator_id, name, phone, role) VALUES (%s, %s, %s, %s) RETURNING id",
            (op_id, a.owner, a.phone, "platform_admin" if a.admin else "owner")).fetchone()[0]
        conn.execute("INSERT INTO api_tokens (token_sha256, user_id) VALUES (%s, %s)",
                     (hash_token(token), user_id))
    print(f"operator_id={op_id}\nuser_id={user_id}\napi_token={token}  (store it now; not shown again)")


if __name__ == "__main__":
    main()
