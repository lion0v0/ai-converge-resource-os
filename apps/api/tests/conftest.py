from __future__ import annotations

import os
import sys
from pathlib import Path


API_ROOT = Path(__file__).resolve().parents[1]
if str(API_ROOT) not in sys.path:
    sys.path.insert(0, str(API_ROOT))

PROJECT_ROOT = API_ROOT.parents[1]
TEST_DB = PROJECT_ROOT / "data" / "test-resource-os.sqlite3"
os.environ["RESOURCE_OS_DB_PATH"] = str(TEST_DB)

for suffix in ("", "-wal", "-shm"):
    path = Path(f"{TEST_DB}{suffix}")
    if path.exists():
        path.unlink()
