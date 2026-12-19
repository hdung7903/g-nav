import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { decodePolyline, encodePolyline } from '../lib/polyline.js'
import { simplifyIndices } from '../lib/simplify.js'
import { convertRoute, mapManeuver } from '../lib/route-convert.js'
import { parsePhoton, parseNominatim, geocode } from '../geocode.js'
import { getRoute, buildUrl } from '../route.js'

const fx = JSON.parse(readFileSync(new URL('./fixtures/osrm-hanoi-car.json', import.meta.url)))
const dest = { name: 'Test', lat: 21.038, lon: 105.801 }

test('polyline6 decode known value / roundtrip', () => {
  const pts = [[21.027815, 105.834165], [21.0279, 105.83425], [-12.123456, -77.5]]
  const dec = decodePolyline(encodePolyline(pts))
  assert.equal(dec.length, 3)
  dec.forEach((p, i) => { assert.ok(Math.abs(p[0] - pts[i][0]) < 1e-6); assert.ok(Math.abs(p[1] - pts[i][1]) < 1e-6) })
  // classic precision-5 example
  const g = decodePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@', 5)
  assert.deepEqual(g, [[38.5, -120.2], [40.7, -120.95], [43.252, -126.453]])
})

test('douglas-peucker keeps forced points and drops collinear', () => {
  const pts = [[0, 0], [0.00001, 0.0001], [0, 0.0002], [0.00001, 0.0003], [0, 0.0004]]
  assert.deepEqual(simplifyIndices(pts, 5), [0, 4])
  assert.deepEqual(simplifyIndices(pts, 5, [2]), [0, 2, 4])
})

test('maneuver mapping', () => {
  assert.deepEqual(mapManeuver({ type: 'turn', modifier: 'sharp left' }), { type: 'sharp-left' })
  assert.deepEqual(mapManeuver({ type: 'fork', modifier: 'right' }), { type: 'slight-right' })
  assert.deepEqual(mapManeuver({ type: 'roundabout', exit: 3 }), { type: 'roundabout', exit: 3 })
  assert.equal(mapManeuver({ type: 'new name', modifier: 'straight' }), null)
  assert.equal(mapManeuver({ type: 'continue', modifier: 'straight' }), null)
  assert.deepEqual(mapManeuver({ type: 'continue', modifier: 'left' }), { type: 'left' })
  assert.deepEqual(mapManeuver({ type: 'end of road', modifier: 'uturn' }), { type: 'uturn' })
  assert.deepEqual(mapManeuver({ type: 'off ramp', modifier: 'slight right' }), { type: 'slight-right' })
})

test('convertRoute on Hanoi fixture', () => {
  const r = convertRoute(fx, dest, 'car')
  assert.equal(r.profile, 'car')
  assert.equal(r.distance, Math.round(fx.routes[0].distance))
  assert.ok(r.points.length >= 2 && r.points.length <= 600)
  const types = r.steps.map((s) => s.type)
  assert.deepEqual(types, ['depart', 'right', 'left', 'right', 'arrive'])
  assert.equal(r.steps[0].i, 0)
  assert.equal(r.steps.at(-1).i, r.points.length - 1)
  for (let k = 1; k < r.steps.length; k++) assert.ok(r.steps[k].i >= r.steps[k - 1].i)
  for (const s of r.steps) assert.equal(typeof s.name, 'string')
  // step point is near the OSRM maneuver location
  const raw = fx.routes[0].legs[0].steps[1].maneuver.location
  const p = r.points[r.steps[1].i]
  assert.ok(Math.abs(p[0] - raw[1]) < 1e-3 && Math.abs(p[1] - raw[0]) < 1e-3)
  // 5 decimals
  for (const [a, b] of r.points) assert.equal(a, Math.round(a * 1e5) / 1e5)
  assert.ok(JSON.stringify(r).length < 8000)
})

test('point cap is enforced', () => {
  const pts = []
  for (let i = 0; i < 3000; i++) pts.push([21 + i * 1e-4, 105 + Math.sin(i / 7) * 3e-3])
  const osrm = { code: 'Ok', routes: [{ distance: 1000, duration: 100, geometry: encodePolyline(pts), legs: [{ steps: [
    { name: 'a', maneuver: { type: 'depart', location: [pts[0][1], pts[0][0]] } },
    { name: 'b', maneuver: { type: 'arrive', location: [pts[2999][1], pts[2999][0]] } }] }] }] }
  const r = convertRoute(osrm, dest, 'foot', { tolerance: 0.5 })
  assert.ok(r.points.length <= 600)
})

test('non-Ok -> NO_ROUTE', async () => {
  assert.throws(() => convertRoute({ code: 'NoRoute' }, dest, 'foot'), /NO_ROUTE/)
  await assert.rejects(getRoute({ lat: 1, lon: 1 }, dest, 'foot', async () => ({ code: 'NoRoute' })), /NO_ROUTE/)
  await assert.rejects(getRoute({ lat: 1, lon: 1 }, dest, 'foot', async () => { throw new Error('boom') }), /NETWORK/)
  const r = await getRoute({ lat: 21.0278, lon: 105.8342 }, dest, 'car', async () => fx)
  assert.equal(r.steps.at(-1).type, 'arrive')
  assert.match(buildUrl('bike', { lat: 1, lon: 2 }, { lat: 3, lon: 4 }), /routed-bike.*\/2,1;4,3\?/)
})

test('geocode parsing + fallback', async () => {
  const ph = { features: [{ properties: { name: 'Ho Guom', street: 'Dinh Tien Hoang', city: 'Hanoi', country: 'Vietnam' }, geometry: { coordinates: [105.85, 21.03] } }] }
  assert.deepEqual(parsePhoton(ph), [{ name: 'Ho Guom, Dinh Tien Hoang, Hanoi, Vietnam', lat: 21.03, lon: 105.85 }])
  assert.deepEqual(parseNominatim([{ lat: '1.5', lon: '2.5', display_name: 'X' }]), [{ name: 'X', lat: 1.5, lon: 2.5 }])
  const urls = []
  const res = await geocode('abc', null, async (u) => {
    urls.push(u)
    if (u.includes('photon')) throw new Error('down')
    return [{ lat: '1', lon: '2', display_name: 'N' }]
  })
  assert.equal(res[0].name, 'N')
  assert.equal(urls.length, 2)
})
