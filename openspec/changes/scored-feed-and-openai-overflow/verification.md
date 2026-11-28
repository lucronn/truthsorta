## Coverage

- 423 backend tests passed on both the Mac and Kali. They cover the fallback past the former daily cap, the OpenAI retry deadline, recovery of deferred stages, and protection of provider cooldowns.
- Desktop and mobile reader tests cover Home with pending, unavailable, zero, and previously saved scores, as well as partial reviews accessible from bookmarks.
- A production browser check at widths of 1,440 and 375 pixels found three visible Home posts. All three showed numeric harm scores, and the old free-capacity wording was absent.
- The first relay attempt showed that stage-level cache jobs still held retry deadlines from the former local cap. The second relay cleared those deadlines with the current provider gate in place. The first observation after promotion recorded six OpenAI requests and two completed reviews through the fallback. Its configured pacing remains three requests per minute.
- All 31,065 rows from before the first relay activation matched their saved fingerprints after the second activation. The credential file matched its original fingerprint.

## Release

- Production Vercel facade `dpl_8CQnus4Vh99iF1BVueH2AGQD3sew`.
- Relay release `scored-feed-20261128T174123Z`.
- Previous facade `dpl_FpuAX8dzpuvKh4XfBCa5QHH3VJzg`. The original relay code is in `data/releases/scored-feed-20261128T174004Z/before/code.tar.gz` on Kali.
