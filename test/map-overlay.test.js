import test from 'node:test'
import assert from 'node:assert/strict'
import { diffSlots, slotsFromAssigned, configRetryDelay, mapConfigChanged, isStaleTileFile, warningText,
  clipSegment, toScreen, overlaySignature, routeOverlay, assignTiles, inRect } from '../page/nav/map-overlay.js'

const rect = { x0: 0, y0: 0, x1: 100, y1: 100 }
const project = (lat, lon) => ({ x: lon, y: lat }) // identity "projection"
const anchor = { cx: 50, cy: 50 }

test('clipSegment: inside, outside, crossing, axis-parallel', () => {
  assert.deepEqual(clipSegment(10, 10, 20, 20, rect), [10, 10, 20, 20])
  assert.equal(clipSegment(-50, -10, -10, -50, rect), null)
  assert.equal(clipSegment(-10, 150, 110, 150, rect), null)
  assert.deepEqual(clipSegment(-50, 50, 150, 50, rect), [0, 50, 100, 50])
  const d = clipSegment(50, 50, 50, 300, rect)
  assert.deepEqual(d, [50, 50, 50, 100])
})

test('toScreen puts the centre at the anchor', () => {
  const p = toScreen(10, 20, project, { x: 20, y: 10 }, anchor)
  assert.deepEqual(p, { x: 50, y: 50 })
  assert.deepEqual(toScreen(15, 30, project, { x: 20, y: 10 }, anchor), { x: 60, y: 55 })
  assert.ok(inRect({ x: 5, y: 5 }, rect) && !inRect({ x: -1, y: 5 }, rect))
})

test('routeOverlay culls off-screen segments and clips crossing ones', () => {
  // centre (y=50,x=50): points given as [lat=y, lon=x]
  const pts = [[500, 500], [600, 600], [50, 50], [50, 80], [50, 400], [900, 900]]
  const r = routeOverlay(pts, project, { x: 50, y: 50 }, anchor, rect, { fromIndex: 2 })
  // from-1 = index 1 -> 2 is far away (both ends off, line from (600,600) to (50,50) enters at corner region)
  assert.ok(r.lines.length >= 2)
  assert.ok(r.lines.every((l) => l.every((v) => v >= -1e-9 && v <= 100 + 1e-9)))
  const last = r.lines[r.lines.length - 1]
  assert.deepEqual(last.map(Math.round), [80, 50, 100, 50])
})

test('routeOverlay starts at fromIndex and respects maxSegments', () => {
  const pts = []
  for (let i = 0; i < 200; i++) pts.push([50, i % 2 ? 10 : 90])
  const r = routeOverlay(pts, project, { x: 50, y: 50 }, anchor, rect, { maxSegments: 10 })
  assert.equal(r.lines.length, 10)
  assert.equal(routeOverlay([[1, 1]], project, { x: 0, y: 0 }, anchor, rect).lines.length, 0)
  assert.equal(routeOverlay(null, project, { x: 0, y: 0 }, anchor, rect).lines.length, 0)
  const skip = routeOverlay([[50, 10], [50, 20], [50, 30], [50, 40]], project, { x: 50, y: 50 }, anchor, rect, { fromIndex: 3 })
  assert.equal(skip.lines.length, 1) // only segment 2->3
})

test('assignTiles packs only available tiles, up to max', () => {
  const vis = [
    { key: 'a', sx: 0.4, sy: 1 }, { key: 'b', sx: 256, sy: 1 }, { key: 'c', sx: -256, sy: 1 }, { key: 'd', sx: 0, sy: 256 },
  ]
  const have = { a: '/p/a', c: '/p/c', d: '/p/d' }
  const r = assignTiles(vis, (k) => have[k], 2)
  assert.deepEqual(r, [{ slot: 0, x: 0, y: 1, src: '/p/a' }, { slot: 1, x: -256, y: 1, src: '/p/c' }])
})

test('diffSlots only reports changed slots', () => {
  const a = slotsFromAssigned([{ x: 1, y: 2, src: 'a' }, { x: 5, y: 6, src: 'b' }], 3)
  assert.equal(diffSlots([], slotsFromAssigned([], 3)).length, 0)
  assert.deepEqual(diffSlots(a, a), [])
  const first = diffSlots([], a)
  assert.equal(first.length, 2)
  assert.equal(first[0].wasVisible, false)
  const b = slotsFromAssigned([{ x: 3, y: 2, src: 'a' }], 3)
  assert.deepEqual(diffSlots(a, b), [
    { slot: 0, visible: true, x: 3, y: 2, src: 'a', wasVisible: true },
    { slot: 1, visible: false },
  ])
})

test('configRetryDelay backs off 10s, 30s, then 60s', () => {
  assert.deepEqual([0, 1, 2, 3, 10].map(configRetryDelay), [10000, 30000, 60000, 60000, 60000])
})

test('mapConfigChanged / isStaleTileFile / warningText', () => {
  const m = { urlTemplate: 'u', zoom: 16, subdomains: [] }
  assert.equal(mapConfigChanged(m, { ...m }), false)
  assert.equal(mapConfigChanged(m, { ...m, zoom: 15 }), true)
  assert.equal(mapConfigChanged(m, { ...m, urlTemplate: 'v' }), true)
  assert.equal(mapConfigChanged(m, { ...m, subdomains: ['a'] }), true)
  assert.equal(mapConfigChanged(null, m), true)
  assert.ok(isStaleTileFile('zml-download-123.png') && isStaleTileFile('zml-download-x.tga'))
  assert.ok(isStaleTileFile('converted-zml-download-123.png') && !isStaleTileFile('converted-other.png'))
  assert.ok(!isStaleTileFile('other.png') && !isStaleTileFile('zml-download-1.txt') && !isStaleTileFile(null))
  assert.match(warningText('BAD_CUSTOM_URL'), /invalid/)
  assert.match(warningText('OSM_TILE_POLICY'), /OSM/)
  assert.equal(warningText(undefined), '')
})

test('overlaySignature: equal for sub-pixel moves, differs on real changes', () => {
  const base = { gen: 1, segIndex: 3, stepIndex: 2, zoom: 16, view: 'map' }
  const sig = overlaySignature({ x: 100.2, y: 200.4 }, base)
  assert.equal(overlaySignature({ x: 99.8, y: 200.1 }, base), sig)
  assert.notEqual(overlaySignature({ x: 101.2, y: 200.4 }, base), sig)
  assert.notEqual(overlaySignature({ x: 100.2, y: 200.4 }, { ...base, gen: 2 }), sig)
  assert.notEqual(overlaySignature({ x: 100.2, y: 200.4 }, { ...base, segIndex: 4 }), sig)
  assert.notEqual(overlaySignature({ x: 100.2, y: 200.4 }, { ...base, stepIndex: 3 }), sig)
  assert.notEqual(overlaySignature({ x: 100.2, y: 200.4 }, { ...base, zoom: 17 }), sig)
  assert.notEqual(overlaySignature({ x: 100.2, y: 200.4 }, { ...base, view: 'arrow' }), sig)
})

test('mapConfigChanged detects provider change via rev with identical opaque template', async () => {
  const { mapConfigChanged } = await import('../page/nav/map-overlay.js')
  const base = { urlTemplate: 'https://tiles.znav.invalid/{z}/{x}/{y}.png', subdomains: [], zoom: 16 }
  assert.equal(mapConfigChanged({ ...base, rev: 'a1' }, { ...base, rev: 'a1' }), false)
  assert.equal(mapConfigChanged({ ...base, rev: 'a1' }, { ...base, rev: 'b2' }), true)
})
