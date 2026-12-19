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

// ---- reviewer-fix tests ----
function straightRoute(len, spacing) {
  const points = []
  for (let y = 0; y <= len; y += spacing) points.push(pt(0, y))
  return {
    points,
    steps: [
      { i: 0, type: 'depart', name: '' },
      { i: Math.round(500 / spacing), type: 'right', name: 'X' },
      { i: Math.round(1000 / spacing), type: 'left', name: 'Y' },
      { i: points.length - 1, type: 'arrive', name: '' },
    ],
  }
}

test('U-turn back along route updates distRemaining and stepIndex', () => {
  const nav = createNavigator(straightRoute(1500, 20))
  let s
  for (let y = 0; y <= 1030; y += 10) s = nav.update(at(0, y))
  assert.equal(s.stepIndex, 3) // past 'left' at 1000 m -> arrive
  assert.ok(Math.abs(s.distRemaining - 470) < 3)
  for (let y = 1020; y >= 490; y -= 10) s = nav.update(at(0, y))
  assert.ok(Math.abs(s.distRemaining - 1010) < 3, 'rem=' + s.distRemaining)
  assert.equal(s.stepIndex, 1) // 'right' at 500 m is ahead again
  assert.equal(s.status, 'navigating')
  // prepare alert re-armed for the step when approaching it again
  nav.update(at(0, 300))
  const again = []
  for (let y = 300; y <= 480; y += 10) again.push(nav.update(at(0, y)).alert)
  assert.ok(again.includes('prepare') || again.includes('now'))
})

test('small backward moves (<30 m) are ignored, 2 consecutive larger ones accepted', () => {
  const nav = createNavigator(straightRoute(1500, 20))
  nav.update(at(0, 600))
  const a = nav.update(at(0, 700))
  const b = nav.update(at(0, 685))
  assert.ok(Math.abs(a.distRemaining - b.distRemaining) < 1e-6)
  nav.update(at(0, 640))
  const c = nav.update(at(0, 630))
  assert.ok(Math.abs(c.distRemaining - 870) < 3, 'rem=' + c.distRemaining)
})

test('backward global re-localisation recomputes stepIndex', () => {
  const nav = createNavigator(straightRoute(1500, 20))
  for (let y = 0; y <= 1100; y += 10) nav.update(at(0, y))
  assert.equal(nav.update(at(0, 1110)).stepIndex, 3)
  const s = nav.update(at(0, 200)) // teleport back (gap) 900 m
  assert.equal(s.stepIndex, 1)
  assert.ok(Math.abs(s.distRemaining - 1300) < 3)
})

test('starting 100 m off-road: approaching, no off-route, then normal', () => {
  const nav = createNavigator(lRoute())
  const off = at(-100, 0)
  for (let i = 0; i < 8; i++) {
    const s = nav.update(off)
    assert.equal(s.status, 'navigating')
    assert.equal(s.alert, null)
    assert.equal(s.approaching, true)
    assert.ok(Math.abs(s.distToStep - 400) < 2, 'dToStep=' + s.distToStep)
  }
  const s1 = nav.update(at(-60, 0))
  assert.equal(s1.approaching, true)
  const s2 = nav.update(at(-10, 0))
  assert.equal(s2.approaching, false)
  assert.equal(s2.status, 'navigating')
  assert.ok(Math.abs(s2.distToStep - 300) < 2)
  assert.equal(nav.update(at(0, 30)).approaching, false)
})

test('off-route hysteresis: no flapping with jitter around 40 m', () => {
  const nav = createNavigator(lRoute())
  nav.update(at(0, 20))
  const seq = [45, 45, 45]
  let s
  for (const x of seq) s = nav.update(at(x, 100))
  assert.equal(s.status, 'off-route')
  const alerts = []
  for (const x of [38, 42, 36, 41, 30, 39, 44, 28]) {
    s = nav.update(at(x, 100))
    alerts.push(s.alert)
    assert.equal(s.status, 'off-route')
  }
  assert.ok(alerts.every((a) => a === null))
  assert.equal(nav.update(at(20, 100)).status, 'navigating')
  // configurable exit
  const nav2 = createNavigator(lRoute(), { offRouteExitMeters: 35 })
  nav2.update(at(0, 20))
  for (let i = 0; i < 3; i++) nav2.update(at(45, 100))
  assert.equal(nav2.update(at(30, 100)).status, 'navigating')
})

test('unknown accuracy (undefined) is treated as a good fix', () => {
  const nav = createNavigator(lRoute())
  nav.update({ lat: at(0, 20).lat, lon: at(0, 20).lon })
  let s
  for (let i = 0; i < 3; i++) s = nav.update({ lat: at(100, 100).lat, lon: at(100, 100).lon })
  assert.equal(s.status, 'off-route')
})

