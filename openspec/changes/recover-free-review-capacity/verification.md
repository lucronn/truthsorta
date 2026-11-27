# Verification

- Backend: 356 tests passed locally and on the Kali relay. The first unrestricted relay discovery also collected the temporary release staging copies; hiding that staging directory and explicitly running `python -m pytest tests -q` passed all 356 tests.
- Reader: all 74 desktop/mobile Playwright cases passed, including item-specific capacity waits, bounded polling and completion without resubmission.
- Production build and strict OpenSpec validation passed.
- Relay release: `capacity-20261127T155310Z`, with code, SQLite and runner checkpoint backups under `data/releases/` on the relay.
- All 1,727 pre-existing result rows matched their pre-deployment fingerprints. Credentials were unchanged; provider counters and cooldowns were retained.
- Workers recovered 63 terminal quota/rate failures. All three affected posts completed through `nvidia/nemotron-3.5-super-vl:free`; comment recovery continued afterward. This does not promise that every comment can finish before daily free capacity runs out.
- The prewarming runner resumed without a global quota pause. Image and evidence validation remained enabled for fallback results.
- Vercel deployment `dpl_BL1h8pGaDatdKGRFkqfvz7RDcn7M` was staged, checked, and promoted to https://truthsorta.com. Deployment URL: https://truth-trump-feed-f8gascie8-curtt.vercel.app.
- Live browser verification loaded ten posts and the review dialog with no JavaScript errors or horizontal overflow at 1440, 390 and 320 pixels.
- Existing review PR: https://github.com/lucronn/pentest/pull/2. Implementation commit `e6c3ec18653f92bf831e8b38dbb0f0238d0eeeb2` was pushed to the existing open, non-draft PR and its description was updated. The PR remains unmerged; existing automated-review licensing and unrelated Vercel-preview limitations remain documented there.

## Operational limits and rollback

OpenRouter vision fallback uses the existing key and zero price ceilings, with a local maximum of 50 calls/day shared across its models. The Google limit was not increased. Exhaustion of both services produces a durable pending state until capacity returns; saved reviews remain available.

The relay's `before/code.tar.gz` can restore the previous changed files after stopping the warmer and API services; then restart the existing services. Retain the current database to keep newly completed reviews. Restore a database snapshot only as a separate deliberate recovery operation. Previous Vercel deployment: `truth-trump-feed-fznps77yz-curtt.vercel.app`.
