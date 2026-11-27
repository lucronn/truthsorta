# Verification

## Current release: three free vision services

- Route order: Google → OpenRouter free vision → Groq `qwen/qwen3.8-27b` for eligible inputs. Mercury retains the text review route.
- The existing primary Google session opened Groq's Personal organization / Default Project. Its billing page showed **Free**, **$0**, **Current Plan**. No billing upgrade was made. A dedicated TruthSorta API key was added; existing keys were unchanged and no credential values are included in source, evidence or public responses.
- Backend: 380 tests passed locally and on the Kali relay, including third-service fallback, atomic token reservations, restart recovery, cache transfer, full-input eligibility, schema/evidence/image validation and waking queued reviews when a service becomes available.
- Reader source is unchanged from the preceding release with 74 passing desktop/mobile cases. The current Vercel build and strict OpenSpec validation passed.
- Relay release: `third-free-20261127T160838Z`, with code, SQLite and runner checkpoint backups under `data/releases/` on the relay.
- All 2,343 pre-existing result rows matched their pre-deployment fingerprints. Existing credential values, provider usage and cooldowns were retained. Token accounting uses additive tables compatible with the prior code.
- A queued image post (`117660716526739941`) completed through Groq. A public read returned `provider=groq_free`, `model=qwen/qwen3.8-27b`, `images_included=1`, `images_assessed=true`, and `cached=true`. Its result correctly reported `no_verifiable_claim`; no source verification was invented.
- The health endpoint lists all three configured vision services. The warmer continues processing and defers quota waits per item.
- Current Vercel deployment: `dpl_BFCYad74bHWhQpkz1s7sd3RTCGW9`, staged, checked and promoted to https://truthsorta.com. Deployment URL: https://truth-trump-feed-7zghm8i7v-curtt.vercel.app.
- Existing review PR: https://github.com/lucronn/pentest/pull/2. Third-service implementation commit: `d3a52da4746e6f44b5520a261d5f848561de8dfa`. The push and PR description update were verified; the PR is open, non-draft and unmerged. Public health and the unchanged reader asset were also verified after promotion.

## Limits and rollback

Groq must remain on the verified Free organization. Its route supports at most three images and enforces conservative request/token ceilings; long inputs that cannot fit intact wait for a compatible service. Existing saved reviews are not reprocessed. Free capacity remains finite, and quota waits can continue after all eligible services are exhausted.

The relay's `before/code.tar.gz` can restore prior files after stopping the warmer and API; then restart the existing services. Retain the current database to preserve newly completed reviews. The added Groq settings are ignored by the prior code. Restore a database snapshot only as a separate deliberate recovery operation. Previous Vercel deployment: `truth-trump-feed-f8gascie8-curtt.vercel.app`.

The initial two-service rollout also recovered 63 legacy quota/rate failures and completed all three then-blocked posts. Those results remain saved. The existing unrelated Vercel preview and automated-review licensing limitations remain documented in the PR; no automated review completion is claimed.
