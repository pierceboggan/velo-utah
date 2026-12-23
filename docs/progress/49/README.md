# Issue 49: roadside vegetation and detail with instancing and LOD

## What changed

New procedural, offline-only roadside dressing along the route (no textures or downloads, everything is generated geometry):

- **Boulders**, **scrub/sage shrubs**, **conifers** and **broadleaf (aspen/oak-style) trees** beside the road, placed deterministically from route distance and thinned/shifted with elevation (more rock and conifer up high, more broadleaf and fences in the valleys).
- **Ranch fences** (posts and two rails) in runs through the lower valleys, and **distance marker posts** every 500 m.
- **Instancing**: one `InstancedMesh` per kind and LOD with per-instance tint. All kinds share one vertex-coloured material.
- **LOD**: boulders, shrubs and trees each have a detailed near mesh (<45 m from the rider) and a much cheaper far mesh (45-150 m); nothing is drawn beyond 150 m. Items are re-bucketed only after the rider moves 5 m. Only near trees/boulders cast shadows.

Code: `roadside-detail-placement.js` (pure placement and LOD split), `roadside-detail.js` (geometry and instanced meshes), wired into `roadside.js` / `land.js` (per-frame `focus`). Tests: `roadside-detail.test.js`.

## Evidence

Captured with `scripts/capture-issue-49.js` (summer, medium quality, midday, external requests blocked). The `before-*` files come from `main` at cc19502.

- Screenshots (desktop 960x540, mobile 390x844) at 500 m, 2000 m, 4200 m: `before-<viewport>-<distance>m.png`, `after-<viewport>-<distance>m.png`
- Demo recordings: `after-desktop.webm`, `after-mobile.webm` (before: `before-desktop.webm`, `before-mobile.webm`)
- Numbers: `before.json`, `after.json`

### Draw calls and triangles (per rendered frame, 12 s ride sample, averaged)

| Viewport | Distance | Draw calls before → after | Triangles before → after |
| --- | --- | --- | --- |
| desktop | 500 m | 156.2 → 156.1 | 504,799 → 505,185 |
| desktop | 2000 m | 150.1 → 161.8 | 996,932 → 997,641 |
| desktop | 4200 m | 153.7 → 157.0 | 843,155 → 773,793 |
| mobile | 500 m | 142.0 → 142.0 | 440,291 → 438,721 |
| mobile | 2000 m | 136.8 → 148.6 | 906,792 → 908,259 |
| mobile | 4200 m | 139.3 → 150.2 | 899,939 → 900,495 |

The roadside detail adds at most 14 instanced draws (7 kinds x 2 LODs; kinds with no instances in range are skipped) and well under 1 % of scene triangles. The few-call spread in the table also reflects run-to-run differences in streamed terrain/trees, not only this change (the counts were taken from separate runs and the ride moves while sampling), so treat the deltas as approximate.

### Frame time (software rendering only)

Frame intervals in the JSON files come from Chromium headless using **SwiftShader CPU rendering**; they are 0.5-10 s per frame in both before and after runs, are dominated by software rasterisation, and say nothing about GPU frame time or whether the 60 fps budget is met. No before/after frame-time improvement or regression is claimed; the added geometry is small and instanced, but that is not measured on a GPU here.

## Validation

- `npm test`: 114 passed, 0 failed (6 new tests in `roadside-detail.test.js`).
- `npm run build`: passes.
- `npx playwright test` (SwiftShader): in the full run test 12 (`imported ride recovers paused and can be ended or discarded`) failed once on a timeout; it passed when re-run alone (1.5 m). Tests 1-11 and 13-27 passed in the full run; I did not capture the tail of that run's summary, so later tests, if any, were not confirmed.
- Placement is deterministic, stays inside the active ring, off the road surface and only on loaded ground; LOD split and per-frame bucketing are unit-tested.

## Limitations

- Seasonal shader tinting (autumn/winter) is not applied to these instances; they use fixed summer-ish colours, so winter scenes show green shrubs/trees at low elevation.
- LOD distance is measured from the rider, not the camera (the camera trails the rider by a few metres).
