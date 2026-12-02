"""Time one argon2id hash with the configured parameters, to tune ARGON2_* on the API box.

Run on the production machine:  python -m scripts.tune_argon2
Aim for ~100-250 ms per hash: raise ARGON2_TIME_COST (or ARGON2_MEMORY_KIB) if faster, lower if slower.
Existing hashes are upgraded automatically at each person's next login."""
import statistics
import time

from app.config import settings
from app.security import passwords


def main() -> None:
    times = []
    for _ in range(5):
        start = time.perf_counter()
        passwords.hash_password("tuning sample password")
        times.append((time.perf_counter() - start) * 1000)
    print(f"argon2id t={settings.argon2_time_cost} m={settings.argon2_memory_kib} KiB "
          f"p={settings.argon2_parallelism}: median {statistics.median(times):.0f} ms per hash (target 100-250)")


if __name__ == "__main__":
    main()