test('GPS gap > maxJumpMeters re-localises', () => {
  const nav = createNavigator(lRoute())
  for (let y = 0; y <= 100; y += 10) nav.update(at(0, y))
  // gap: jump 400 m along the route (to x=100 on the east leg)
  const s = nav.update(at(100, 300))
  assert.ok(Math.abs(s.distRemaining - 200) < 3, 'rem=' + s.distRemaining)
  assert.equal(s.status, 'navigating')
  assert.equal(s.stepIndex, 2)
  const s2 = nav.update(at(120, 300))
  assert.ok(Math.abs(s2.distRemaining - 180) < 3)
})

test('GPS gap on a loop-ish route lands on the nearest part by progress', () => {
  const nav = createNavigator(straightRoute(1500, 20))
  for (let y = 0; y <= 200; y += 10) nav.update(at(0, y))
  const s = nav.update(at(0, 900))
  assert.ok(Math.abs(s.distRemaining - 600) < 3)
})

test('loop route (start ~ end) works and arrives only at the end', () => {
  const points = []
  for (let y = 0; y <= 200; y += 20) points.push(pt(0, y))
  for (let x = 20; x <= 200; x += 20) points.push(pt(x, 200))
  for (let y = 180; y >= 0; y -= 20) points.push(pt(200, y))
  for (let x = 180; x >= 0; x -= 20) points.push(pt(x, 0))
  const route = {
    points,
    steps: [
      { i: 0, type: 'depart', name: '' },
      { i: 10, type: 'right', name: '' },
      { i: 20, type: 'right', name: '' },
      { i: 30, type: 'right', name: '' },
      { i: points.length - 1, type: 'arrive', name: '' },
    ],
  }
  const nav = createNavigator(route)
  const first = nav.update(at(0, 0))
  assert.ok(Math.abs(first.distRemaining - 800) < 3)
  assert.equal(first.status, 'navigating')
  let s, prev = 1e9
  const path = []
  for (let y = 0; y <= 200; y += 5) path.push(at(0, y))
  for (let x = 5; x <= 200; x += 5) path.push(at(x, 200))
  for (let y = 195; y >= 0; y -= 5) path.push(at(200, y))
  for (let x = 195; x >= 0; x -= 5) path.push(at(x, 0))
  const arrivedAt = []
  path.forEach((p, i) => {
    s = nav.update(p)
    if (s.status === 'arrived') arrivedAt.push(i)
    else { assert.ok(s.distRemaining <= prev + 1e-6); prev = s.distRemaining }
  })
  assert.ok(arrivedAt.length > 0 && arrivedAt[0] >= path.length - 6, 'arrived early at ' + arrivedAt[0])
})

function northRoute(len) {
  const points = []
  for (let y = 0; y <= len; y += 50) points.push(pt(0, y))
  return { points, steps: [{ i: 0, type: 'depart', name: '' }, { i: points.length - 1, type: 'arrive', name: '' }] }
}

test('approach: parallel path 60 m off that ends at the destination arrives', () => {
  const nav = createNavigator(northRoute(1000))
  const alerts = []
  let s
  for (let y = 0; y <= 980; y += 20) {
    s = nav.update(at(60, y))
    if (s.alert) alerts.push(s.alert)
  }
  assert.deepEqual(alerts, [])
  assert.equal(s.approaching, true)
  s = nav.update(at(10, 1000))
  assert.equal(s.status, 'arrived')
  assert.equal(s.alert, 'arrived')
  assert.equal(s.distRemaining, 0)
  assert.equal(nav.update(at(10, 1000)).alert, null)
})

test('approach: diverging path ends as off-route exactly once', () => {
  const nav = createNavigator(northRoute(1000))
  const alerts = []
  let s
  for (const x of [60, 60, 70, 90, 120, 160, 200, 250]) {
    s = nav.update(at(x, 0))
    alerts.push(s.alert)
  }
  assert.equal(alerts.filter((a) => a === 'off-route').length, 1)
  assert.equal(s.status, 'off-route')
  assert.equal(s.approaching, false)
})

test('approach: stationary indoors 60 m off -> one approach-timeout after ~120 s, no off-route', () => {
  const nav = createNavigator(northRoute(1000))
  const alerts = []
  let s
  let firedAt = -1
  for (let t = 0; t <= 300; t++) {
    s = nav.update({ ...at(60, 500), time: t * 1000 })
    if (s.alert) { alerts.push(s.alert); if (firedAt < 0) firedAt = t }
  }
  assert.deepEqual(alerts, ['approach-timeout'])
  assert.ok(firedAt >= 119 && firedAt <= 121, 'firedAt=' + firedAt)
  assert.equal(s.status, 'off-route')
  assert.equal(s.approaching, false)
})

