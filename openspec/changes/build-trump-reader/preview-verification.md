# Local preview restoration — 2026-11-26

The browser preview at 127.0.0.1:5173 and its API at 127.0.0.1:18787 had no listening processes. The public Vercel API root and health endpoint still returned HTTP 200. Restored only the two local preview services under the current login session's launchd supervisor.

Verification for task 3.5:

- Preview root, direct API health, proxied API health and proxied OpenAPI returned HTTP 200. The API includes `/feed`, `/review` and `/posts/{status_id}/review-candidates`.
- A bounded feed request returned seven actual Trump posts from the first upstream page. Browser checks reused this captured response and intercepted review requests, avoiding new model work and repeated upstream retrieval.
- Desktop (1440×1080) and mobile (390×844) rendered all seven posts with no page exceptions or horizontal overflow. Screenshots are in ignored `data/preview/`.
- Repeating `start` preserved both running process IDs. Terminating each managed process triggered automatic launchd recovery; health and proxy checks passed afterward.
- `restart`, `stop`, `start` and `status` were exercised. A port-conflict check preserved an unrelated temporary listener and refused to start either job. Port preflight permits recently closed connections in TIME_WAIT while still rejecting active listeners.
- A later independent command confirmed both managed services and the API proxy remained ready. The pre-existing port 8787 process remained PID 93312 throughout.
- Python syntax compilation and strict OpenSpec validation passed. No application scoring/frontend logic changed, so the previously completed application suites were not rerun for this process-management fix.

The jobs are session-local, not installed for automatic login startup. Run `python3 scripts/preview.py start` after logout or reboot. Production, Kali, tunnels, credentials and the persistent score cache were not changed.
