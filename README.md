# Velo Utah

[![CI](https://github.com/pierceboggan/velo-utah/actions/workflows/ci.yml/badge.svg)](https://github.com/pierceboggan/velo-utah/actions/workflows/ci.yml)

**Ride Park City's biggest climbs and prettiest views without leaving your garage.**

Choose a route, set your power, and ride. Velo Utah works with a Bluetooth smart
trainer or the on-screen power slider, and its scenery is saved for offline rides.

![Velo Utah ride preview](docs/demo.png)

**[Watch the full demo](docs/demo.webm)**
The video shows route selection, simulated power, the close chase camera, and
device setup. It does not verify physical trainer pairing.

### Screenshots

| | |
| --- | --- |
| ![Climbing Guardsman Pass at golden hour with ride data showing distance to the summit](docs/ride-guardsman-golden-hour.jpg) | ![Golden aspens along Empire Pass in peak fall](docs/empire-pass-peak-fall.jpg) |
| Guardsman Pass at golden hour, with the distance and gain left to the summit | Empire Pass in peak fall |
| ![Early snow on the upper slopes of Guardsman Pass under a clear sky](docs/guardsman-early-snow.jpg) | ![The Kamas Loop at dawn under high clouds](docs/kamas-loop-dawn.jpg) |
| Early snow on Guardsman Pass | Kamas Loop at dawn |

Captured from a production build with **High** quality. Press **H** during a ride
to hide the ride data, as in the last three shots.

## Start riding

### Quick start

Use Node.js 22.12 or newer and npm.

```sh
npm ci
npm start
```

Open **http://localhost:4173**. In Chrome or Edge, open the browser menu and choose
**Install Velo Utah** for app-like and offline use.

No account or API key is needed for the bundled experience.

### Your first ride

1. Choose a route with the route name at the top right.
2. Open **Devices** to connect a trainer or heart-rate sensor.
3. Set rider weight and choose a quality level.
4. Select **Start ride**.

You can also use the manual power slider. It is enough to explore routes without
Bluetooth hardware.

## The routes

- **Guardsman Pass** - a steady paved climb toward the summit
- **Empire Pass** - a shorter route beginning in Park City's historic district
- **Kamas Loop** - a longer ride through Kamas and Browns Canyon
- **Park City Town Loop** - a mixed ride from Park City through Canyons and Quinn's Junction

Imported GPX files work too. A GPX needs a continuous track with elevation data.
Your file stays in your browser.

## Bike and trainer

Velo Utah supports Bluetooth FTMS smart trainers and Bluetooth heart-rate straps
in Chrome or Edge.

- Wake and disconnect your trainer from any controlling app.
- Open **Devices** and pair the trainer and heart-rate sensor separately.
- Use **Match resistance to grade** if your trainer supports it.
- Choose **Use manual power** if you want to ride without a trainer.

KICKR and compatible trainers need FTMS Indoor Bike Data and instantaneous power.
Resistance needs FTMS indoor bike simulation support. Garmin straps need the
Bluetooth Heart Rate Service.

The app uses fresh sensor readings to keep the ride active. If power stops
arriving or the trainer disconnects, the ride pauses. Press **Resume** after
fresh power returns or when you switch back to manual power.

Trainer control is limited to -5% through +10% grade. If resistance behaves
unexpectedly, stop pedaling and check the trainer before resuming.

Bluetooth needs a secure connection: use localhost or serve Velo Utah over HTTPS.

## Make it yours

### Garage

Open **Garage** to change the bike, kit, helmet, socks, shoes, and rider
appearance. **Save look** keeps the choice in this browser.

![The Garage dialog with a live 3D preview of the rider and bike next to frame, wheel, and kit options](docs/garage.jpg)

### Workouts

Open **Workout** to enter your FTP and choose a starter session or import a ZWO
file. ZWO imports stay on your device.

Supported workout steps include warmups, cooldowns, ramps, steady intervals,
repeating intervals, and free rides.

### Ride companions

Add a pace partner in **Devices** and set a target in watts per kilogram. A
second rider shows how far ahead or behind you are.

If you have a completed local ride, Velo Utah can replay it alongside you. Both
companions pause with your ride and do not change its resistance or physics.

### Ride controls

| Control | Action |
| --- | --- |
| **Start ride** or **Resume** | Start or continue |
| **Pause** | Pause the ride |
| **H** | Hide ride data and use the closer camera |
| **Space** | Start or pause while the ride data is hidden |
| **Esc** | Bring ride data back |

The app keeps an unfinished ride on this device and saves progress every five
seconds of ride time. A reload opens the saved position paused. At the end,
choose **Download FIT** to export the ride.

## Scenery and seasons

The bundled routes use real road data and terrain. Lidar, aerial photography, and
generated details bring the landscape to life around the road.

In **Devices → Ride setup → Season**, choose:

- Summer
- Early fall
- Peak fall
- Early snow
- Winter

The scenery can match the current Park City date automatically. Turn on
**Seasonal weather** for seasonal clouds and snow.

With a Google Maps Platform key, you can add photorealistic 3D tiles. Enable the
Map Tiles API, create a daily spending quota, and add the key in
**Devices → Ride setup → Google Maps key**. The key remains in browser storage.

Without an API key or internet connection, Velo Utah falls back to its bundled
scenery. The app shell is cached after installation. Frequently visited scenery
is saved as you ride; unvisited areas may appear simpler when offline.

## Data and offline storage

Velo Utah has no account or backend. It stores these items in your browser:

- Rider and garage settings
- Unfinished and completed rides
- Imported GPX and ZWO files
- Scenery tiles
- Optional Google Maps API key

Clearing browser data removes this information.

## Development

```sh
npm ci
npm run dev
```

Vite usually serves the app at **http://localhost:5173**.

| Command | Purpose |
| --- | --- |
| `npm test` | Run unit tests |
| `npm run test:coverage` | Run unit tests with coverage |
| `npm run test:e2e` | Run browser tests against a production build |
| `npm run test:e2e:ui` | Open the interactive browser test runner |
| `npm run build` | Create the production build |
| `npm start` | Build and serve the production app |
| `npm run demo` | Regenerate the README screenshot and recording |

Before the browser tests, install Chromium:

```sh
npx playwright install chromium
```

On Linux:

```sh
npx playwright install --with-deps chromium
```

The service worker is enabled only in production builds. To check offline behavior,
build the app and use `npm run preview`.

```sh
npm run build
npm run preview
```

Deploy the contents of `dist/` to a static HTTPS host at the domain root.

GitHub Actions runs unit tests, production builds, and Chromium smoke tests on
Node 22 and 24. Browser failures retain screenshots, videos, and traces.

## Data sources and attribution

Roads and routes come from OpenStreetMap. Terrain uses USGS 3DEP and included
lidar data. Aerial imagery comes from USDA NAIP. Building footprints come from
the Utah Geospatial Resource Center.

- [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) - road data
- [USGS 3DEP](https://www.usgs.gov/3d-elevation-program) - elevation and lidar
- [USDA NAIP](https://gis.utah.gov/products/sgid/aerial-photography/naip/) - aerial photography
- [UGRC Utah Building Footprints](https://gis.utah.gov/products/sgid/location/building-footprints/) - building footprints
- [BRouter](https://brouter.de/) - bundled riding routes
- [Google Photorealistic 3D Tiles](https://developers.google.com/maps/documentation/tile/3d-tiles) - optional scenery

The adapted road and scenery data are distributed with the project. See the
source files for route-specific license notes.
