# Issue 51: Group rides

Adds an opt-in **Group ride (simulated peloton)** under Devices > Ride companions.
Five local simulated riders (Ava, Ben, Cruz, Dee, Eli) ride at varied paces
around the chosen W/kg target, with smooth deterministic power surges. They draft
each other, and the rider drafts whichever rider or pace partner is nearest ahead.

- Peloton riders use the animated rider models from #40 in distinct jerseys and lanes.
- Floating labels show name and power on desktop (nearest riders first, overlap-free; hidden on narrow screens).
- HUD: standings list (gap and watts, draft highlight) and a draft banner
  ("Drafting Eli · 3.4 m · 29% less drag"); the existing cyan draft wake follows the leader.
- The drag reduction shown is the same factor applied to the rider's physics. Pace partner and past ride are unchanged.
- Everything is simulated locally; no network use.

## Evidence

- Before desktop/mobile: [`before-desktop.png`](./before-desktop.png), [`before-mobile.png`](./before-mobile.png) (main, pace partner only)
- After desktop/mobile: [`after-desktop.png`](./after-desktop.png), [`after-mobile.png`](./after-mobile.png)
- Demo: [`demo.webm`](./demo.webm)
- Script: [`capture.mjs`](./capture.mjs) (Guardsman Pass, 3 W/kg, 180 W manual power, low quality, SwiftShader). It blocked non-local requests: 0 external requests, 0 page errors.

## Frame times (software-rendered, not a performance claim)

Headless Chromium on SwiftShader, 10 s sample after warm-up. The before run
executed concurrently with another capture, so the numbers are not comparable.
Median ms/frame: before 1016.6 (8 samples, concurrent); after 1183.3 (9 samples).
Software rendering is far slower than a GPU; five extra riders add draw cost that
was not measured on real hardware.

## Validation

- `npm test`: 112 passed, 0 failed (new tests in `companions.test.js`).
- `npm run build`: passes.
- Playwright: `pace partner...` and new `group ride...` tests pass
  (`npx playwright test -g "group ride|pace partner"`).
