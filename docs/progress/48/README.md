# Issue 48: sky, clouds, sun glare and atmospheric haze

All changes are procedural shader/uniform work in `sky.js`; no assets, fonts or network requests are added.

## What changed
- **Sun glare**: a veiling lens glare (tight core, halo and wide bloom) is added in the final pass. It washes over terrain as well as sky, and is attenuated by 5 depth taps around the projected sun so trees, buildings and ridges cut it. Strength is per preset (`glare`) and reduced in snow/storm weather.
- **Distance haze band**: the sky dome now blends toward the same colour the terrain height-fog fades to (`hz`, per preset), so the horizon has no seam between far terrain and sky. Clouds near the horizon are hazed with it; the band thins around the sun.
- **Time-of-day grading**: per-preset split toning (`split`: shadow and highlight tint) on top of the existing lift/gamma/gain: cool shadows and warm highlights at dawn, golden hour and dusk, near-neutral at midday.
- Clouds, aerial perspective and bloom keep the existing analytic model; they now interact with the new haze band.
- Test-only hook `window.__veloTest.skyLook(null | {sun:true,pitch} | {yaw,pitch})` (only with `?test=1`) frames the sky/sun for captures.

## Evidence
Captured by `node scripts/capture-issue-48.js before|after` (production build, forced SwiftShader). Presets: dawn, golden, midday, dusk; views: `ride` (default camera), `sun` (aimed at the sun), `sky` (pitched up).
- Desktop (1440x900) / mobile (390x844): `before-<preset>-<view>-<desktop|mobile>.jpg` vs `after-...jpg`
- Demo recording (preset sweep, sped up 3x): `demo.webm` via `node scripts/record-issue-48.js`

Caveats: in the Guardsman Pass start view the sun is frequently hidden behind buildings/terrain (dawn, golden, dusk), so the glare is only visible in `midday`/`clear`, where the sky is already near-white and the effect is subtle. The haze-band and grading differences are the most visible changes.

## Validation
- `npm test`: 108/108 pass.
- `npm run build`: succeeds.
- `npx playwright test`: 29 passed, 1 failed in the full run (`ride.spec.js:384` trainer reconnect, a timing-sensitive test under software GL). It passes when re-run alone, both with this change (37 s) and on unmodified main (32 s).
- No external requests during captures/recording (the scripts fail on any non-local request) and no page errors.
- Performance: these are **SwiftShader (CPU software WebGL)** numbers, not GPU numbers. The sampled median rAF interval was 16–18 ms before and after on desktop and mobile, but the paused ride view only redraws on change, so this does not characterise a continuous ride. Added GPU cost is a handful of ALU ops plus 5 depth taps per pixel in the existing final pass (no new passes or render targets). No hardware-GPU frame-time measurement was possible here.
