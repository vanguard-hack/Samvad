# QA and calibration

The engine was calibrated by comparing it with UEA's CWASA avatar, the player the ISL repositories were
built for, on the same SiGML input.

## Signs side by side

The top row is this engine; the bottom row is CWASA, both partway through the sign.

![Signs vs CWASA](images/compare-cwasa.png)

| Sign | Match |
|---|---|
| hello | Matches: palm forward, hand at the dominant side at shoulder height |
| good | Matches: thumbs up, both hands in front of the lower chest |
| doctor | Matches: forearm across the body, hand at the left chest |
| book | Matches: hands together in front of the body |
| thankyou | Matches: flat hand at the chest |
| what | Matches: index up at the dominant side |
| eat | Our hand sits higher (CWASA's is near the chin and neck) |
| please | Our hand sits higher (CWASA's is near the chest) |

## Handshapes side by side

The left image of each pair is ours; the right is CWASA. All shapes have fingers up and the palm
facing forward.

![Handshapes vs CWASA](images/handshapes-vs-cwasa.png)

Findings applied during calibration:

- HamNoSys palm orientation is relative to the finger direction (implemented in `handFrame`, with unit tests).
- Locations held away from the body are reached by the hand centre. Contact locations are reached by
  the part of the hand facing the body.
- CWASA's chest site sits at the lower sternum, and neutral space at stomach height in front of the dominant side.
- Thumb poses (`THUMB.along` and `THUMB.out`) were re-tuned to match CWASA's B-hand and "thumb out".
- The elbow stays low except when the hand crosses the midline or rises above the shoulder.

## Automated checks

| Check | Command | Result |
|---|---|---|
| Core unit tests (parser, planner, hand frame, gloss) | `npm test` (from `packages/sigml-core`, or set `LEXICON_DIR`) | 9/9 |
| Backend service tests | `cd backend && pytest` | 26 pass. The 6 HTTP tests need FastAPI |
| Gloss parity, TypeScript vs Python | in the core and backend test cases | 11/11 identical |
| Full dictionary stress test (816 signs × 11 time points) | `tools/stress.py` | 0 errors, 0 NaN, solve 0.1 ms median |
| Hand–hand collision over the dictionary (816 signs × 21 time points) | `STEPS=20 tools/stress.py` (`NOCOLLIDE=1` for the baseline) | overlap > 4 mm: 292 signs without, 32 beyond tolerance with; IK reach unchanged |
| Failure paths: model 404, stalled download, no WebGL | `tools/demo_failures.py` | each shows an error panel with the cause; Retry recovers |
| Demo end to end (load, sign, highlight, fingerspelling, mobile) | `tools/demo_e2e.py` | 0 console errors, one canvas under StrictMode |
| Converter reproduces the shipped lexicon | `tools/convert/convert_hsigml.py` | byte-identical output |

The QA scripts need Python Playwright and a static server with the repo at `/isl`. The CWASA
comparisons also need the CWASA files, which are not included; get them from `shoebham/text_to_isl/static`.
Configure the scripts with the `QA_BASE_URL`, `QA_OUT` and `CHROME` environment variables.
