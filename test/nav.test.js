import test from 'node:test'
import assert from 'node:assert/strict'
import { haversine, projectOnSegment, bearing, formatDistance, formatDuration } from '../shared/geo.js'
import { createNavigator } from '../shared/nav-engine.js'
import { MANEUVER, METHOD, PROFILE } from '../shared/protocol.js'

const LAT0 = 48.0
const LON0 = 11.0
const MLAT = 1 / 111195 // degrees per metre north
const MLON = 1 / (111195 * Math.cos(LAT0 * Math.PI / 180))
const at = (x, y) => ({ lat: LAT0 + y * MLAT, lon: LON0 + x * MLON }) // x east, y north
const pt = (x, y) => { const p = at(x, y); return [p.lat, p.lon] }

test('protocol constants', () => {
  assert.equal(MANEUVER.SLIGHT_LEFT, 'slight-left')
  assert.equal(METHOD.GET_ROUTE, 'GET_ROUTE')
  assert.deepEqual(PROFILE, ['foot', 'bike', 'car'])
})

test('haversine accepts objects and arrays', () => {
  const d = haversine({ lat: 0, lon: 0 }, [0, 1])
  assert.ok(Math.abs(d - 111195) < 100)
  assert.equal(haversine([1, 2], { lat: 1, lon: 2 }), 0)
  assert.ok(Math.abs(haversine(at(0, 0), at(0, 300)) - 300) < 1)
})

test('projectOnSegment', () => {
  const r = projectOnSegment(at(10, 50), at(0, 0), at(0, 100))
  assert.ok(Math.abs(r.t - 0.5) < 0.01)
  assert.ok(Math.abs(r.distance - 10) < 0.2)
  const before = projectOnSegment(at(0, -30), pt(0, 0), pt(0, 100))
  assert.equal(before.t, 0)
  assert.ok(Math.abs(before.distance - 30) < 0.2)
  assert.equal(projectOnSegment(at(5, 5), at(1, 1), at(1, 1)).t, 0)
})

test('bearing', () => {
  assert.ok(Math.abs(bearing(at(0, 0), at(0, 100)) - 0) < 0.01 || Math.abs(bearing(at(0, 0), at(0, 100)) - 360) < 0.01)
  assert.ok(Math.abs(bearing(at(0, 0), at(100, 0)) - 90) < 0.1)
})

test('formatDistance / formatDuration', () => {
  assert.equal(formatDistance(347), '350 m')
  assert.equal(formatDistance(1234), '1.2 km')
  assert.equal(formatDistance(12400), '12 km')
  assert.equal(formatDistance(0), '0 m')
  assert.equal(formatDuration(300), '5 min')
  assert.equal(formatDuration(4800), '1 h 20 min')
  assert.equal(formatDuration(3600), '1 h')
})

// L route: north 300 m, turn right, east 300 m. Points every 50 m.
function lRoute() {
  const points = []
  for (let y = 0; y <= 300; y += 50) points.push(pt(0, y))
  for (let x = 50; x <= 300; x += 50) points.push(pt(x, 300))
  return {
    dest: { name: 'D', lat: 0, lon: 0 },
    profile: 'foot',
    distance: 600,
    duration: 500,
    points,
    steps: [
      { i: 0, type: 'depart', name: 'A St' },
      { i: 6, type: 'right', name: 'B St' },
      { i: 12, type: 'arrive', name: '' },
    ],
  }
}
function walkL(nav, stepM, noise) {
  const out = []
  let n = 0
  const jit = () => (noise ? Math.sin(n * 12.9898) * noise : 0)
  for (let s = 0; s <= 600; s += stepM) {
    n++
    const p = s <= 300 ? at(jit(), s) : at(s - 300, 300 + jit())
    out.push(nav.update({ lat: p.lat, lon: p.lon, accuracy: 5 }))
  }
  return out
}

test('L route: alerts fire exactly once, steps advance, arrives', () => {
  const nav = createNavigator(lRoute())
  const states = walkL(nav, 5, 0)
  const alerts = states.map((s) => s.alert).filter(Boolean)
  assert.deepEqual(alerts, ['prepare', 'now', 'arrived'])
  assert.equal(states[0].stepIndex, 1)
  assert.equal(states[0].step.type, 'right')
  assert.ok(Math.abs(states[0].distToStep - 300) < 1)
  assert.ok(Math.abs(states[0].distRemaining - 600) < 2)
  const prep = states.find((s) => s.alert === 'prepare')
  assert.ok(prep.distToStep <= 150 && prep.distToStep > 140)
  const now = states.find((s) => s.alert === 'now')
  assert.ok(now.distToStep <= 30 && now.distToStep > 24)
  // After the corner the next step is arrive.
  const mid = states.find((s) => s.step.type === 'arrive' && s.status === 'navigating')
  assert.ok(mid)
  assert.equal(states[states.length - 1].status, 'arrived')
  // Further updates after arrival do not re-alert.
  assert.equal(nav.update(at(300, 300)).alert, null)
})

