# Ekko Studio — source-only copy

Selected source, tests, build manifests and development documentation. Runtime/provider/profile/session data, credentials, top-level `config/`, Git metadata, installed dependencies, generated builds and binary assets are omitted.

## Local development

Requires Node.js 23 or newer. Install from the lockfile, then start development mode:

```bash
npm ci
npm run dev
```

Run tests and build with `npm run test` and `npm run build`. This standalone dev server is separate from the Workbench preview and does not modify it. Model/provider setup is intentionally absent; configure a local test provider only if you want to exercise live chat.
