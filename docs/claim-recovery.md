# Saved public claim recovery

This worker revisits saved public Trump-post claims that the reader currently
counts as unverifiable. It scans saved review records, not the Truth feed. Each
pass groups eligible claims by post and submits up to the configured post limit.
A separate SQLite ledger in the state directory tracks each stable claim identity,
including retries, so restarting does not repeat finished paid research. New
eligible claims are discovered by later passes. The global regrade service is
not required.

Install the `deploy/systemd/truthsorta-claim-recovery.service` and `.timer` files
in `~/.config/systemd/user/` on the relay. The units assume the checkout is
`~/truth-trump-feed`; adjust the paths if it is elsewhere. They do not start or
enable themselves. The operator can reload systemd and enable the timer after
reviewing the configuration. The timer runs at most 25 posts per pass with four
workers, and schedules another pass five minutes after the preceding one ends.
The scheduler uses a lock in the state directory, so two runs sharing it cannot
execute together.

```sh
systemctl --user daemon-reload
systemctl --user enable --now truthsorta-claim-recovery.timer
systemctl --user list-timers truthsorta-claim-recovery.timer
systemctl --user status truthsorta-claim-recovery.service
journalctl --user -u truthsorta-claim-recovery.service -n 50
```

The CLI prints aggregate states, outcome and retry event counts, usage, and
before/after eligible scope sizes, plus the number of active posts. Queued work
remains pending and does not count as an attempt until a worker starts it.
Usage counts cover final-editor calls only;
they do not include Terra research calls. `status` can run while a pass is active.
`audit` refreshes the current eligible scope without running research; it shares
the run lock. Add `--verbose-scope` to include post IDs in the scope output.
Use repeated `--post ID` with `run` or `audit` to restrict the scanned cohort.

```sh
.venv/bin/python -m app.claim_recovery_run status --state-dir data/claim-recovery
.venv/bin/python -m app.claim_recovery_run audit --state-dir data/claim-recovery --post POST_ID --verbose-scope
.venv/bin/python -m app.claim_recovery_run run --state-dir data/claim-recovery --post POST_ID --limit 1
```

Provider errors and rate limits remain retries, never factual findings. Retries
use durable exponential cooldowns (up to an hour, or longer when the provider
requests it) with no lifetime attempt limit. Interrupted in-flight work is
requeued with a cooldown; a committed change that is no longer eligible is not
submitted again. A 14-minute per-card work budget fits inside the 15-minute
review-cache lease. The service's two-hour timeout bounds an individual pass.
The next pass may resume any remaining eligible work.

For explicitly new evidence, provide a JSONL file of `EvidenceDocument` objects
and use `--revisit`. This unions the seed documents with previously retained evidence and retries only
still eligible `no_documents` and `insufficient_record` outcomes when their
source URLs or content have changed; repeating the same evidence is a no-op; it does not reopen
successful or other adjudicated claims. Validated seed documents are retained
privately in the state directory for subsequent retries. A dated, unambiguous
U.S. general-election outcome prediction may be requeued once after the election;
conditional promises and ambiguous dates are excluded. Run this manually while
the timer is idle, or pause the timer first if needed.

```sh
.venv/bin/python -m app.claim_recovery_run run --state-dir data/claim-recovery --revisit --seeds /private/path/evidence.jsonl
```

To stop future passes, disable the timer; stopping the service interrupts its
current pass. Preserve the state directory and review cache through deployments
and rollbacks. Do not delete either to clear provider backpressure: retry times
and completed-work identities are needed to prevent unnecessary repeated calls.
