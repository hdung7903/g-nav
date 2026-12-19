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

---------------------------------------------------------------------------------------------------
# Map view (raster tiles) — v2 contract

Goal: a real map (raster tiles) on the watch, north-up, user position centred (slightly below centre),
route line + next-turn marker drawn on top, compact turn card. Tap toggles map view ⇄ big-arrow view.

## Transport
Watch pulls tiles itself with ZML file pipeline: `BasePage.use(pagePlugin)` from
`@zeppos/zml/file-pipeline/page` and `BaseSideService.use(sidePlugin)` from `@zeppos/zml/file-pipeline/side`.
`const path = await this.downloadFile(url, { convertImage: true, timeout: 60000 })` → phone downloads the PNG,
converts it for the device, sends via BLE, resolves with the watch file path (usable as IMG `src`).
Caller owns the file: delete with `rmSync({ path })` from `@zos/fs` on eviction.
One download at a time (BLE is slow); priority: visible tiles first, then corridor tiles ahead on the route.

## Map config (BLE method `GET_MAP_CONFIG`, side service → watch)
response `{ ok: true, map: { urlTemplate, subdomains, zoom, attribution } }`
- `urlTemplate`: contains `{z}`, `{x}`, `{y}` and optionally `{s}` (subdomain) and `{r}` (retina suffix → "").
- Settings keys (setting app): `mapProvider` = `"carto-dark" | "carto-light" | "custom"` (default `carto-dark`),
  `mapCustomUrl` (template incl. any API key, e.g. MapTiler `https://api.maptiler.com/maps/streets-v2/256/{z}/{x}/{y}.png?key=KEY`),
  `mapZoom` = `"15" | "16" | "17"` (default `"16"`).
- Presets: carto-dark `https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png`, carto-light
  `https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}.png`, subdomains `["a","b","c","d"]`,
  attribution `"© OpenStreetMap © CARTO"`. Custom: attribution `"© OpenStreetMap"`.
- tile.openstreetmap.org is NOT offered (its usage policy forbids app bulk/prefetch use).

## Pure helpers (`shared/`, no Zepp imports, unit-tested)
`shared/mercator.js`
- `TILE = 256`
- `project(lat, lon, z)` → `{ x, y }` global pixel coords (Web Mercator, 256-px tiles)
- `unproject(x, y, z)` → `{ lat, lon }`
- `tileUrl(template, z, x, y, subdomains)` → string (subdomain picked deterministically by (x+y) % n)
`shared/tile-plan.js`
- `visibleTiles(center /*{x,y} global px*/, view /*{w,h, cx, cy} screen px; cx,cy = where center is drawn*/, z, margin = 0)`
  → `[{ z, x, y, key: "z/x/y", sx, sy }]` where sx,sy = screen position of the tile's top-left corner.
- `corridorTiles(points /*[[lat,lon]]*/, z, fromIndex = 0, bufferTiles = 1, maxTiles = 200)`
  → `[{ z, x, y, key }]` unique, ordered along the route starting at `fromIndex`.
- `createTileCache({ capacity = 48, download /*(tile)=>Promise<path>*/, remove /*(path)=>void*/, onReady /*(tile, path)=>void*/ })`
  → `{ want(tilesInPriorityOrder), get(key) → path|undefined, clear() }`
  `want()` replaces the pending queue (keeping order, skipping cached / in-flight), runs downloads strictly one
  at a time, calls `onReady` when each lands, evicts least-recently-wanted entries beyond capacity (calls
  `remove(path)`), never evicts tiles in the latest `want` list's first `capacity/2` entries, retries a failed
  tile at most 2 times with backoff, and stops calling back after `clear()`.

## Watch rendering (page)
- Screen 390×450. User drawn at (195, 260). Tiles = IMG widgets (pool of ~12) positioned via
  `setProperty(hmUI.prop.MORE, { x, y, src })`; hidden when not needed; missing tiles show the black background.
- Route overlay: one CANVAS widget full-screen on top of tiles; on each fix `clear()` then draw the visible route
  polyline (projected, width ~8, colour 0x00C853), the next manoeuvre point (white circle) and the user marker
  (blue circle with white ring). Destination = red circle.
- Turn card: top band (dark, ~110 px): small arrow (96×96, `assets/common.s/arrows_small/<type>.png`), distance,
  road name. Bottom band: remaining distance · ETA · attribution (tiny, grey).
- Tile requests: on every fix → `cache.want([...visibleTiles(margin 1), ...corridorTiles(ahead from current
  segment, limited to ~40)])`; after a route arrives prefetch the corridor.

## Map view — review follow-ups
- Want list = `planWant(visible, corridor, 48)` (≤ capacity − 4); cache protects every wanted tile; `pause()`
  during GET_ROUTE.
- GET_MAP_CONFIG retried (10 s, 30 s, then 60 s) and re-requested after each new route; cache recreated if config changed.
- API keys never leave the phone: GET_MAP_CONFIG is opaque for every provider (`urlTemplate`
  `https://tiles.znav.invalid/{z}/{x}/{y}.png`, `subdomains: []`). The side service wraps `this.download` (used by the
  ZML file-pipeline plugin), strictly parses that URL, range-checks z/x/y, and rebuilds the real URL from the current
  settings (`{s}` → `(x+y)%n`). Other `znav.invalid` URLs are rejected (throw -> failed transfer); unrelated URLs pass through.
- Custom `{s}` → phone-side subdomains a–c (only as a leading host label); tile.openstreetmap.{org,fr,de} / tile.osm.org (and subdomains) blocked (`OSM_TILE_POLICY`).
- `map.warning` shown on watch (10 s) and `mapWarning` in settings. Stale `zml-download-*` files removed at startup.
- `map.rev`: non-secret 32-bit hash of the effective tile source + zoom; the watch recreates its cache when it changes
  (needed because the opaque template is identical for every provider). `{r}` is expanded to "" on the phone.
- Tile download failures for rebuilt URLs reach the watch only as "Tile download failed" (no platform message).
- Tile timeout 45 s (download + convert + BLE); all retired caches must be idle before a new cache resumes.
