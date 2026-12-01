"""Write the OpenAPI spec to apps/api/openapi.json without starting a server or touching the DB.
packages/api-client is generated from this file (pnpm gen:api); CI fails if either is stale."""
import json
from pathlib import Path

from app.main import app

OUT = Path(__file__).resolve().parent.parent / "openapi.json"

if __name__ == "__main__":
    OUT.write_text(json.dumps(app.openapi(), indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"wrote {OUT}")
