import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { encodePolyline } from '../lib/polyline.js'
import { convertRoute } from '../lib/route-convert.js'
import { getRoute } from '../route.js'
import { createHandler } from '../handler.js'
import { fetchJson } from '../lib/http.js'

const fx = JSON.parse(readFileSync(new URL('./fixtures/osrm-hanoi-car.json', import.meta.url)))
const dest = { name: 'D', lat: 21, lon: 105 }

// Build an OSRM response from per-step point lists (consecutive steps share boundary points).
function build(stepDefs) {
  const all = []
  const steps = stepDefs.map((d, k) => {
    const pts = d.pts
    all.push(...(k === 0 ? pts : pts.slice(1)))
    return { name: d.name || '', geometry: encodePolyline(pts), maneuver: { ...d.m, location: [pts[0][1], pts[0][0]] } }
  })
  return { code: 'Ok', routes: [{ distance: 100, duration: 10, geometry: encodePolyline(all), legs: [{ steps }] }] }
}
const line = (la0, lo0, n, dla, dlo) => Array.from({ length: n }, (_, i) => [la0 + i * dla, lo0 + i * dlo])

function check(r) {
  let last = 0
  for (const s of r.steps) {
    assert.ok(Number.isInteger(s.i) && s.i >= last && s.i <= r.points.length - 1)
    last = s.i
  }
  assert.equal(r.steps.at(-1).type, 'arrive')
  assert.equal(r.steps.at(-1).i, r.points.length - 1)
}

test('roundabout and rotary keep exit numbers', () => {
  const a = line(21, 105, 10, 1e-4, 0)
  const b = line(a[9][0], 105, 10, 0, 1e-4)
  const c = line(b[9][0], b[9][1], 10, 1e-4, 0)
  const r = convertRoute(build([
    { pts: a, m: { type: 'depart' } },
    { pts: b, m: { type: 'roundabout', exit: 2, modifier: 'right' } },
    { pts: c, m: { type: 'exit roundabout', modifier: 'right' } },
    { pts: [c[9], [c[9][0] + 1e-4, c[9][1]]], m: { type: 'rotary', exit: 3 } },
    { pts: [[c[9][0] + 1e-4, c[9][1]], [c[9][0] + 2e-4, c[9][1]]], m: { type: 'arrive' } },
  ]), dest, 'car')
  assert.deepEqual(r.steps.map((s) => [s.type, s.exit]), [['depart', undefined], ['roundabout', 2], ['roundabout', 3], ['arrive', undefined]])
  check(r)
})

test('fork and end of road', () => {
  const a = line(21, 105, 10, 1e-4, 0)
  const b = line(a[9][0], 105, 10, 0, 1e-4)
  const c = line(b[0][0], b[9][1], 10, 1e-4, 0)
  const r = convertRoute(build([
    { pts: a, m: { type: 'depart' } },
    { pts: b, m: { type: 'fork', modifier: 'left' } },
    { pts: c, m: { type: 'end of road', modifier: 'right' } },
    { pts: [c[9], [c[9][0] + 1e-4, c[9][1]]], m: { type: 'arrive' } },
  ]), dest, 'foot')
  assert.deepEqual(r.steps.map((s) => s.type), ['depart', 'slight-left', 'right', 'arrive'])
  check(r)
})

test('loop route (start == end) keeps every step at its own index', () => {
  const sq = [[21, 105], [21.001, 105], [21.001, 105.001], [21, 105.001], [21, 105]]
  const defs = []
  const mans = [{ type: 'depart' }, { type: 'turn', modifier: 'right' }, { type: 'turn', modifier: 'right' }, { type: 'turn', modifier: 'right' }]
  for (let k = 0; k < 4; k++) {
    // several intermediate points per side
    const [p, q] = [sq[k], sq[k + 1]]
    defs.push({ pts: Array.from({ length: 6 }, (_, i) => [p[0] + ((q[0] - p[0]) * i) / 5, p[1] + ((q[1] - p[1]) * i) / 5]), m: mans[k] })
  }
  defs.push({ pts: [sq[4], sq[4]], m: { type: 'arrive' } })
  const r = convertRoute(build(defs), dest, 'foot')
  assert.deepEqual(r.steps.map((s) => s.type), ['depart', 'right', 'right', 'right', 'arrive'])
  assert.equal(new Set(r.steps.map((s) => s.i)).size, 5)
  check(r)
  assert.deepEqual(r.points[r.steps[2].i], [21.001, 105.001])
})

test('fallback without step geometry still maps in order on a loop', () => {
  const o = build([
    { pts: line(21, 105, 6, 2e-4, 0), m: { type: 'depart' } },
    { pts: line(21.001, 105, 6, 0, 2e-4), m: { type: 'turn', modifier: 'right' } },
    { pts: line(21.001, 105.001, 6, -2e-4, 0), m: { type: 'turn', modifier: 'right' } },
    { pts: [[21, 105.001], [21, 105]], m: { type: 'turn', modifier: 'right' } },
    { pts: [[21, 105], [21, 105]], m: { type: 'arrive' } },
  ])
  for (const s of o.routes[0].legs[0].steps) delete s.geometry
  const r = convertRoute(o, dest, 'foot')
  assert.equal(new Set(r.steps.map((s) => s.i)).size, 5)
  check(r)
})

