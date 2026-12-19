import test from 'node:test'
import assert from 'node:assert/strict'
import { project, unproject, tileUrl, TILE } from '../shared/mercator.js'
import { visibleTiles, corridorTiles, createTileCache, planWant } from '../shared/tile-plan.js'

test('project known values', () => {
  assert.equal(TILE, 256)
  const c = project(0, 0, 0)
  assert.ok(Math.abs(c.x - 128) < 1e-9 && Math.abs(c.y - 128) < 1e-9)
  const h = project(21.0285, 105.8542, 16)
  assert.equal(Math.floor(h.x / 256), 52038)
  assert.equal(Math.floor(h.y / 256), 28850)
  const n = Math.pow(2, 16)
  assert.ok(Math.abs(h.x / 256 - ((105.8542 + 180) / 360) * n) < 1e-6)
})

test('project/unproject round trip and clamping', () => {
  for (const [lat, lon, z] of [[21.0285, 105.8542, 16], [-33.9, 151.2, 15], [48, 11, 17], [0, -179.9, 3]]) {
    const p = project(lat, lon, z)
    const u = unproject(p.x, p.y, z)
    assert.ok(Math.abs(u.lat - lat) < 1e-9)
    assert.ok(Math.abs(u.lon - lon) < 1e-9)
  }
  const p = project(90, 0, 2)
  assert.ok(p.y >= 0 && Number.isFinite(p.y))
  assert.ok(Math.abs(unproject(p.x, p.y, 2).lat - 85.0511) < 1e-6)
  assert.ok(Math.abs(unproject(...Object.values(project(-90, 0, 2)), 2).lat + 85.0511) < 1e-6)
})

test('tileUrl', () => {
  assert.equal(tileUrl('https://t/{z}/{x}/{y}.png', 16, 5, 6), 'https://t/16/5/6.png')
  assert.equal(tileUrl('https://{s}.t/{z}/{x}/{y}{r}.png', 3, 1, 2, ['a', 'b', 'c']), 'https://a.t/3/1/2.png')
  assert.equal(tileUrl('https://{s}.t/{z}/{x}/{y}.png', 3, 1, 1, ['a', 'b', 'c']), 'https://c.t/3/1/1.png')
  assert.equal(tileUrl('https://t/{z}/{x}/{y}.png?k=1', 1, 0, 1, ['a']), 'https://t/1/0/1.png?k=1')
})

test('visibleTiles covers the screen with correct offsets', () => {
  const z = 16
  const center = project(21.0285, 105.8542, z)
  const view = { w: 390, h: 450, cx: 195, cy: 260 }
  const tiles = visibleTiles(center, view, z)
  // every screen pixel covered exactly once
  const cover = new Uint8Array(view.w * view.h)
  for (const t of tiles) {
    assert.equal(t.key, `${z}/${t.x}/${t.y}`)
    // sx/sy consistent with global coords
    assert.equal(t.sx, Math.round(view.cx + t.x * 256 - center.x))
    assert.equal(t.sy, Math.round(view.cy + t.y * 256 - center.y))
    for (let y = Math.max(0, t.sy); y < Math.min(view.h, t.sy + 256); y++) {
      for (let x = Math.max(0, t.sx); x < Math.min(view.w, t.sx + 256); x++) cover[y * view.w + x]++
    }
  }
  assert.ok(cover.every((v) => v === 1))
  assert.equal(tiles[0].x, Math.floor(center.x / 256)) // nearest first: the tile under the user
  assert.equal(tiles[0].y, Math.floor(center.y / 256))
  assert.ok(visibleTiles(center, view, z, 1).length > tiles.length)
  assert.equal(new Set(tiles.map((t) => t.key)).size, tiles.length)
})

test('visibleTiles wraps x and skips out-of-range y', () => {
  const z = 2
  const tiles = visibleTiles({ x: 5, y: 5 }, { w: 390, h: 450, cx: 195, cy: 260 }, z)
  assert.ok(tiles.every((t) => t.x >= 0 && t.x < 4 && t.y >= 0 && t.y < 4))
  assert.ok(tiles.some((t) => t.sx < 0 && t.x === 3)) // wrapped from -1
})