test('noisy walk still produces single alerts and no off-route', () => {
  const nav = createNavigator(lRoute())
  const states = walkL(nav, 4, 8)
  const alerts = states.map((s) => s.alert).filter(Boolean)
  assert.deepEqual(alerts, ['prepare', 'now', 'arrived'])
})

test('skip prepare when first seen closer than nowMeters', () => {
  const nav = createNavigator(lRoute())
  const s = nav.update(at(0, 280))
  assert.equal(s.alert, 'now')
  assert.equal(nav.update(at(0, 285)).alert, null)
})

test('off-route needs consecutive good samples, fires once, recovers', () => {
  const nav = createNavigator(lRoute())
  nav.update(at(0, 20))
  const far = at(100, 100)
  assert.equal(nav.update(far).alert, null)
  assert.equal(nav.update(far).alert, null)
  // inaccurate fix ignored for counting
  const bad = nav.update({ ...far, accuracy: 80 })
  assert.equal(bad.status, 'navigating')
  const s3 = nav.update(far)
  assert.equal(s3.status, 'off-route')
  assert.equal(s3.alert, 'off-route')
  assert.ok(s3.offRouteDistance > 40)
  assert.equal(nav.update(far).alert, null)
  const back = nav.update(at(0, 60))
  assert.equal(back.status, 'navigating')
})

test('single outlier does not trigger off-route', () => {
  const nav = createNavigator(lRoute())
  nav.update(at(0, 20))
  nav.update(at(100, 100))
  nav.update(at(0, 30))
  nav.update(at(100, 100))
  assert.equal(nav.update(at(0, 40)).status, 'navigating')
})

test('jitter does not regress progress', () => {
  const nav = createNavigator(lRoute())
  nav.update(at(0, 100))
  const a = nav.update(at(0, 120))
  const b = nav.update(at(0, 105))
  assert.ok(b.distRemaining >= 0)
  assert.ok(Math.abs(b.distRemaining - a.distRemaining) < 1e-6)
  assert.ok(b.distToStep <= a.distToStep + 1e-6)
})

test('out-and-back street does not jump ahead', () => {
  // north 400 m, then back south along the same street, then east 100 m.
  const points = []
  for (let y = 0; y <= 400; y += 20) points.push(pt(0, y))
  for (let y = 380; y >= 0; y -= 20) points.push(pt(0, y))
  for (let x = 20; x <= 100; x += 20) points.push(pt(x, 0))
  const route = {
    points,
    steps: [
      { i: 0, type: 'depart', name: '' },
      { i: 20, type: 'uturn', name: '' },
      { i: points.length - 1, type: 'arrive', name: '' },
    ],
  }
  const nav = createNavigator(route)
  let prev = -1
  for (let y = 0; y <= 400; y += 10) {
    const s = nav.update({ ...at(1.5, y), accuracy: 5 })
    assert.ok(s.distRemaining <= 900 - y + 2, 'y=' + y + ' rem=' + s.distRemaining)
    assert.ok(s.distRemaining >= 900 - y - 2, 'jumped ahead at y=' + y + ' rem=' + s.distRemaining)
    assert.equal(s.step.type, y < 399 ? 'uturn' : s.step.type)
    if (y < 360) assert.equal(s.stepIndex, 1)
    prev = s.distRemaining
  }
  assert.ok(prev > 0)
  // Walking back south: progress keeps increasing.
  const s = nav.update(at(-1.5, 300))
  assert.ok(Math.abs(s.distRemaining - (900 - 500)) < 3)
})

test('degenerate routes do not throw', () => {
  const one = createNavigator({ points: [pt(0, 0)], steps: [] })
  assert.doesNotThrow(() => one.update(at(0, 100)))
  assert.equal(one.update(at(0, 1)).status, 'arrived')
  const empty = createNavigator({ points: [], steps: [] })
  assert.doesNotThrow(() => empty.update(at(1, 1)))
  const noSteps = createNavigator({ points: [pt(0, 0), pt(0, 100)], steps: [] })
  const s = noSteps.update(at(0, 10))
  assert.equal(s.status, 'navigating')
  assert.ok(Math.abs(s.distToStep - 90) < 1)
  assert.doesNotThrow(() => createNavigator(undefined).update({ lat: 1, lon: 1 }))
})

test('reset reinitialises', () => {
  const nav = createNavigator(lRoute())
  walkL(nav, 10, 0)
  nav.reset(lRoute())
  const s = nav.update(at(0, 0))
  assert.equal(s.status, 'navigating')
  assert.equal(s.stepIndex, 1)
  assert.ok(Math.abs(s.distRemaining - 600) < 2)
})
