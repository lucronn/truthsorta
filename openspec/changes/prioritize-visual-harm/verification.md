## Verification

- All 416 backend tests passed on the Mac and Kali. All 84 browser tests passed across desktop and mobile. The regression cases exercise the two queue orders, a vision result without checkable claims, ordering by completed harm, and the compact image-only disclosure.
- The published reader bundle and background workers were healthy. All 27,086 saved result rows matched their pre-release fingerprints. The relay environment matched its pre-release checksum.
- The cited thread yielded image-only reply `117690890679691862`, which was observed and submitted through the existing single-item review queue. The live read confirmed it remained pending. The vision pool first returned rate limits and then a quota exhaustion response. The durable job retained its retry deadline and had no completed score at release verification.

## Release

The production facade is `dpl_Eb88yJRdny55zYyBLMXATL6N4j1a` and the relay release is `image-priority-20261128T034244Z`. The prior facade is `dpl_8XdrnEhLt1Y9uNV9Mproc5NFYutN`. The relay backup is stored in `data/releases/image-priority-20261128T034244Z/before/` on Kali.

The change is included in the [TruthSorta review PR](https://github.com/lucronn/pentest/pull/2).
