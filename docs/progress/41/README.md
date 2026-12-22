# Issue 41 ride-view performance evidence

## Benchmark

Run `npm run profile:ride`. The browser benchmark uses local bundled assets only, blocks external origins, and samples the ride at 0 m, 500 m, and 2000 m for 3 seconds in desktop and mobile viewports.

The recorded values are useful for reproducible regression tracking. Headless Chromium uses SwiftShader, so frame times are not hardware performance claims.

- Before: `before.json`
- After: `benchmark.json`
- Desktop before/after: `before-desktop.png`, `after-desktop.png`
- Mobile before/after: `before-mobile.png`, `after-mobile.png`
- Desktop demo: `after-desktop.webm`
- Mobile demo: `after-mobile.webm`
