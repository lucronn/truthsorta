# Verification

Validated locally on 2026-11-26.

- `.venv/bin/python -m pytest -q`: 167 passed. Network access is blocked by the test fixture. Existing Starlette/httpx deprecation warning remains.
- `bun run --cwd web test` with the installed Chromium executable: 18 passed across desktop and mobile. API requests use labeled fixtures; no Truth or model requests.
- `bun run --cwd web build`: passed TypeScript checks and Vite production build.
- `openspec validate factor-factuality-into-harm --strict`: passed.
- Compared paid review key, paid harm key, and provider response schema against the pre-change snapshot: all unchanged.
- Cache regressions cover backfill from existing component scores, version changes without new model work, process restart reuse, concurrency, failed refresh preservation, and transient flags.
- Inspected desktop hover and mobile detail screenshots: component equation, explanation, and combined meter are visible without horizontal overflow. Browser tests also cover citations, contributing claims, provisional scores, and failed refresh consistency.
- Restarted only the existing local preview API on `127.0.0.1:18787`; health and new OpenAPI fields respond. Reader preview on `127.0.0.1:5173` responds.
- No production deployment, Kali service/tunnel changes, credential edits, Truth requests, or paid model calls were made for this change.

The weights are an explicit application scoring policy, not a statistical calibration. Existing evidence retains its original check date until the user requests a source refresh.
