# Issue 40 evidence

## Visuals and recording

- Desktop before: [`before-desktop.png`](./before-desktop.png) (1440 x 900)
- Desktop after: [`after-desktop.png`](./after-desktop.png) (1440 x 900)
- Mobile before: [`before-mobile.png`](./before-mobile.png) (390 x 844)
- Mobile after: [`after-mobile.png`](./after-mobile.png) (390 x 844)
- Demo: [`demo.webm`](./demo.webm)

The before and after captures use Guardsman Pass, a 3 W/kg pace partner, 180 W
manual power, and low quality. The capture script blocks non-local HTTP(S)
requests; it observed zero external requests and zero page errors.

## Frame-time sample

Headless Chromium with SwiftShader; 960 x 540 viewport, 0.5 device scale,
low quality, 10-second warm-up followed by a 10-second `requestAnimationFrame`
sample while riding with the pace partner:

| Build | Mean ms/frame | Median ms/frame | Samples |
| --- | ---: | ---: | ---: |
| Before | 996.9 | 1033.4 | 11 |
| After | 975.7 | 1033.3 | 11 |

Frame times varied substantially in this software-rendered environment, so
these numbers do not establish a performance change. The median was effectively
unchanged.

## Validation

- `npm test`: 104 tests passed.
- Full `npm run test:e2e`: 26 passed, 2 failed. The offline-cache test expects
  unhashed Draco decoder paths that are absent from the build; the same failure
  reproduces on the baseline. The scenery-mode test failed once in the full run
  but passes when isolated on both baseline and updated builds.
- The pace-partner/drafting test passed in the full run, including the active
  draft indicator assertion.
- Targeted scenery-mode browser test passed on both baseline and updated builds.
