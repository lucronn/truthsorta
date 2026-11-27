# Reviews before readers arrive

The runner discovers recent Trump posts and queues missing reviews before anyone
opens them. It uses the existing API workers and the same saved reviews as the
reader. Completed reviews are reused; it never invokes a regrade, source refresh
or provider directly. Existing Mercury/Google settings and quotas stay in force.

From the project directory on this Mac:

```zsh
./scripts/warm-reviews.zsh start
./scripts/warm-reviews.zsh status
./scripts/warm-reviews.zsh stop
```

`start` installs a user launch agent, independent of the terminal, that resumes at
login. `stop` unloads it and removes its login registration; cached results and
the checkpoint remain. Already accepted API work can finish after stopping the
runner. `restart` applies changed options. `once` performs one bounded cycle;
`run` stays in the foreground for another service manager. Only one process can
own a checkpoint. Do not run `once` while the service owns that checkpoint.

The default target is **http://127.0.0.1:18787**. The API must be running (the
existing `python3 scripts/preview.py start` starts the local preview). The runner
waits safely when the API is unavailable. It does not restart the API or deploy
anything. The Mac must be awake; this user service resumes at login after reboot.

## Work bounds and scheduling

- Newest **100 posts**, configurable with `--posts 1..1000`.
- Earliest **100 comments per post**, using the candidate endpoint's existing
  routine-reply exclusion. This is a bounded sample, not every comment in a thread.
- At most **64 active reviews**, configurable with `--max-pending 1..100`.
  Deferred capacity waits do not consume those slots; posts are submitted first.
  Existing API workers retain their own batch size, concurrency and quotas.
- Latest feed every five minutes; one due thread per cycle. A full 100-comment
  sample refreshes daily; a smaller complete thread after 15 minutes. Partial
  fetches retry with increasing delays up to one hour and remain labeled partial.
  Feed pages request 20 raw statuses to match Truth's current page cap, then
  continue through its cursor until the configured Trump-post window is filled.
- Review status is polled every ten seconds or after the server's cooldown.
  Provider quota/rate waits affect only their items and are checked at intervals
  of 10–60 seconds. Discovery and unrelated reviews continue. Other transient
  review failures have at most three runner submission cycles, in addition to
  the API's own bounded internal retries. Changed content/unknown IDs and exhausted
  retries stay blocked for operator review; there is no automatic forced refresh.

Known local post IDs bootstrap discovery for the default local API when it is
not relaying elsewhere. Thread candidates still come from the API to establish
the earliest-100 sample. Feed and candidate ingestion register canonical inputs;
read-only `/reviews/lookup` always precedes `/reviews/batch`. A restart after a
submission recovers the accepted queue job or completed review through lookup.

Oldest-comment pages can use numeric `offset` cursors rather than `max_id`.
Ingestion accepts either cursor, keeps the original endpoint/sort and stops on
malformed, repeated or backward offsets. Earlier partial samples remain marked
partial until a scheduled retry successfully fills or exhausts the sample.

## Status and persistence

`status` reports discovered posts, fetched/complete/partial samples, routine replies
skipped, review counts (`done`, `pending`, `deferred`, `ready`, `error`, `blocked`),
API/feed errors, heartbeat age and next feed time. Counts describe the current
window plus any older accepted jobs still being monitored. `done` means a saved
assessment is available; `deferred` means the API is waiting for free capacity;
`error` means waiting to retry; `blocked` needs attention. The legacy `pause_until`
field remains zero; API transport cooldowns are tracked separately.
Unix timestamps are used for scheduled times. A running service with an old
heartbeat may still be waiting for a source request (timeout 90 seconds).

Ignored `data/warm-runner/state.json` stores IDs, counts, timestamps and fixed
error codes only. Atomic writes and a process lock protect it; the directory is
0700 and files 0600. Launch configuration is
`~/Library/LaunchAgents/local.truthsorta.warm-reviews.plist`; no keys are copied
into it. The existing API keeps all Truth/model credentials and saved results.

Use `--api https://your-api.example --state-dir /private/path/to/another-runner`
to target a different cache explicitly. Checkpoints reject API-origin changes.
Only one managed launch agent exists on this Mac; use `restart` to change its
options, and pass the same options to `status`. Plain HTTP is accepted only for
loopback. Redirects, URL credentials and query-string secrets are rejected.

**Local warming benefits the local reader.** Production/Kali have their own
cache; this service does not deploy or warm those unless explicitly targeted.
Warming removes review-generation wait for completed items. Feed/comment
ingestion and image downloads can still take time. A provider response lost
before the API commits it can require retrying that uncommitted work; this is
not a guarantee of exactly-once billing.
