# Velo Utah

[![CI](https://github.com/pierceboggan/velo-utah/actions/workflows/ci.yml/badge.svg)](https://github.com/pierceboggan/velo-utah/actions/workflows/ci.yml)

A browser-based indoor cycling simulator set around Park City, Utah. Ride bundled
routes or import a GPX, use manual power or a Bluetooth smart trainer, and install
the app for offline rides.

The bundled routes use USDA NAIP aerial photography
draped over USGS 3DEP elevation data. The landscape shows the actual route
corridor, including the surrounding slopes, fields, and road network. Near the
bundled routes, buildings sit on mapped footprints from Utah's Geospatial
Resource Center (UGRC).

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
installs the app shell for offline use. After installation, the app saves
scenery tiles as you ride online. To warm up the scenery at the start of a
route, reload online after installation and wait for the detailed scenery to
appear. Unvisited areas can still be ridden offline with simpler scenery.
You can open the garage, import a workout, or export a FIT file for the first
time while offline once the app shell is installed.
Run `npm start` again and close and reopen app windows to pick up a new build.
Cached tiles with unchanged filenames carry over to the new build.

## Ride

Choose the route name to switch between the two pass climbs and the Kamas and
Park City loops. Both climbs use the
bundled [BRouter track](https://brouter.de/brouter?lonlats=-111.4945%2C40.6443%7C-111.5086%2C40.6062%7C-111.5549287%2C40.6067352&profile=fastbike&alternativeidx=0&format=geojson)
from City Hall through Empire Pass (7.47 km) to the pavement at Guardsman Pass
(11.64 km). The [Kamas Loop](https://brouter.de/brouter?lonlats=-111.498%2C40.663%7C-111.280799%2C40.645261%7C-111.343270%2C40.728530%7C-111.4325061%2C40.6809752%7C-111.498%2C40.663&profile=fastbike&alternativeidx=0&format=geojson)
runs 54.74 km from Kearns Boulevard via Kamas Main Street, Peoa and Browns Canyon.
The 24.8 km Park City Town Loop starts at Park Avenue and Kearns Boulevard. It
follows SR-224 past Canyons, then Old Ranch Road and Trailside Drive. Silver Summit
Parkway and Silver Creek Drive connect to North Pace Frontage Road by Home Depot.
Follow the frontage road and Old Highway 40 to Quinn's Junction, then return west
on SR-248. The loop stays on the frontage road because OpenStreetMap tags the
southbound entrance ramp at Silver Summit `bicycle=no`. The centerline comes from
OpenStreetMap, with elevations sampled from USGS 3DEP.
All routes include road coordinates and elevations for offline riding.

The route chooser and map show total distance, cumulative uphill elevation gain,
and the steepest average uphill grade over a full 100 m window. These values use
the same smoothed, roughly 4 m samples as the ride. A flat or entirely downhill
route shows 0% steepest uphill grade. Elevation gain sums positive rises and
includes climbs after descents.

During Empire and Guardsman rides, **To summit** and **Gain to summit** count down
to the bundled paved pass endpoint. Gain remaining sums the uphill sections still
ahead, rather than subtracting current altitude from summit altitude. The loops
and imported GPX tracks show **Route distance left** and **Route gain left** to
the route finish; GPX imports do not infer a summit. The preview stays visible
before starting, and all calculations work offline.

In Devices → Ride setup, enable the pace partner and choose a target in W/kg
before starting. Its blue rider follows the same route physics with your starting
weight. The map shows its distance ahead or behind. The purple translucent past
ride companion requires the ride-recording integration; when connected, it
replays the last completed effort on the same route. Companions run offline,
pause with your ride, and do not affect your speed or trainer resistance.

**Ride audio** starts when you select **Start ride** or **Resume**. In Settings
you can change the master volume, shift the mix between bike and ambience, or
mute it. These choices are saved in your browser. Wind builds with speed, the
freehub ticks while coasting, and the chain follows cadence. The tire sound uses
mapped surfaces with a chip-seal profile on upper Guardsman Pass Road. Nearby
aspen and conifers rustle from their side of the road where crown data is
available. Lighting and elevation shape the bird calls, and passing traffic
briefly lowers the background mix near mapped highway corridors. All sound is
synthesized in the browser with Web Audio and works offline.

Road data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright).
The adapted road data in `guardsman.json`, `kamas.json`, and `park-city.json`, the roadside
data in `roadside.json`, and the simplified highway centerlines in
`ride-audio-highways.json` are available under
[ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/).

For a specific ride anywhere, import a GPX with a single continuous track and
elevations in meters. Imported files stay on your device. The simulator smooths
the track and uses it for steering and grade. Within the bundled scenery area,
the rider and camera follow the visual terrain; grade and trainer resistance
still use the track's elevation profile. Outside that area, GPX rides use
procedural scenery with [SRTM90m samples via OpenTopoData](https://www.opentopodata.org/datasets/srtm/)
where available. Use this for indoor riding only.

### Scenery sources

Open **Devices → Ride setup → Season** to switch between summer, early fall,
peak fall, early snow, and winter while riding. Auto follows the date in Park
City. The choice is saved in this browser. Bundled lidar and aerial scenery
change with the season; Google's photoreal tiles keep their original capture.
Lighting still controls the time of day. Turn on **Seasonal weather** for
summer thunderheads at midday and light snow at snowy elevations. Low quality
keeps the clouds and skips snow particles.

USGS 3DEP lidar covers the full centerlines of Guardsman Pass, Empire Pass, and
Kamas Loop, and about 75% of the Park City Town Loop. The Park City loop uses
aerial scenery from North Old Ranch Road through Trailside and most of Silver
Summit where the capture has no lidar. The terrain is lidar bare earth at about
0.75 m, and each tree sits at a real lidar crown, with its measured height and crown width. The
2023 Forest Service collection supplies classified vegetation. It informs the conifer,
aspen, and scrub render groups through vertical and radial crown profiles and return
penetration. Sparse crowns lean more on elevation, crown shape, and south-facing slope.
The 2018 statewide collections fill gaps and use the existing canopy-height rule,
since their unclassified returns did not support the same scoring. First-return
intensity is normalized to the source flight's 10th and 90th percentiles and logged
as a diagnostic. Near conifers have branch
whorls and crossed sprays; the distant trees use the same simplified mesh as before.
[See the close-up comparison from below.](docs/conifer-comparison.jpg)

Run `node scripts/capture-lidar.js` to rebuild `lidar/` from USGS 3DEP on AWS and
[The National Map](https://rockyweb.usgs.gov/vdelivery/Datasets/Staged/Elevation/LPC/Projects/UT_StatewideNCentral_2020_A20/UT_StatewideNCentral_2_2020/).
The Kamas gap uses classified LAS 1.4 returns from the 2020 Northern & Central Utah
QL1 Block 2 work unit (`UT_StatewideNCentral_2_2020`). Its horizontal CRS is
NAD83(2011) / UTM zone 12N (EPSG:6341), and its elevations are NAVD88 meters
(EPSG:5703, GEOID12B). Class 2 supplies bare earth; the capture uses raised
unclassified returns for canopy and excludes water, buildings, and noise.
Block 2 fills the Kamas Loop's remaining 1,830 corridor tiles and adds 11.35 MiB
to the bundled lidar.

The full rebuild downloads a large set of LAZ files and decodes the 2023 nodes
twice. Set `LIDAR_CACHE`
to a local scratch directory to reuse the LAZ downloads across passes and runs.
Set `LIDAR_OUTPUT` to a new directory to stage a capture without touching the bundled
tiles. By default the script stages every tile first and keeps the existing data if
the new set is missing any previously bundled tile. Tile format is unchanged.
For a gap-only capture, run `node scripts/capture-lidar.js --kamas-only` with
`LIDAR_OUTPUT` set. It stages only Kamas corridor tiles missing from the bundle.
To use a local copy of the 2020 files, set `KAMAS_LIDAR_CACHE` to a directory
containing `UT_StatewideNCentral_2_2020.vpc` and the selected `.laz` files.

For a stand-level check, run `node scripts/compare-lidar-stands.js <tile-directory> evaluation`.
The fixed, separate `calibration` and `evaluation` sites use the
[LANDFIRE 2023 Existing Vegetation Type](https://landfire.gov/node/5878) 30 m map.
One calibration site sits outside the bundled corridor. It was sampled directly from
the 2023 flight for calibration. The comparison counts crowns within 22 m of each point.
Reference pixels describe a
vegetation community, so the resulting agreement measures stand composition rather
than individual-tree accuracy. There are no independent scrub labels in this sample.

Ground cover, materials, and lighting are generated. The default Clear midday lighting
with the Peak fall season matches a September midday on the climb: aspen groves from
lime to gold, red and orange oak and maple scrub, standing dead conifers, cured tan
grass, and a cloudless sky. Pick the season and time of day under Settings. The aerial
tiles below still render the distant landscape, and the season's dry grade cures their
meadows toward ochre. The road keeps its double yellow and white
edge lines up to the Empire Pass lodges, then narrows to unmarked, worn asphalt.

Snow poles, some guardrails, timber chevrons on tight bends, curve warning signs, and
the summit rockfall fence are approximated from the route and lidar terrain; they are
not a survey of road safety features. Steep cuts near the road alternate between dirt
banks and rock. To refresh the bundled data, run `node scripts/capture-roadside.js`.
It queries the OpenStreetMap map API for mapped guardrails, traffic signs, road
tags, bridges, culverts, chairlifts and power lines near the built-in routes. The app
uses the bundled `roadside.json` offline and renders roadside details where lidar is
available.

Lidar requests prioritize the rider's current window and prefetch up to 800 m
along the route, with four requests at a time and at most 256 retained tiles.
Route changes and distance jumps discard stale requests. A covered position
uses authored scenery once its terrain window has committed.

With a Google Maps Platform API key, the ride streams
[Google Photorealistic 3D Tiles](https://developers.google.com/maps/documentation/tile/3d-tiles),
the textured 3D capture behind Google Earth, and keeps the rider on the captured
road surface. Enable the Map Tiles API, create a key, and paste it into
Settings → Google Maps key. The key stays in browser storage. You can also set
`VITE_GOOGLE_MAPS_API_KEY` in an untracked `.env.local` for local builds. Google bills
one root request per page load, and each one covers up to three hours of tile
streaming. To cap spending, set a daily quota on the Map Tiles API. Without a key,
or offline, the ride falls back to the bundled scenery below.

The offline scenery uses [USDA NAIP](https://gis.utah.gov/products/sgid/aerial-photography/naip/)
natural-color aerial photos from USGS and USDA services, and
[USGS 3DEP](https://www.usgs.gov/3d-elevation-program/about-3dep-products-services)
terrain. Each tile covers 0.02° per side with a 1024 × 1024 image and a 128 × 128
elevation grid. Inner and outer tiles store their photos as mipmapped KTX2
(Basis ETC1S). The browser transcodes them in workers to a GPU format it
supports, with an RGBA fallback. Building outlines come from
[UGRC Utah Building Footprints](https://gis.utah.gov/products/sgid/location/building-footprints/),
derived from Microsoft US Building Footprints and OpenStreetMap contributors,
and are distributed in `buildings.json` under [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/).
Building heights are estimated, and individual facades lack street-level 3D
detail. The pavement follows the GPS centerline with an estimated road width.
Captured road tags do not change the pavement.

An outer 3DEP layer extends the bundled landscape to about 15 km from the
routes. Its 0.08° tiles use 256 × 256 elevation samples, rendered with fewer
triangles at distance while retaining shared edges. Aerial tiles blend into
the wider landscape, and slope lighting follows the selected sky preset.
Beyond the lidar corridor, a mask derived from NAIP near-infrared imagery
places batches of distant trees and occasional rocks on steep, exposed ground.
These silhouettes estimate cover and shape; the mask does not identify
individual trees, species, or boulders. The app downloads these tiles as needed
and reuses saved copies during offline rides.

To regenerate these offline assets, run `node scripts/capture-scenery.js --refresh`,
`node scripts/capture-buildings.js`, and `node scripts/capture-landscape.js --refresh`.
Put the Basis Universal `basisu` executable on `PATH` for both tile capture
scripts, and FFmpeg on `PATH` for landscape capture. The capture tools use
public data services; rides use the locally bundled assets.

Use the power slider to ride without a trainer. Manual cadence is simulated.
Speed accounts for gravity and rolling resistance, plus altitude-adjusted drag,
drivetrain losses and a 9 kg bike. Set rider weight in **Devices**.

Choose a quality level in **Devices**. Auto adjusts the level during a ride using
recent frame times. Low, Medium and High stay fixed until you change them; the
selection is saved in this browser.

On supported browsers, an active ride asks the browser to keep the screen
awake. Switching away from the tab still pauses the ride. Choose **Resume**
when you return.

An unfinished ride saves to IndexedDB every five seconds of ride time and when
paused. After a reload it opens paused at the last saved position; choose
**Resume** to continue. Existing saved rides move to IndexedDB automatically.
Changing routes or selecting **Discard ride** removes the unfinished ride.
Select **End ride** to keep a partial activity, or finish the route, then use
**Download FIT**. The latest ended ride stays on this device. FIT files contain
simulated route position and speed and any available trainer or heart-rate
readings; manual cadence and power are not sensor readings. Storage limits or
browser storage errors appear on screen. The app asks the browser to keep saved
rides when it frees up space. Clearing browser data removes them.

### Workouts

Choose **Workout** on any route, enter your FTP in watts, and select the starter
session or import a `.zwo` file. The file stays on your device and import works
offline. The target and step countdown follow active ride time; pauses, hidden
tabs, and missing trainer power stop the clock. Selecting a workout starts it
at the current ride time. Changing routes or riding again restarts the selected
workout. A route can finish before the workout. Free ride has no power target.
Targets are on-screen guidance only; grade-based trainer control is unchanged.

The supported ZWO subset is cycling (`sportType` bike or omitted), with one
`workout` containing these steps:

| Step | Required attributes |
| --- | --- |
| `Warmup`, `Cooldown`, `Ramp` | `Duration`, `PowerLow`, `PowerHigh` |
| `SteadyState` | `Duration`, `Power` |
| `IntervalsT` | `Repeat`, `OnDuration`, `OffDuration`, `OnPower`, `OffPower` |
| `FreeRide` | `Duration` |

Durations are positive seconds and powers are FTP multipliers from 0 to 10.
Ramps interpolate from `PowerLow` to `PowerHigh`, including descending ramps.
Repeats alternate work and recovery, ending with recovery. The maximum workout
length is 24 hours and the maximum is 10,000 expanded steps. Supported metadata
is `author`, `name`, `description`, `sportType`, and `tags`. Other steps,
attributes, nested step content such as text events, and invalid values are
rejected with an error.

Workout selection and elapsed time are currently in memory and are not restored
with a saved ride. A future recorder integration can restore the selected
normalized workout (`name`, `steps`, `total`) and its elapsed active seconds,
then set the workout's start offset to restored ride time minus workout elapsed
time. FTP must also be restored with the ride.

Press **H** for a closer chase camera with the ride data hidden. **Space**
starts or pauses the ride in this view. **Esc** brings the data back.

Open **Garage** to pause and preview a new bike and kit. **Save look** applies
the selection to both chase views and stores it in this browser for offline
rides. **Cancel** or **Esc** discards the preview. **Reset to defaults** previews
the original look; save it to keep it. Missing or malformed saved data uses the
defaults; individual invalid options fall back without clearing valid ones.
The choices are cosmetic and leave rider weight, ride physics, and trainer
settings unchanged. Trainer cadence moves the pedals when a fresh reading is
available; manual power uses an estimated cadence.

## Bluetooth

Wake the trainer and wear the strap. Close any app controlling the trainer.
Select **Devices** and pair each sensor separately. A KICKR needs Bluetooth
FTMS with Indoor Bike Data and instantaneous power. Resistance also requires
FTMS indoor bike simulation support. Garmin straps need Bluetooth Heart Rate
Service. ANT+ only hardware and proprietary trainer protocols are unsupported.

Starting or resuming with a trainer requires a power sample less than four
seconds old. Zero watts is valid. When power stops arriving, the ride pauses
and keeps its progress. Fresh power makes the trainer ready; press **Resume**
to continue. If the trainer disconnects during a ride, the app pauses and
tries to reconnect for up to 30 seconds. Once fresh power returns, press
**Resume**. If the trainer stays disconnected, pair it again in **Devices**.
Choose **Use manual power** in **Devices** to cancel reconnecting and switch
to the slider.

Enable **Match resistance to grade** to allow trainer control. Virtual physics
use the full grade; trainer commands are capped at -5% and +10%. When
resistance was enabled before a disconnect, the app requests control again
and sends flat resistance after reconnecting. The app retries a failed grade
once if it is still current, skips superseded grades, and disconnects after
three consecutive unconfirmed grades. Pause and confirm the load eases before
disconnecting. A lost connection or abrupt app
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
weight validation, trainer readiness and recovery, offline reloads, and authored scenery with lighting switches.
The authored-scene regression repeats a lidar ride and compares renderer
resource counts and live WebGL buffers after warming the scene.
Browser failures retain screenshots,
videos, and traces in the workflow artifacts for seven days. Open the local
report with `npx playwright show-report`. Dependabot checks npm packages and
pinned Actions weekly.

Browser tests use software WebGL so they can run without a GPU. They exercise
the production UI; visual fidelity and real Bluetooth hardware need manual
checks in Chrome or Edge. Before changing trainer control, verify pairing,
grade limits, pause-to-flat behavior, and disconnect handling on hardware.
Trainer regression tests simulate BLE notifications and FTMS confirmations.
Cloud tests cannot verify physical load: on a trainer, check zero-watt readiness,
stop notifications and reconnect mid-ride, confirm progress stays paused until
Resume, and confirm the load eases on pause with commands limited to -5%/+10%.

Opening `/?test=1` enables `window.__veloTest.seek(meters)` and
`window.__veloTest.stats()` for repeatable scenery diagnostics. Normal URLs
leave this harness disabled. Test mode uses a 256 px shadow map to keep software
WebGL runs practical while exercising the same terrain and vegetation buffers.
If WebGL is interrupted, the ride pauses and its progress is saved. The scene
redraws when the browser restores WebGL. Select **Resume** to continue, or
reload to recover the saved ride if the scene stays blank.
Software Chromium checks resource growth;
reproducing a hardware-specific Edge crash still requires that browser and GPU.

## Code map

| File | Responsibility |
| --- | --- |
| `app.js` | Ride lifecycle, controls, telemetry, and sensor freshness |
| `ride.js` | Bundled routes, GPX parsing, route sampling, and power-based physics |
| `workout.js` | ZWO subset parsing and active-time workout targets |
| `climb.js` | Sampled route previews and remaining distance and elevation gain |
| `devices.js` | Web Bluetooth, FTMS trainer control, and heart-rate decoding |
| `world.js`, `rider.js` | Three.js ride scene, cyclist and bike model, and cameras |
| `scenery.js`, `scenery-grid.js` | Aerial terrain tiles and mapped buildings |
| `landscape-grid.js`, `landscape-detail.js` | Outer terrain coverage and distant vegetation and rock silhouettes |
| `land.js`, `roadside*.js` | Lidar terrain and roadside detail placement |
| `terrain.js` | Coarse elevation samples for the fallback skyline |
| `vite.config.js`, `sw.js` | Production build and offline asset caching |
| `*.test.js`, `tests/` | Unit tests and production-browser smoke tests |

## Roadmap and current limits

- [Recreate Park City terrain and streetscape from real-world references](https://github.com/pierceboggan/velo-utah/issues/2),
  including street-level landmarks and measured building and vegetation heights.
- [Add a rider garage](https://github.com/pierceboggan/velo-utah/issues/3) with bike
  options, kit choices, and saved appearance preferences.
- [Build a rider profile](https://github.com/pierceboggan/velo-utah/issues/4) with
  ride history, route personal bests, lifetime mileage, and offline persistence.

To contribute, describe the intended behavior in an issue, keep changes focused,
and run the unit tests and browser suite before opening a pull request. Include
screenshots or a short recording for visible changes. Route data licensing and
attribution are described above; third-party code retains its own licenses.
