## Review and release verification

- 399 backend tests passed locally and on Kali. Coverage includes four positive
  traits, repeated cues, cancellation, identified versus possible findings,
  quoted text, questions, missing signals, and a saved review left intact.
- The frontend built successfully. Focused desktop and mobile browser tests
  verified that the score is visible, evidence starts collapsed, keyboard
  activation opens it, and an unscored item stays unscored.
- The production Chrome smoke check verified the Hall of Claims from
  `#top20` at 320 pixels, an expandable meter, and the feed at 1440 pixels.
  Browser captures were inspected for layout. A live cached review returned
  Christ-like 25/100 with two signals and kept its original fact check.
- The relay release is `christlike-20261127T201941Z`. All 15,842 earlier cache
  result rows matched their pre-release fingerprints. The relay credential
  file also matched its pre-release fingerprint.
- The promoted facade is `dpl_Ax6oHW2rFmHw4iiNb2hupsioR5mT` at
  https://truthsorta.com. The preceding deployable facade is
  `dpl_5RmC9DfogrYCraYMY8J5ZpRDpM5Q`. The relay keeps its earlier code and
  database snapshot under the release directory.

All 78 browser cases were verified across the full and focused runs. The
first desktop pass used an ambiguous text selector for the evidence label.
The corrected exact selector passed in both desktop and mobile reading flows.

[Review PR #2](https://github.com/lucronn/pentest/pull/2) is open and includes
implementation commit `38dff50962e204710f4a078064051eb6ec66944e`.
