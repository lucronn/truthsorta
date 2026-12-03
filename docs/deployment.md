# TruthSorta production release

The public reader and API share https://truthsorta.com. Cloudflare provides DNS
and HTTPS for the apex and `www`. Both hostnames route through the
`truthsorta-kali` tunnel to FastAPI on `127.0.0.1:8787` on Kali. FastAPI serves
the built reader and the API. Kali also holds the review database and credentials.
The domain registration stays at Spaceship.

## Prepare and deploy

```zsh
./scripts/build-release.zsh
```

The build pins the reader's API base to `/`, so `/feed`, `/rankings`, `/reviews/*`
and the other existing API URLs remain valid. Copy the generated `public/`
directory to a versioned release directory on Kali. Set `TRUTH_READER_DIR` to
that absolute path in the existing `truthsorta-api` systemd drop-in. The warmer
requires the API, so an ordinary systemd restart also restarts the warmer. For
an API-only release or rollback, run these commands on Kali:

```zsh
systemctl --user daemon-reload
systemctl --user --job-mode=ignore-requirements restart truthsorta-api.service
```

Keep the last working reader directory for rollback.

Deploy relay code with an allowlist or excludes that preserve `.env`, `.venv`,
`data/`, and SQLite files. Install Python dependencies into its existing venv.
Preserve Truth/cron credentials and the running tunnel. Configure the selected
review provider from existing working server keys; never put keys in the reader.

On Kali, check the managed origin and the tunnel after a release or reboot:

```zsh
systemctl --user is-active truthsorta-api truthsorta-warmer truthsorta-cloudflared
```

The API, warmer, and named tunnel run as user services. Lingering starts them
at boot and keeps them running outside an SSH login. The tunnel can continue
running while the API is restarted.

`truthsorta-resignin.timer` preserves the daily 08:00 UTC session refresh. It
calls the local API using the server's existing `CRON_SECRET`.

## Preserve completed work

Use SQLite's backup API to take consistent snapshots before deployment. To import
a local snapshot into the relay without replacing destination results:

```zsh
.venv/bin/python -m app.cache_transfer /private/path/review-snapshot.sqlite3
```

This inserts missing completed results, compatible observed identities, saved
review bindings and display metadata. Existing rows win every conflict. It carries
shared-key quota history/cooldowns but excludes live jobs, leases and failed work.
Keep a fingerprint baseline and verify old result payloads, generations and
completion times afterward. Once production warming is confirmed, stop the Mac's
warmer to avoid redundant background ingestion.

## Verify and roll back

Verify HTTPS on both hostnames. Check that `/` serves HTML, built JS/CSS load,
`/health` reports configured reviews, `/rankings` and saved-review lookups work,
and real passage pills open their details on desktop and mobile. Confirm all
three services remain active and the warmer checkpoint advances.

For a rollback, point `TRUTH_READER_DIR` at the prior release, restore the prior
API code if it changed, reload user services, and restart the API. Keep the live
database and `.env` on Kali. Stop `truthsorta-warmer` to pause new background
submissions. Accepted API jobs may finish.