test('corridorTiles has no gaps along a long diagonal', () => {
  const z = 16
  const pts = [[21.0, 105.8], [21.2, 106.1]]
  const t = corridorTiles(pts, z, 0, 0, 5000)
  assert.ok(t.length > 60)
  for (let i = 1; i < t.length; i++) {
    assert.ok(Math.abs(t[i].x - t[i - 1].x) <= 1 && Math.abs(t[i].y - t[i - 1].y) <= 1, `gap at ${i}`)
  }
  assert.equal(new Set(t.map((x) => x.key)).size, t.length)
  const s = project(21.0, 105.8, z)
  assert.equal(t[0].x, Math.floor(s.x / 256))
})

test('corridorTiles fromIndex, buffer ring and maxTiles', () => {
  const z = 16
  const pts = [[21.0, 105.8], [21.0, 105.85], [21.0, 105.9]]
  const all = corridorTiles(pts, z, 0, 0, 5000)
  const from1 = corridorTiles(pts, z, 1, 0, 5000)
  assert.ok(from1.length < all.length)
  const p1 = project(21.0, 105.85, z)
  assert.equal(from1[0].x, Math.floor(p1.x / 256))
  const ring = corridorTiles(pts, z, 0, 1, 5000)
  assert.ok(ring.length > all.length * 2)
  assert.deepEqual(ring.slice(0, all.length), all) // route tiles first, in order
  assert.equal(corridorTiles(pts, z, 0, 1, 10).length, 10)
  assert.equal(corridorTiles(pts, z, 0, 0, 7).length, 7)
  // y out of range skipped
  assert.ok(corridorTiles([[85.05, 0]], 1, 0, 1).every((t) => t.y >= 0 && t.y < 2))
})

// ---- cache ----
const tl = (n) => ({ z: 1, x: n, y: 0, key: `1/${n}/0` })
const tick = () => new Promise((r) => setImmediate(r))

function harness(over = {}) {
  const h = { calls: [], pending: new Map(), removed: [], ready: [], timers: [], clock: 0 }
  h.cache = createTileCache({
    capacity: 4,
    download: (t) => new Promise((res, rej) => { h.calls.push(t.key); h.pending.set(t.key, { res, rej }) }),
    remove: (p) => h.removed.push(p),
    onReady: (t, p) => h.ready.push([t.key, p]),
    setTimeout: (fn, ms) => { h.timers.push({ fn, ms }); return h.timers.length },
    now: () => h.clock,
    ...over,
  })
  return h
}

test('cache: one at a time, in order, dedupes in-flight', async () => {
  const h = harness()
  h.cache.want([tl(1), tl(2), tl(3)])
  assert.deepEqual(h.calls, ['1/1/0'])
  h.cache.want([tl(1), tl(2), tl(3)]) // dedupe in-flight
  assert.deepEqual(h.calls, ['1/1/0'])
  h.pending.get('1/1/0').res('p1')
  await tick()
  assert.deepEqual(h.calls, ['1/1/0', '1/2/0'])
  assert.deepEqual(h.ready, [['1/1/0', 'p1']])
  assert.equal(h.cache.get('1/1/0'), 'p1')
  assert.equal(h.cache.get('1/9/0'), undefined)
})

test('cache: want() reprioritises pending queue', async () => {
  const h = harness()
  h.cache.want([tl(1), tl(2), tl(3)])
  h.cache.want([tl(3), tl(2)])
  h.pending.get('1/1/0').res('p1')
  await tick()
  assert.deepEqual(h.calls, ['1/1/0', '1/3/0'])
  h.pending.get('1/3/0').res('p3')
  await tick()
  assert.deepEqual(h.calls, ['1/1/0', '1/3/0', '1/2/0'])
  h.cache.want([tl(1), tl(3)]) // cached: nothing new
  assert.equal(h.calls.length, 3)
})

