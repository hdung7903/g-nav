// Tile planning + a one-at-a-time tile cache. Pure ES module (Zepp OS QuickJS + Node).
import { TILE, project } from './mercator.js'

const wrapX = (x, n) => ((x % n) + n) % n

export function visibleTiles(center, view, z, margin = 0) {
  const n = Math.pow(2, z)
  const left = center.x - view.cx
  const top = center.y - view.cy
  const x0 = Math.floor(left / TILE) - margin
  const x1 = Math.ceil((left + view.w) / TILE) - 1 + margin
  const y0 = Math.floor(top / TILE) - margin
  const y1 = Math.ceil((top + view.h) / TILE) - 1 + margin
  const out = []
  for (let ty = y0; ty <= y1; ty++) {
    if (ty < 0 || ty >= n) continue
    for (let tx = x0; tx <= x1; tx++) {
      const x = wrapX(tx, n)
      const sx = Math.round(view.cx + tx * TILE - center.x)
      const sy = Math.round(view.cy + ty * TILE - center.y)
      const dx = sx + TILE / 2 - view.cx
      const dy = sy + TILE / 2 - view.cy
      out.push({ z, x, y: ty, key: z + '/' + x + '/' + ty, sx, sy, d: dx * dx + dy * dy })
    }
  }
  out.sort((a, b) => a.d - b.d) // nearest to the user first (download priority)
  for (let i = 0; i < out.length; i++) delete out[i].d
  return out
}

export function corridorTiles(points, z, fromIndex = 0, bufferTiles = 1, maxTiles = 200) {
  const n = Math.pow(2, z)
  const seen = new Set()
  const route = []
  const add = (tx, ty) => {
    if (ty < 0 || ty >= n) return
    const x = wrapX(tx, n)
    const key = z + '/' + x + '/' + ty
    if (seen.has(key)) return
    seen.add(key)
    route.push({ z, x, y: ty, key })
  }
  const start = fromIndex > 0 ? fromIndex : 0
  const step = TILE / 2
  let prev = null
  for (let i = start; i < points.length && route.length < maxTiles; i++) {
    const p = project(points[i][0], points[i][1], z)
    if (!prev) {
      add(Math.floor(p.x / TILE), Math.floor(p.y / TILE))
    } else {
      const dx = p.x - prev.x
      const dy = p.y - prev.y
      const steps = Math.ceil(Math.sqrt(dx * dx + dy * dy) / step)
      for (let k = 1; k <= steps; k++) {
        const t = k / steps
        add(Math.floor((prev.x + dx * t) / TILE), Math.floor((prev.y + dy * t) / TILE))
      }
    }
    prev = p
  }
  const out = route.length > maxTiles ? route.slice(0, maxTiles) : route
  if (bufferTiles > 0 && out.length < maxTiles) {
    const core = out.slice()
    for (let i = 0; i < core.length && out.length < maxTiles; i++) {
      const t = core[i]
      for (let dy = -bufferTiles; dy <= bufferTiles; dy++) {
        for (let dx = -bufferTiles; dx <= bufferTiles; dx++) {
          if (out.length >= maxTiles) break
          const ty = t.y + dy
          if (ty < 0 || ty >= n) continue
          const x = wrapX(t.x + dx, n)
          const key = z + '/' + x + '/' + ty
          if (seen.has(key)) continue
          seen.add(key)
          out.push({ z, x, y: ty, key })
        }
      }
    }
  }
  return out
}

// Compose the page's want list: visible tiles first, then corridor tiles, within capacity - 4.
export function planWant(visible, corridor, capacity = 48) {
  const limit = Math.max(1, capacity - 4)
  const out = []
  const seen = new Set()
  for (const t of visible || []) {
    if (seen.has(t.key)) continue
    seen.add(t.key)
    out.push(t)
  }
  if (out.length >= limit) return out.slice(0, capacity)
  for (const t of corridor || []) {
    if (out.length >= limit) break
    if (seen.has(t.key)) continue
    seen.add(t.key)
    out.push(t)
  }
  return out
}

const RETRY_DELAYS = [2000, 5000]
const GIVE_UP_COOLDOWN = 30000

