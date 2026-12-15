"""Export the OpenAPI schema to ``openapi.json`` in the service root.

Usage (from ``services/api``)::

    uv run python scripts/export_openapi.py

The committed ``openapi.json`` is the client-generation source for the
mobile app and dashboard.
"""

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.main import app  # noqa: E402


def main() -> None:
    out = Path(__file__).resolve().parents[1] / "openapi.json"
    out.write_text(json.dumps(app.openapi(), indent=2) + "\n")
    print(f"wrote {out}")


if __name__ == "__main__":
    main()