test('empty / degenerate geometry -> NO_ROUTE', async () => {
  for (const geometry of ['', encodePolyline([[21, 105]]), { coordinates: [] }]) {
    const o = { code: 'Ok', routes: [{ distance: 1, duration: 1, geometry, legs: [{ steps: [] }] }] }
    assert.throws(() => convertRoute(o, dest, 'foot'), (e) => e.code === 'NO_ROUTE')
  }
  const o = { code: 'Ok', routes: [{ distance: 1, duration: 1, geometry: '', legs: [] }] }
  await assert.rejects(getRoute({ lat: 1, lon: 1 }, dest, 'foot', async () => o), /^Error: NO_ROUTE$/)
})

test('unexpected exception -> INTERNAL (not NO_ROUTE)', async () => {
  const logs = []
  const orig = console.log
  console.log = (m) => logs.push(m)
  try {
    const bad = { code: 'Ok', routes: [{ distance: 1, duration: 1, geometry: encodePolyline([[1, 1], [2, 2]]), legs: [{ steps: [{ maneuver: null, geometry: 5 }, null] }] }] }
    await assert.rejects(getRoute({ lat: 1, lon: 1 }, dest, 'foot', async () => bad), /INTERNAL/)
  } finally { console.log = orig }
  assert.equal(logs.length, 1)
})

test('fixture step indices valid and maneuvers exact', () => {
  const r = convertRoute(fx, dest, 'car')
  check(r)
  const man = fx.routes[0].legs[0].steps.filter((s) => ['turn', 'depart'].includes(s.maneuver.type) && s.maneuver.type !== 'depart')
  man.forEach((s, k) => {
    const p = r.points[r.steps[k + 1].i]
    assert.ok(Math.abs(p[0] - s.maneuver.location[1]) < 2e-5 && Math.abs(p[1] - s.maneuver.location[0]) < 2e-5)
  })
})

test('handler', async () => {
  const store = { destination: JSON.stringify({ name: 'D', lat: 21.038, lon: 105.801 }), profile: 'car' }
  const h = createHandler({ getItem: (k) => store[k], fetchJson: async () => fx })
  const call = (req) => new Promise((resolve) => {
    const ret = h.onRequest(req, (err, v) => resolve(v))
    if (ret === undefined && !['GET_ROUTE', 'GET_DESTINATION'].includes(req.method)) resolve('no-reply')
  })
  assert.deepEqual(await call({ method: 'GET_DESTINATION' }), { ok: true, destination: { name: 'D', lat: 21.038, lon: 105.801 }, profile: 'car' })
  assert.equal(await call({ method: 'OTHER' }), 'no-reply')
  assert.deepEqual(await call({ method: 'GET_ROUTE', params: {} }), { ok: false, error: 'BAD_REQUEST' })
  const ok = await call({ method: 'GET_ROUTE', params: { from: { lat: 21.0278, lon: 105.8342 } } })
  assert.equal(ok.ok, true)
  assert.equal(ok.route.profile, 'car')
  assert.deepEqual(h.getLastFrom(), { lat: 21.0278, lon: 105.8342 })
  delete store.destination
  assert.deepEqual(await call({ method: 'GET_ROUTE', params: { from: { lat: 1, lon: 2 } } }), { ok: false, error: 'NO_DESTINATION' })
  store.destination = { lat: 1, lon: 2 }
  const mk = (f) => createHandler({ getItem: (k) => store[k], fetchJson: f })
  const run = (hh) => new Promise((resolve) => hh.onRequest({ method: 'GET_ROUTE', params: { from: { lat: 1, lon: 1 } } }, (e, v) => resolve(v)))
  assert.deepEqual(await run(mk(async () => { throw new Error('HTTP 500') })), { ok: false, error: 'NETWORK' })
  assert.deepEqual(await run(mk(async () => ({ code: 'NoRoute' }))), { ok: false, error: 'NO_ROUTE' })
})

test('http.fetchJson with stubbed global fetch', async () => {
  const orig = globalThis.fetch
  try {
    let seen
    globalThis.fetch = async (o) => { seen = o; return { status: 200, body: '{"a":1}' } }
    assert.deepEqual(await fetchJson('http://x'), { a: 1 })
    assert.equal(seen.url, 'http://x')
    assert.equal(seen.method, 'GET')
    globalThis.fetch = async () => ({ status: 200, body: { b: 2 } })
    assert.deepEqual(await fetchJson('http://x'), { b: 2 })
    globalThis.fetch = async () => ({ status: 500, body: 'err' })
    await assert.rejects(fetchJson('http://x'), /HTTP 500/)
  } finally { globalThis.fetch = orig }
})

test('fallback without step geometry handles dense geometry (> 200 points between steps)', () => {
  const o = build([
    { pts: line(21, 105, 400, 5e-5, 0), m: { type: 'depart' } }, // ~2.2 km, ~5.5 m spacing
    { pts: line(21 + 399 * 5e-5, 105, 300, 0, 5e-5), m: { type: 'turn', modifier: 'right' } },
    { pts: [[21 + 399 * 5e-5, 105 + 299 * 5e-5], [21 + 399 * 5e-5, 105 + 299 * 5e-5]], m: { type: 'arrive' } },
  ])
  for (const s of o.routes[0].legs[0].steps) delete s.geometry
  const r = convertRoute(o, dest, 'foot')
  check(r)
  const turn = r.steps.find((s) => s.type === 'right')
  assert.ok(turn, 'right turn kept')
  const p = r.points[turn.i]
  assert.ok(Math.abs(p[0] - (21 + 399 * 5e-5)) < 2e-5 && Math.abs(p[1] - 105) < 2e-5, `turn at corner, got ${p}`)
})
