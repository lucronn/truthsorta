## Scripture comparison verification

- All seven Bible Gateway links returned the requested NRSVUE passage. The
  reader labels original text, image evidence and reviewed assertions separately.
- 400 backend tests passed locally and on Kali. Tests verify qualitative
  results, relevant verse pairings, mixed signals, preservation of the
  saved source review, and the claim-specific audited evidence requirement.
- A staged response for a previously reviewed post returned `in_tension`
  with Matthew 25:35–40, James 3:9–10 and Ephesians 4:25. The response included
  no numeric field or extra model work for the Scripture comparison.
- Chrome verified the promoted Hall of Claims at 320 px. A saved ranked entry
  expanded into a qualitative finding, a specific Scripture link and an
  application. The screenshot was inspected for layout.
- All 24,970 prior result rows matched their pre-release fingerprints. The
  relay credential file matched its earlier fingerprint.
- Relay release and rollback snapshot: `scripture-20261127T231623Z`.
  Promoted facade: `dpl_GF7nKSCaJV4LXkXG9NDvVfr3wndF`.
  Alternate prior facade: `dpl_Ax6oHW2rFmHw4iiNb2hupsioR5mT`.

All 78 browser tests passed across desktop and mobile. [Review PR #2](https://github.com/lucronn/pentest/pull/2)
is open with implementation commit `3ee456b4b5e958b8a6ed73b250bcb467440488a2`.