test('cache: LRU eviction removes only least recently wanted', async () => {
  const h = harness()
  for (let i = 1; i <= 4; i++) {
    h.cache.want([tl(i)])
    h.pending.get(`1/${i}/0`).res('p' + i)
    await tick()
  }
  assert.deepEqual(h.removed, [])
  h.cache.want([tl(1), tl(5)]) // touches 1; wants 5
  h.pending.get('1/5/0').res('p5')
  await tick()
  assert.deepEqual(h.removed, ['p2'])
  assert.equal(h.cache.get('1/2/0'), undefined)
  assert.equal(h.cache.get('1/1/0'), 'p1')
})

test('cache: retries twice with backoff then gives up', async () => {
  const h = harness()
  h.cache.want([tl(1), tl(2)])
  h.pending.get('1/1/0').rej(new Error('x'))
  await tick()
  assert.deepEqual(h.timers.map((t) => t.ms), [2000])
  assert.deepEqual(h.calls, ['1/1/0', '1/2/0']) // moves on while waiting
  h.pending.get('1/2/0').res('p2')
  await tick()
  h.timers[0].fn()
  assert.equal(h.calls.at(-1), '1/1/0')
  h.pending.get('1/1/0').rej(new Error('x'))
  await tick()
  assert.equal(h.timers[1].ms, 5000)
  h.timers[1].fn()
  assert.equal(h.calls.length, 4)
  h.pending.get('1/1/0').rej(new Error('x'))
  await tick()
  assert.equal(h.timers.length, 2) // gave up
  assert.equal(h.calls.length, 4)
  assert.deepEqual(h.ready.map((r) => r[0]), ['1/2/0'])
})

test('cache: no retry when no longer wanted', async () => {
  const h = harness()
  h.cache.want([tl(1)])
  h.pending.get('1/1/0').rej(new Error('x'))
  await tick()
  h.cache.want([tl(2)])
  h.timers[0].fn()
  assert.deepEqual(h.calls, ['1/1/0', '1/2/0'])
})

test('cache: clear removes files and ignores late results', async () => {
  const h = harness()
  h.cache.want([tl(1)])
  h.pending.get('1/1/0').res('p1')
  await tick()
  h.cache.want([tl(2), tl(3)])
  h.cache.clear()
  assert.deepEqual(h.removed, ['p1'])
  assert.equal(h.cache.get('1/1/0'), undefined)
  h.pending.get('1/2/0').res('late')
  await tick()
  assert.deepEqual(h.removed, ['p1', 'late'])
  assert.deepEqual(h.ready.map((r) => r[0]), ['1/1/0'])
  assert.equal(h.calls.length, 2) // queue cancelled
  assert.equal(h.cache.get('1/2/0'), undefined)
  // usable again
  h.cache.want([tl(7)])
  assert.equal(h.calls.at(-1), '1/7/0')
})

// ---- planWant / churn / pause ----
const mk = (n) => ({ z: 1, x: n, y: 0, key: `1/${n}/0` })

test('planWant: visible first, dedup, truncated to capacity - 4', () => {
  const vis = [mk(1), mk(2), mk(2)]
  const cor = [mk(2), mk(3), mk(4), mk(5), mk(6)]
  assert.deepEqual(planWant(vis, cor, 8).map((t) => t.key), ['1/1/0', '1/2/0', '1/3/0', '1/4/0'])
  assert.equal(planWant(vis, cor, 48).length, 6)
  const big = Array.from({ length: 10 }, (_, i) => mk(i))
  assert.equal(planWant(big, cor, 8).length, 8) // visible only, truncated to capacity
  assert.ok(planWant(big, cor, 8).every((t) => t.z === 1 && t.x < 8))
  assert.equal(planWant(big, cor, 12).length, 10)
})

test('cache: want list larger than capacity is truncated, all protected', async () => {
  const h = harness()
  h.cache.want([1, 2, 3, 4, 5, 6].map(mk))
  for (let i = 1; i <= 4; i++) {
    h.pending.get(`1/${i}/0`).res('p' + i)
    await tick()
  }
  assert.deepEqual(h.calls, ['1/1/0', '1/2/0', '1/3/0', '1/4/0']) // 5, 6 ignored
  assert.deepEqual(h.removed, [])
})

