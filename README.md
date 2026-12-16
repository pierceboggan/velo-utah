# Velo Utah

An installable desktop cycling simulator for Chrome or Edge on macOS and Windows.
Use Node.js 22.12+ and run these commands on the computer near your bike:

```sh
npm ci
npm start
```

Open `http://localhost:4173` in Chrome or Edge, then choose **Install Velo Utah** in
the browser's app menu. Keep hardware acceleration enabled for WebGL 2. The first
production load caches the app for offline use. Run `npm start` again and reopen
the app to pick up a new build.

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

For development use `npm run dev`. Run `npm test` for physics and Bluetooth
protocol checks, and `npm run build` for production assets.