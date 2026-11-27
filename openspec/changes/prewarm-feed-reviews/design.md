# Design

## Context

See proposal.md. `/feed` and `/posts/{id}/review-candidates` register canonical inputs. `/reviews/lookup` reads saved results and `/reviews/batch` submits missing IDs into two existing durable workers. Final results, retry fences, provider quotas and duplicate suppression already live in SQLite. The local API uses Mercury with Google fallback and the existing cache.

## Goals / Non-Goals

**Goals:** Warm recent content ahead of readers, resume safely, use existing batching/quotas, expose honest progress and keep automation controllable.

**Non-Goals:** Exhaustive historical scraping, extra scoring workers, changed rubrics/providers, new public endpoints, production deployment or a guarantee of instantaneous upstream feed retrieval.

## Decisions

- A standalone Python module talks to the existing API over HTTP/1.1. It never sends Truth/model credentials in API requests, calls a model directly or changes the API's worker concurrency. A `.zsh` wrapper supplies CLI controls. This avoids coupling a long-lived crawler to public web requests or a Vercel process.
- Use one locked, atomically replaced JSON checkpoint under ignored `data/warm-runner/`, bound to the configured API origin. Store IDs, counts, due times and safe error codes, not copied review bodies or secrets. A process file lock prevents two local instances. The API's existing fences protect accepted work across any runner crash.
- Default to 100 newest posts; bootstrap matching local observed post IDs only for the local API, and page the feed until the window is filled. Poll the latest feed every five minutes. Fetch one due thread per cycle; the candidate API enforces the first-100 bound and routine filter. Full 100-comment samples refresh daily, smaller complete threads after 15 minutes, and failures/partial coverage use increasing cooldowns.
- Live verification found that oldest-comment pagination now supplies a numeric `offset` in its next link. The client previously accepted only `max_id` and stopped after 20 rows. Accept either validated numeric cursor on the same fixed endpoint, preserve the requested sort, reject ambiguous/repeated cursors, and retain partial results on failure. This repairs ingestion needed by the 100-comment window without changing public contracts.
- Poll in groups up to 100. Read status before any submission and queue only missing/retry-eligible IDs, with at most 64 outstanding runner submissions by default. Pause new discovery/submission when provider quota is paused or buffered work is full. Failed reviews get at most three runner submission cycles with increasing delay in addition to the API's existing bounded internal retries. Content changes and unknown identities stay blocked for explicit operator attention.
- A launch agent starts the runner independently of the terminal and resumes at login. It waits safely if the target API is offline; it does not restart/deploy the API itself. Status reports target, coverage, saved/pending/failed counts and next scheduled work. Stop affects the runner only; accepted durable queue work may finish.

## Risks / Trade-offs

- Upstream CF/auth outages → preserve progress, report safe codes, retry with backoff and keep completed results.
- New reviews consume configured quota → bounded pending work and existing server-side quota accounting; no paid fallback or provider-setting changes.
- Recent-window coverage is not all history → expose configured window and actual fetched/reviewed counts. Posts outside it retain their saved API results.
- Feed/comment requests still require upstream ingestion → warm review results remove analysis latency, not every possible feed/network delay.
- Different API deployments have separate caches → bind checkpoints to target and document that a local runner warms the local cache only; production targeting remains an explicit deployment choice.

## Migration Plan

Add the runner and offline tests, create a result-hash baseline, run one bounded cycle against the existing local API, then start the launch agent. Verify queued items become saved and an identical lookup is immediate without changing preexisting results. Keep production/Kali untouched. Stop and remove the launch agent to disable scheduling; cached results remain usable.

## Authorized production rollout

The user subsequently requested deployment and submission for review. Publish the built reader as Vercel CDN assets using the existing API paths on the same origin. Upgrade the Kali relay with code-only synchronization, preserve credentials and its tunnel, back up both SQLite caches, and insert missing completed results/registry records while retaining destination conflicts. Transfer shared-key quota history, never live jobs or leases. Run API and prewarming as user systemd services and stop the Mac warmer after production processing is verified. Submit only this application in a private-repository pull request. Retain rollback copies and verify the actual public deployment before reporting it ready.
