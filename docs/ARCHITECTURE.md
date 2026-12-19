# ZNav — turn-by-turn navigation for Zepp OS (Amazfit Active 2 Square + iPhone)

Target device: Amazfit Active 2 (Square), Zepp OS 5, **API level 4.2**, screen **390 x 450** (square),
deviceSource 10223872 (CN) / 10223873 / 10223875. Phone: iPhone running the official Zepp app.

## Why this design
iOS forbids third-party apps from reading other apps' notifications, so the Android
"mirror Google Maps notifications" approach (G Navigation, StarPath) is impossible.
Instead the watch app navigates itself:

1. **Setting app** (`setting/`, rendered inside the Zepp app on the iPhone): user searches a
   destination and picks a travel profile. Stored in `settingsStorage`.
2. **Side service** (`app-side/`, runs inside the Zepp app on the phone): geocodes the query
   (Photon), fetches the route (OSRM), converts it to the compact format below, and answers
   watch requests over BLE (ZML messaging).
3. **Device app** (`app.js`, `page/`, `shared/`): reads watch GPS, requests the route once,
   then runs the navigation engine **fully on the watch** (works even if the Zepp app is
   suspended in background on iOS). Only re-contacts the phone for a reroute.

## Directory ownership (one worker per area — do not edit other areas)
| Path | Owner | Content |
|---|---|---|
| `shared/` + `test/` | core worker | Pure ES-module JS, **no Zepp imports**: geo math, nav engine, protocol constants. Unit tests with `node --test`. |
| `app-side/`, `setting/` | phone worker | Side service + Settings App. |
| `app.json`, `app.js`, `page/`, `assets/`, `package.json`, `utils/` | device worker | Zeus project scaffold, watch UI, GPS, vibration, messaging client. |
| `docs/` | lead | This contract. |

## Settings storage keys (`settingsStorage`, written by setting app, read by side service)
- `destination`: JSON string `{"name": string, "lat": number, "lon": number}`
- `profile`: `"foot" | "bike" | "car"` (default `"foot"`)
- `searchQuery`: last query string (setting-app internal)
- `searchStatus`: `searching | ok | empty | error` (written by side service for the setting UI)
- `searchResults`: JSON array of `{name, lat, lon}` (setting-app internal; side service fills it
  when `searchQuery` changes via `settings.settingsStorage.addListener('change', …)`)

## BLE protocol (ZML `request` from device → side service `onRequest`)
All requests: `{ method: string, params?: object }`. All responses: `{ ok: true, ... } | { ok: false, error: string }`.

### `GET_ROUTE`
params: `{ from: { lat, lon } }` (destination & profile are taken from settings storage)
response: `{ ok: true, route: Route }`, errors: `"NO_DESTINATION" | "NO_ROUTE" | "NETWORK" | "BAD_REQUEST" | "INTERNAL"`

### `GET_DESTINATION`
response: `{ ok: true, destination: {name,lat,lon} | null, profile }`

### Route (compact format, keep JSON small: aim < 8 KB)
```js
{
  dest: { name: string, lat: number, lon: number },
  profile: "foot" | "bike" | "car",
  distance: number,          // metres, total
  duration: number,          // seconds, total
  points: [[lat, lon], ...], // simplified polyline (Douglas-Peucker ~5 m, max 600 pts), 5 decimals
  steps: [                   // one per manoeuvre, in order; first is "depart", last is "arrive"
    { i: number,             // index into points where the manoeuvre happens
      type: ManeuverType,
      name: string,          // road name AFTER the manoeuvre ("" if unknown)
      exit?: number }        // roundabout exit number
  ]
}
```
`ManeuverType` (exported as `MANEUVER` in `shared/protocol.js`):
`depart, straight, slight-left, left, sharp-left, slight-right, right, sharp-right, uturn, roundabout, arrive`.

## Nav engine API (`shared/nav-engine.js`)
```js
import { createNavigator } from '../shared/nav-engine.js'
const nav = createNavigator(route, {
  offRouteMeters: 40,   // distance from polyline to count as off-route
  offRouteSamples: 3,   // consecutive samples needed before status becomes off-route
  arriveMeters: 20,
  prepareMeters: 150,   // alert "prepare" once when crossing this distance to next step
  nowMeters: 30,        // alert "now" once when crossing this distance to next step
  offRouteExitMeters: 24, // hysteresis: leave off-route only below this (default offRouteMeters*0.6)
  approachTimeoutMs: 120000, // approach with no >=10 m progress toward the route for this long -> off-route, alert "approach-timeout" (fix.time ms, default Date.now())
  nowRearmMeters: 60,     // re-arm "now" once distToStep > nowMeters + this
  approachDivergeMeters: 50, // approach distance to route grew this much over its minimum -> off-route
})
const state = nav.update({ lat, lon, accuracy })   // call on every GPS fix
// state = {
//   status: "navigating" | "off-route" | "arrived",
//   step: { type, name, exit? } ,   // the NEXT manoeuvre to show
//   stepIndex: number,
//   distToStep: number,            // metres along route to next manoeuvre
//   distRemaining: number,         // metres along route to destination
//   offRouteDistance: number,      // metres from polyline
//   approaching: boolean,          // true until first within offRouteMeters of the route (no off-route alerts;
//                                  // distToStep/distRemaining include straight-line distance to points[0])
//   alert: null | "prepare" | "now" | "off-route" | "arrived"   // edge-triggered, fires once
// }
nav.reset(newRoute)
```
Also exported from `shared/geo.js`: `haversine(a, b)`, `projectOnSegment(p, a, b)`, `formatDistance(m)` → `"350 m" | "1.2 km"`.

## Watch behaviour (device worker)
- Page `page/nav/index.js`: on start, GPS `Geolocation.start()`; wait for status `A`; send `GET_ROUTE`.
- Big manoeuvre arrow (pre-rendered PNGs in `assets/common.s/arrows/<type>.png`), distance to step,
  road name, remaining distance/ETA; screen kept on during navigation.
- Vibrate on `prepare` (short), `now` (strong), `off-route`; on `off-route` auto-request a new route
  (debounced, ≥ 20 s between reroutes).
- States: waiting for GPS, loading route, error (with retry), navigating, arrived.

## Implementation notes
- Nav engine starts at `stepIndex = 1` (skips the leading `depart`) so the first thing shown is the first real turn.
- Side service ignores unknown request methods (no reply) so ZML built-in plugins can handle theirs.
- Side `fetch` is called in Zepp's object form `fetch({ url, method, headers })`.
- Tests: `npm test`. Build: `npx zeus build` (produces `dist/*.zab`).
- Nav engine progress may move backwards (U-turn): backward moves < 30 m are ignored as jitter, 2 consecutive
  backward fixes are accepted; `stepIndex` is recomputed from progress each update and alerts re-arm on going back.
- GPS gap > `maxJumpMeters` (150 m) triggers a global re-localisation.
- Watch reroute uses exponential backoff 20 s → 120 s while staying off-route; resets once back on route.
- Side service unknown request methods get no reply; unexpected conversion bugs return `INTERNAL`.
- Approach phase: arrival is checked by straight-line distance to the destination; joining the route prefers the
  earliest segment (within 15 m of the nearest) so loop routes start at the beginning.
- prepare/now alerts re-arm within a step only after moving back beyond `prepareMeters` (or stepIndex decreasing).
- Watch: request rejection (BLE/timeout) -> "No connection"; exceptions in local handling -> "Watch app error".
