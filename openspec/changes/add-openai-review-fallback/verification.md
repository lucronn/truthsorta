## Feed recovery

The prior production bundle requested `/api/feed`, which returned 404 even
when `/feed` was healthy. Default production bundles now use the same-origin
root API. Development uses Vite's `/api` proxy. A second observed failure at
Truth Social returned an error to the relay. In that case the relay now serves
previously fetched posts and attaches a stale marker.

Staged production and a real Chrome session each loaded ten posts. The active
facade is `dpl_5RmC9DfogrYCraYMY8J5ZpRDpM5Q`. An offline regression test verifies
stale pagination and the response when no previous page is available.

## OpenAI fallback

The existing relay key had access to GPT-6.1 Terra. Production health shows the
enabled fallback. At least two previously unrated image posts completed via
Terra and were served from the public cache with image coverage. At least one
live claim-only search completed. It did not find a passage that justified
changing a verdict. Offline coverage verifies that a retrieved exact passage
changes only its unresolved claim, and that fabricated citations, quota waits
and incomplete research preserve the existing result.

The fallback is limited to 20 Responses requests per UTC day and three per
minute across both modes. The second relay release adds background checks for
saved gaps. All 6,201 earlier cache result rows matched their fingerprints
after the second release. The first release changed only the explicit opt-in
setting in the existing relay environment.

Relay release backups are `openai-fallback-20261127T173853Z` and
`saved-gap-20261127T174043Z`. Backend validation passed 396 tests locally and
on Kali. The production reader build and strict OpenSpec validation passed.

All 76 desktop and mobile reader tests passed. [Review PR #2](https://github.com/lucronn/pentest/pull/2)
is open and includes implementation commit `bfc4b98e6177819f59da796288844bcb644f0652`.
The prior release code and cache snapshots remain in the relay release
directories. Removing the paid opt-in and restarting the relay disables paid
routing. The preceding Vercel build with the root API fix was
`dpl_8CSjgvXhk34NY3ggzBfVCoh8Nk5U`.
