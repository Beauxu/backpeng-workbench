# Personal Workbench — source-only copy

Selected application source, tests and dependency lists only. Databases, encrypted data, credentials, environment/runtime configuration, logs, generated output and binary assets are intentionally omitted.

## Local development

Requires Python 3.10+. From this directory:

```bash
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
export WORKBENCH_HOST=127.0.0.1
export PORT=8080
export WORKBENCH_DATA_DIR="$(mktemp -d "${TMPDIR:-/tmp}/workbench-codex.XXXXXX")"
.venv/bin/python server.py
```

Open `http://127.0.0.1:8080`. Run tests with `python3 -m unittest discover -s tests -v`. This copy has no Git metadata. Do not run `scripts/start-stack.sh` unless OpenList/Ekko and all required runtime paths have been deliberately configured and isolated; it starts additional services.
