# Rendering fidelity evidence

The road texture now repeats every 24 m instead of 12 m, with seeded texture detail, tire wear, and fine cracks. The terrain shader also fades the gravel shoulder over a wider band. The existing sky scattering, fog, shadows, and tone mapping are unchanged.

## Screenshots

| Viewport | Before | After |
| --- | --- | --- |
| Desktop, 1280 x 720 | ![Before desktop](before-desktop.png) | ![After desktop](after-desktop.png) |
| Mobile, 390 x 844 | ![Before mobile](before-mobile.png) | ![After mobile](after-mobile.png) |

[Short local ride-view demo](demo.webm)

## Frame timing

Measured Chromium `requestAnimationFrame` intervals after a 10-second warm-up and a 10-second sample. Both runs used the production preview, Guardsman Pass at 600 m, summer/golden-hour lighting, low quality, device scale factor 0.5, and SwiftShader. The capture harness blocked non-local HTTP requests; none were attempted. These are browser frame intervals, not GPU timer-query measurements.

| Viewport | Before p50 / p95 | After p50 / p95 |
| --- | --- | --- |
| Desktop, 1280 x 720 | 16.7 / 16.7 ms | 16.7 / 16.7 ms |
| Mobile, 390 x 844 | 16.7 / 16.8 ms | 16.7 / 16.8 ms |

Raw measurements: [before](before-performance.json), [after](after-performance.json).

## Validation

- `npm test`: 102 passed.
- `npm run build`: passed.
- `npm run test:e2e`: 27 passed, 1 failed. The existing offline-cache test expects the unhashed `/draco/draco_wasm_wrapper.js` and `/draco/draco_decoder.wasm` paths, while the production build precaches hashed decoder files under `/assets/`. This assertion is unrelated to the rendering changes.
