# Issue 50 evidence: structured workouts and training UI

Adds a local workout library (three built-ins plus user workouts in
`localStorage` key `velo-workouts`), a block-based workout builder
(warmup, steady state, intervals, cooldown, free ride, as %FTP), and an
in-ride banner with step countdown, a "Next:" preview (highlighted in the last
10 s of a step) and actual vs target power (green on target within
max(5 W, 5%), blue low, orange high). ZWO import and the starter session
use the same banner. Targets remain guidance only; the trainer is not
driven in ERG mode by this change.

| View | Before | After (ride) | After (builder) |
| --- | --- | --- | --- |
| Desktop (1440 x 900) | [before](before-desktop.png) | [after](after-desktop.png) | [builder](after-builder-desktop.png) |
| Mobile (390 x 844) | [before](before-mobile.png) | [after](after-mobile.png) | [builder](after-builder-mobile.png) |

Demo: [demo.webm](demo.webm) builds a workout, starts it and shows actual
power changing against the target. Regenerate with
`node scripts/capture-issue-50.js [before|after]` (the script fails on public
network requests or page errors).

## Validation

- `npm test`: new workout-library tests pass. 5 files (`lidar-capture`, `ride-recording`, `rider`, `scenery-grid`, `terrain-compute`) fail identically on unmodified main in this environment.
- `npm run build`: passes.
- Playwright: full suite, 31 passed (including the new builder test).