test('cache: no churn walking a route at z17 with planWant', async () => {
  const cap = 48
  const calls = []
  const unique = new Set()
  const cache = createTileCache({
    capacity: cap,
    download: (t) => { calls.push(t.key); return Promise.resolve('p' + t.key) },
    now: () => 0,
  })
  const view = { cx: 120, cy: 120, w: 240, h: 240 }
  const pts = []
  for (let i = 0; i <= 300; i++) pts.push([10.0 + i * 0.0001, 106.0 + i * 0.00009])
  for (let i = 0; i < pts.length; i += 3) {
    const c = project(pts[i][0], pts[i][1], 17)
    const vis = visibleTiles(c, view, 17, 1)
    const cor = corridorTiles(pts, 17, i, 1, 40)
    const want = planWant(vis, cor, cap)
    for (const t of want) unique.add(t.key)
    cache.want(want)
    for (let k = 0; k < 10; k++) await tick()
  }
  assert.ok(calls.length <= unique.size * 1.05, `${calls.length} downloads for ${unique.size} unique`)
})

test('cache: tile no longer wanted while in flight still lands and is evictable', async () => {
  const g = harness()
  g.cache.want([tl(1)])
  g.cache.want([tl(2)])
  g.pending.get('1/1/0').res('p1')
  await tick()
  assert.equal(g.cache.get('1/1/0'), 'p1')
  assert.deepEqual(g.ready.map((r) => r[0]), ['1/1/0'])
  g.cache.want([tl(2), tl(3), tl(4), tl(5), tl(6)].slice(0, 4))
  for (let i = 2; i <= 5; i++) {
    g.pending.get(`1/${i}/0`).res('p' + i)
    await tick()
  }
  assert.ok(g.removed.includes('p1'))
})

test('cache: persistent failure is re-queued after cooldown when wanted again', async () => {
  const h = harness()
  h.cache.want([tl(1)])
  for (let i = 0; i < 3; i++) {
    h.pending.get('1/1/0').rej(new Error('x'))
    await tick()
    if (h.timers[i]) h.timers[i].fn()
  }
  assert.equal(h.calls.length, 3)
  h.cache.want([tl(1)])
  assert.equal(h.calls.length, 3) // cooling down
  h.clock = 31000
  h.cache.want([tl(1)])
  assert.equal(h.calls.length, 4)
  h.pending.get('1/1/0').res('ok')
  await tick()
  assert.equal(h.cache.get('1/1/0'), 'ok')
})

test('cache: pause holds new downloads, resume restarts in order', async () => {
  const h = harness()
  h.cache.want([tl(1), tl(2), tl(3)])
  h.cache.pause()
  h.pending.get('1/1/0').res('p1') // in-flight continues
  await tick()
  assert.deepEqual(h.ready.map((r) => r[0]), ['1/1/0'])
  assert.deepEqual(h.calls, ['1/1/0'])
  h.cache.want([tl(3), tl(2)])
  assert.deepEqual(h.calls, ['1/1/0'])
  h.cache.resume()
  assert.deepEqual(h.calls, ['1/1/0', '1/3/0'])
  h.cache.resume() // idempotent
  assert.equal(h.calls.length, 2)
})

test('cache: whenIdle resolves immediately when idle, and after in-flight settles (even after clear)', async () => {
  const h = harness()
  await h.cache.whenIdle()
  h.cache.want([tl(1)])
  let idle = false
  h.cache.whenIdle().then(() => { idle = true })
  await tick()
  assert.equal(idle, false)
  h.cache.clear() // cancels bookkeeping but the transfer is still running
  let idle2 = false
  h.cache.whenIdle().then(() => { idle2 = true })
  await tick()
  assert.equal(idle2, false)
  h.pending.get('1/1/0').res('late')
  await tick()
  assert.equal(idle, true)
  assert.equal(idle2, true)
  assert.deepEqual(h.removed, ['late'])
})

test('cache: whenIdle resolves after a failed download', async () => {
  const h = harness()
  h.cache.want([tl(1)])
  let idle = false
  h.cache.whenIdle().then(() => { idle = true })
  h.pending.get('1/1/0').rej(new Error('x'))
  await tick()
  assert.equal(idle, true)
})
