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

## 邮件翻译

默认顺序：Google 免费接口 → MyMemory → 已配置的 AI 模型。可选备用服务通过环境变量启用，不需要数据库配置：

```bash
export AZURE_TRANSLATOR_KEY="..."          # Azure Translator F0
export AZURE_TRANSLATOR_REGION="..."       # 资源所在区域
export DEEPL_API_KEY=":fx..."              # DeepL API Free
export MYMEMORY_EMAIL="you@example.com"    # 可选，提高 MyMemory 日额度
```

翻译额度与冷却状态记录在每个工作区的 `translation_usage` / `translation_provider_state` 表中，不保存邮件正文或密钥。未配置 Azure/DeepL 时只走 Google、MyMemory 和 AI。
