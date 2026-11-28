## Verification

- 414 backend tests passed on both the Mac and Kali. Coverage includes cache reuse, both evidence formats, the materiality threshold, group and personal attacks, mixed signals, and assertion cleanup.
- The reader production build and all 78 desktop and mobile browser tests passed. A live Chrome check at 1440px and 320px confirmed the three IPCC comparisons, the two Iowa passages, and clean image assertions in the detail panel.
- All five requested cases matched the expected verdict on the live rankings endpoint. Ranks 01 and 03 show three and two truthfulness comparisons respectively. Ranks 14 and 15 show No clear comparison. Rank 17 shows Mixed with Philippians 2:4 and Matthew 7:1–5. The original check dates, harm scores, and factuality points for these five cases are identical to their captured pre-release values.
- All 25,859 previously cached result rows matched their pre-release fingerprints and the relay environment matched its pre-release checksum.

## Release

TruthSorta uses the Vercel facade `dpl_HDb8y7u2zKDs53kMSX4Yjki7QcDi` and relay release `christian-materiality-20261128T004045Z`. The prior facade is `dpl_GF7nKSCaJV4LXkXG9NDvVfr3wndF`. The prior relay code is backed up under `data/releases/christian-materiality-20261128T004045Z/before/` on Kali.

The change is included in the [TruthSorta review PR](https://github.com/lucronn/pentest/pull/2).
