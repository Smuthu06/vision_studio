#!/usr/bin/env bash
# Full regression on Linux; same as `python e2e/run_all.py` (which also runs on Windows).
exec python3 "$(dirname "$0")/run_all.py" "$@"