test('approach: slow walk-in from 200 m at 1.4 m/s never times out and joins the route', () => {
  const nav = createNavigator(northRoute(1000))
  const alerts = []
  let s
  let t = 0
  for (let x = 200; x > 30; x -= 1.4, t++) {
    s = nav.update({ ...at(x, 500), time: t * 1000 })
    if (s.alert) alerts.push(s.alert)
    if (!s.approaching) break
  }
  assert.ok(t > 100, 'walk lasted ' + t + ' s')
  assert.deepEqual(alerts, [])
  assert.equal(s.approaching, false)
  assert.equal(s.status, 'navigating')
})

test('approach: arrival at route.dest 50 m off the road end', () => {
  const r = northRoute(1000)
  r.dest = { name: 'D', lat: at(50, 1000).lat, lon: at(50, 1000).lon }
  const nav = createNavigator(r)
  let s
  let t = 0
  for (let y = 0; y <= 960; y += 20) s = nav.update({ ...at(65, y), time: (t++) * 1000 })
  assert.equal(s.approaching, true)
  s = nav.update({ ...at(65, 1000), time: (t++) * 1000 })
  assert.equal(s.status, 'arrived')
  assert.equal(s.alert, 'arrived')
})

test('U-turn of 120 m after now re-arms now but not prepare', () => {
  const nav = createNavigator(lRoute())
  const alerts = []
  const go = (y) => { const s = nav.update(at(0, y)); if (s.alert) alerts.push(s.alert) }
  for (let y = 0; y <= 275; y += 5) go(y)
  assert.deepEqual(alerts, ['prepare', 'now'])
  for (let y = 270; y >= 180; y -= 5) go(y) // 120 m before the turn, < prepareMeters
  for (let y = 185; y <= 275; y += 5) go(y)
  assert.deepEqual(alerts, ['prepare', 'now', 'now'])
})

test('approach exit on a loop route snaps near the start, not the end', () => {
  const points = []
  for (let y = 0; y <= 200; y += 20) points.push(pt(0, y))
  for (let x = 20; x <= 200; x += 20) points.push(pt(x, 200))
  for (let y = 180; y >= 0; y -= 20) points.push(pt(200, y))
  for (let x = 180; x >= 10; x -= 10) points.push(pt(x, 0))
  const nav = createNavigator({ points, steps: [{ i: 0, type: 'depart', name: '' }, { i: points.length - 1, type: 'arrive', name: '' }] })
  let s = nav.update(at(15, -80))
  assert.equal(s.approaching, true)
  s = nav.update(at(15, -35))
  assert.equal(s.approaching, false)
  assert.equal(s.status, 'navigating')
  assert.ok(s.distRemaining > 780, 'rem=' + s.distRemaining)
})

test('jitter 35-45 m behind a turn right after the now alert does not refire it', () => {
  const nav = createNavigator(lRoute())
  const alerts = []
  let y = 0
  for (; y <= 275; y += 5) { const s = nav.update(at(0, y)); if (s.alert) alerts.push(s.alert) }
  assert.deepEqual(alerts, ['prepare', 'now'])
  for (const back of [235, 240, 235, 245, 240]) {
    const s = nav.update(at(0, back))
    assert.equal(s.alert, null)
  }
  for (let yy = 240; yy <= 300; yy += 5) assert.equal(nav.update(at(0, yy)).alert, null)
})

test('walking back beyond prepareMeters re-arms the step alerts', () => {
  const nav = createNavigator(lRoute())
  for (let y = 0; y <= 285; y += 5) nav.update(at(0, y))
  for (let y = 280; y >= 100; y -= 10) nav.update(at(0, y))
  const again = []
  for (let y = 100; y <= 290; y += 5) again.push(nav.update(at(0, y)).alert)
  assert.ok(again.includes('prepare') && again.includes('now'))
})

test('state exposes read-only segIndex tracking the current route segment', () => {
  const nav = createNavigator(lRoute())
  const s0 = nav.update(at(0, 10))
  assert.equal(typeof s0.segIndex, 'number')
  assert.equal(s0.segIndex, 0)
  const s1 = nav.update(at(0, 140))
  assert.equal(s1.segIndex, 2)
  const s2 = nav.update(at(150, 300))
  assert.ok(s2.segIndex >= 8, 'segIndex=' + s2.segIndex)
})