export function createTileCache(opts) {
  const capacity = opts.capacity || 48
  const download = opts.download
  const remove = opts.remove || (() => {})
  const onReady = opts.onReady || (() => {})
  const setT = opts.setTimeout || ((fn, ms) => setTimeout(fn, ms))
  const now = opts.now || (() => Date.now())

  const entries = new Map() // key -> { tile, path, stamp }
  const failures = new Map() // key -> { count, until, timer }
  let queue = []
  let wanted = new Set()
  let protectedKeys = new Set()
  let inflight = null // key
  let stamp = 0
  let gen = 0
  let paused = false
  let busy = 0 // downloads actually in flight (survives clear(): the transfer can't be aborted)
  let idleWaiters = []

  function evict() {
    while (entries.size > capacity) {
      let victim = null
      for (const [k, e] of entries) {
        if (protectedKeys.has(k)) continue
        if (!victim || e.stamp < victim.e.stamp) victim = { k, e }
      }
      if (!victim) return
      entries.delete(victim.k)
      try { remove(victim.e.path) } catch (e) { /* ignore */ }
    }
  }

  function pump() {
    if (inflight !== null || paused) return
    while (queue.length) {
      const tile = queue.shift()
      if (entries.has(tile.key)) continue
      start(tile)
      return
    }
  }

  function settled() {
    busy--
    if (busy > 0) return
    const ws = idleWaiters
    idleWaiters = []
    for (const w of ws) w()
  }

  function start(tile) {
    const myGen = gen
    inflight = tile.key
    busy++
    let p
    try { p = Promise.resolve(download(tile)) } catch (err) { p = Promise.reject(err) }
    p.then(
      (path) => {
        if (myGen !== gen) {
          try { remove(path) } catch (e) { /* ignore */ }
          settled()
          return
        }
        settled()
        inflight = null
        failures.delete(tile.key)
        entries.set(tile.key, { tile, path, stamp: ++stamp })
        evict()
        // the tile may have been evicted immediately if unprotected and over capacity
        if (entries.has(tile.key)) {
          try { onReady(tile, path) } catch (e) { /* ignore */ }
        }
        pump()
      },
      () => {
        settled()
        if (myGen !== gen) return
        inflight = null
        const f = failures.get(tile.key) || { count: 0, until: 0, timer: null }
        f.count++
        failures.set(tile.key, f)
        if (f.count <= RETRY_DELAYS.length) {
          f.timer = setT(() => {
            if (myGen !== gen) return
            f.timer = null
            if (!wanted.has(tile.key) || entries.has(tile.key)) {
              failures.delete(tile.key)
              return
            }
            queue.unshift(tile)
            pump()
          }, RETRY_DELAYS[f.count - 1])
        } else {
          f.until = now() + GIVE_UP_COOLDOWN
        }
        pump()
      },
    )
  }

  return {
    want(tiles) {
      const list = (tiles || []).length > capacity ? tiles.slice(0, capacity) : tiles || []
      wanted = new Set()
      protectedKeys = new Set()
      const q = []
      const t = now()
      // iterate in reverse so earlier (higher priority) entries get newer stamps
      for (let i = list.length - 1; i >= 0; i--) {
        const e = entries.get(list[i].key)
        if (e) e.stamp = ++stamp
      }
      for (let i = 0; i < list.length; i++) {
        const tile = list[i]
        if (wanted.has(tile.key)) continue
        wanted.add(tile.key)
        protectedKeys.add(tile.key)
        if (entries.has(tile.key) || tile.key === inflight) continue
        const f = failures.get(tile.key)
        if (f && (f.timer || f.until > t)) continue
        if (f) failures.delete(tile.key)
        q.push(tile)
      }
      queue = q
      pump()
    },
    pause() {
      paused = true
    },
    resume() {
      if (!paused) return
      paused = false
      pump()
    },
    // Resolves when no download is in flight (immediately if idle), even after clear().
    whenIdle() {
      if (busy === 0) return Promise.resolve()
      return new Promise((resolve) => { idleWaiters.push(resolve) })
    },
    get(key) {
      const e = entries.get(key)
      if (!e) return undefined
      e.stamp = ++stamp
      return e.path
    },
    clear() {
      gen++
      queue = []
      wanted = new Set()
      protectedKeys = new Set()
      inflight = null
      for (const f of failures.values()) f.timer = null
      failures.clear()
      for (const e of entries.values()) {
        try { remove(e.path) } catch (err) { /* ignore */ }
      }
      entries.clear()
    },
  }
}
