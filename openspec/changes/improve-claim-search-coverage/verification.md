## Reported claim

Post `117683512952489451` had seven extracted claims and four queries. The
construction date had no dedicated query. On the relay the new direct query
found National Park Service construction material. The source-oriented
follow-up found archived White House records with both 1792 and 1800.

The saved note now cites the National Park Service's construction timeline.
It treats 1792 as the start of construction and gives 1800 as the completion
date. The correction creates a new review revision for this item using the
original scores and six other claim assessments. The previous revision is
retained. No model or Truth Social request was needed for the correction.

## Verification

- 386 backend tests passed locally and on Kali, covering query allocation,
  evidence excerpts, follow-up contradiction, inconclusive evidence, rejected
  citations and interrupted research.
- The production reader built successfully. The new claim status test passed on
  desktop and mobile Chromium.
- The relay release `claim-search-20261127T172845Z` retained all 5,465 earlier
  result rows by fingerprint. The public API served the corrected claim as a
  cached result.
- The staged facade `dpl_HUXM4BkE1T2GFSL8oQhsQHXLTp2z` passed health checks.

The production deployment was promoted and the new reader asset and corrected
cached claim were verified at https://truthsorta.com. Review PR [#2](https://github.com/lucronn/pentest/pull/2)
received implementation commit `09754535e0a72f9002ccfb027f5bb429ed1338e1` and
is open for review.

All 76 browser cases were verified across the full and focused runs. The
original desktop fixture did not supply the new research data through the
batch lookup. The corrected fixture passed the test on both browser profiles.
