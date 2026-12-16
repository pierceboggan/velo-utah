# Velo Utah

[![CI](https://github.com/pierceboggan/velo-utah/actions/workflows/ci.yml/badge.svg)](https://github.com/pierceboggan/velo-utah/actions/workflows/ci.yml)

A browser-based indoor cycling simulator set around Park City, Utah. Ride bundled
routes or import a GPX, use manual power or a Bluetooth smart trainer, and install
the app for offline rides.

## Demo

[![Velo Utah ride preview](docs/demo.png)](docs/demo.webm)

**[Watch the recorded demo (WebM)](docs/demo.webm)**: manual riding on Guardsman
Pass, the close chase camera, route selection, and device setup. The recording
uses simulated power. Physical trainer pairing requires a manual hardware check.

## Quick start

Use **Node.js 22.12+** and npm. Chrome or Edge on macOS or Windows with hardware
acceleration and WebGL 2 enabled is the intended riding setup. Run on the computer
near your bike:

```sh
npm ci
npm start
```

Open `http://localhost:4173`, then choose **Install Velo Utah** in the browser's
app menu. No account, API key, or backend is required. The first production load
caches the app for offline use. Keep the page open until the service worker has
installed before disconnecting. Run `npm start` again and close and reopen app
windows to pick up a new build.

## Ride

Choose the route name to switch between the Marsac Avenue climb to Empire Pass,
the extension to Guardsman Pass, and a Kamas loop via Peoa. Both climbs use the
bundled [BRouter track](https://brouter.de/brouter?lonlats=-111.4945%2C40.6443%7C-111.5086%2C40.6062%7C-111.5549287%2C40.6067352&profile=fastbike&alternativeidx=0&format=geojson)
from City Hall through Empire Pass (7.47 km) to the pavement at Guardsman Pass
(11.64 km). The [Kamas Loop](https://brouter.de/brouter?lonlats=-111.498%2C40.663%7C-111.280799%2C40.645261%7C-111.343270%2C40.728530%7C-111.4325061%2C40.6809752%7C-111.498%2C40.663&profile=fastbike&alternativeidx=0&format=geojson)
runs 54.74 km from Kearns Boulevard via Kamas Main Street, Peoa and Browns Canyon.
All routes include road coordinates and elevations for offline riding.

Road data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright).
The adapted road data in `guardsman.json` and `kamas.json`
are available under [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/).

For a specific ride anywhere, import a GPX with a single continuous track and
elevations in meters. Imported files stay on your device. The simulator smooths
the track and uses it for steering and grade. The skyline uses a 5 by 5 grid of
[SRTM90m samples via OpenTopoData](https://www.opentopodata.org/datasets/srtm/)
spaced about 1 km apart around the climb. Scenery outside that grid and roadside
details are procedural. Use this for indoor riding only.

Use the power slider to ride without a trainer. Manual cadence is simulated.
Speed accounts for gravity and rolling resistance, plus altitude-adjusted drag,
drivetrain losses and a 9 kg bike. Set rider weight in **Devices**.

Press **H** for a closer chase camera with the ride data hidden. **Space**
starts or pauses the ride in this view. **Esc** brings the data back.

## Bluetooth

Wake the trainer and wear the strap. Close any app controlling the trainer.
Select **Devices** and pair each sensor separately. A KICKR needs Bluetooth
FTMS with Indoor Bike Data and instantaneous power. Resistance also requires
FTMS indoor bike simulation support. Garmin straps need Bluetooth Heart Rate
Service. ANT+ only hardware and proprietary trainer protocols are unsupported.

Enable **Match resistance to grade** to allow trainer control. Virtual physics
use the full grade; trainer commands are capped at -5% and +10%. Pause and
confirm the load eases before disconnecting. A lost connection or abrupt app
exit can prevent a flat command from reaching the trainer. Stop pedaling if
the load feels wrong and check the trainer before resuming.

## Development

```sh
npm ci
npm run dev
```

Vite prints the development URL (usually `http://localhost:5173`). The service
worker runs in production builds only, so offline checks use the production
preview. To serve a build manually, use `npm run build` followed by
`npm run preview`. Deploy the contents of `dist/` to a static HTTPS host at the
domain root. Bluetooth requires a secure context such as localhost or HTTPS.

| Command | Purpose |
| --- | --- |
| `npm test` | Node regression tests for routes, physics, terrain sampling, and Bluetooth protocol handling |
| `npm run test:coverage` | Unit tests with Node's built-in coverage report |
| `npx playwright install chromium` | Install the browser used by smoke tests and demo recording |
| `npm run test:e2e` | Build and test the production app in Chromium |
| `npm run test:e2e:ui` | Open Playwright's interactive test runner |
| `npm run build` | Produce static assets and the offline cache manifest |
| `npm run demo` | Build the app and regenerate the README's screenshot and video |

On Linux, use `npx playwright install --with-deps chromium` if browser system
libraries are missing. Browser tests manage their own preview server on port
4173; keep that port free. The demo recorder uses port 4174. Both close their
servers when finished.

GitHub Actions runs unit tests and production builds on Node 22 and 24, plus
Chromium smoke tests for ride controls, route changes, GPX validation, rider
weight validation, and offline reloads. Browser failures retain screenshots,
videos, and traces in the workflow artifacts for seven days. Open the local
report with `npx playwright show-report`. Dependabot checks npm packages and
pinned Actions weekly.

Browser tests use software WebGL so they can run without a GPU. They exercise
the production UI; visual fidelity and real Bluetooth hardware need manual
checks in Chrome or Edge. Before changing trainer control, verify pairing,
grade limits, pause-to-flat behavior, and disconnect handling on hardware.

## Code map

| File | Responsibility |
| --- | --- |
| `app.js` | Ride lifecycle, controls, telemetry, and sensor freshness |
| `ride.js` | Bundled routes, GPX parsing, route sampling, and power-based physics |
| `devices.js` | Web Bluetooth, FTMS trainer control, and heart-rate decoding |
| `world.js` | Three.js scene, procedural scenery, cyclist, and cameras |
| `terrain.js` | Geographic elevation samples and interpolation |
| `vite.config.js`, `sw.js` | Production build and offline asset caching |
| `*.test.js`, `tests/` | Unit tests and production-browser smoke tests |

## Roadmap and current limits

The scenery currently combines coarse elevation samples with procedural details.
Street geometry follows the route data; buildings, vegetation, and the surrounding
landscape still need work to resemble the actual ride through Park City.

- [Recreate Park City terrain and streetscape from real-world references](https://github.com/pierceboggan/velo-utah/issues/2),
  including higher-resolution terrain and recognizable roadside features.
- [Add a rider garage](https://github.com/pierceboggan/velo-utah/issues/3) with bike
  options, kit choices, and saved appearance preferences.
- [Build a rider profile](https://github.com/pierceboggan/velo-utah/issues/4) with
  ride history, route personal bests, lifetime mileage, and offline persistence.

To contribute, describe the intended behavior in an issue, keep changes focused,
and run the unit tests and browser suite before opening a pull request. Include
screenshots or a short recording for visible changes. Route data licensing and
attribution are described above; third-party code retains its own licenses.