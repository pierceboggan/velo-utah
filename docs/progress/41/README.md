# Issue 41 ride-view performance evidence

## Benchmark

Run `npm run profile:ride`. The benchmark uses a production build, starts a 400 W manual ride, blocks external origins, and measures requestAnimationFrame intervals for 60 seconds at 0 m, 500 m, and 2000 m in desktop and mobile viewports. It uses a 0.5 device scale factor to bound SwiftShader's pixel workload, requires at least 30 captured intervals per sample, and reports p50/p95 cadence plus average draw calls and triangles per rendered frame. Short desktop/mobile demo videos are recorded separately so video encoding does not affect the cadence samples.

The 60 fps reference is 16.67 ms per frame. Chromium is forced to use SwiftShader software WebGL; results are environment-specific and do not represent hardware-GPU performance. Baseline p50 intervals range from 650 to 817 ms (p95 1767 to 3733 ms); after p50 intervals range from 533 to 817 ms (p95 1750 to 3633 ms). Only 1 of 405 after intervals met the 16.67 ms reference. These captures are far below 60 fps on this CPU-only runner and show no consistent before/after improvement; they do not establish performance on a hardware GPU. A slow software render may fail the minimum-sample guard rather than produce misleading zero or sparse percentiles.

- Before: `before.json` (same capture script and settings against the main-branch implementation)
- After: `benchmark.json`
- Desktop before/after: `before-desktop.png`, `after-desktop.png`
- Mobile before/after: `before-mobile.png`, `after-mobile.png`
- Desktop demo: `after-desktop.webm`
- Mobile demo: `after-mobile.webm`
