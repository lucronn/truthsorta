# TruthSorta production release

The public reader and API share https://truth-trump-feed.vercel.app. Vercel serves
the reader's generated `public/` files through the CDN and forwards API routes to
its Python facade. The facade uses the existing `TRUTH_RELAY_BASE` tunnel to Kali.
Truth credentials and model keys remain server-side.

## Prepare and deploy

```zsh
./scripts/build-release.zsh
vercel deploy --prod --yes
```

The build pins the reader's API base to `/`, so `/feed`, `/rankings`, `/reviews/*`
and the other existing API URLs remain valid. `/` serves `index.html`; filesystem
assets take priority before the API fallback. Generated assets are ignored by
Git but included in the explicit Vercel upload rules. Build the release before
every deployment. `.env`, databases, source captures and frontend dependencies
are excluded from the Vercel upload.

Deploy relay code with an allowlist or excludes that preserve `.env`, `.venv`,
`data/`, and SQLite files. Install Python dependencies into its existing venv.
Preserve Truth/cron credentials and the running tunnel. Configure the selected
review provider from existing working server keys; never put keys in the reader.

On Kali, after stopping any older process that owns port 8787:

```zsh
./scripts/install-relay-services.zsh
systemctl --user status truthsorta-api truthsorta-warmer
```

The API and warmer run as user services; lingering keeps them running outside an
SSH login and after reboot. The existing temporary Cloudflare tunnel is preserved
during a code release. Its lifecycle is separate; a reboot still requires its
documented restart/URL-refresh procedure until a named tunnel is configured.
Do not run the legacy relay helper while the managed API owns port 8787.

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

Verify `/` is HTML, built JS/CSS load, `/health` reports configured reviews,
`/rankings` and saved-review lookups work, and real passage pills open their own
details on desktop/mobile. Confirm both relay services remain active and the
warmer checkpoint advances. Keep the release URL and the previous Vercel
deployment URL in the release record.

If the rollout fails, promote the previous Vercel deployment and restore the
previous relay code directory or archive, then restart only the API. Preserve the
live database and `.env`; cache imports are additive and should not be undone by
overwriting a newer database with a stale snapshot. Stop `truthsorta-warmer` to
pause new background submissions; accepted API jobs may finish.
