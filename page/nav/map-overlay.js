// Pure helpers for the map-view overlay (no @zos imports -> unit-testable).
// `project(lat, lon)` is injected (closure over zoom) and returns global pixel coords {x, y}.

// Liang-Barsky clip of a segment to rect {x0,y0,x1,y1}. Returns [x1,y1,x2,y2] or null.
export function clipSegment(ax, ay, bx, by, rect) {
  let t0 = 0
  let t1 = 1
  const dx = bx - ax
  const dy = by - ay
  const p = [-dx, dx, -dy, dy]
  const q = [ax - rect.x0, rect.x1 - ax, ay - rect.y0, rect.y1 - ay]
  for (let i = 0; i < 4; i++) {
    if (p[i] === 0) {
      if (q[i] < 0) return null
    } else {
      const t = q[i] / p[i]
      if (p[i] < 0) {
        if (t > t1) return null
        if (t > t0) t0 = t
      } else {
        if (t < t0) return null
        if (t < t1) t1 = t
      }
    }
  }
  return [ax + t0 * dx, ay + t0 * dy, ax + t1 * dx, ay + t1 * dy]
}

// Screen position of a lat/lon given the map centre (global px) drawn at anchor {cx, cy}.
export function toScreen(lat, lon, project, center, anchor) {
  const g = project(lat, lon)
  const x = g.x - center.x + anchor.cx
  const y = g.y - center.y + anchor.cy
  return { x, y }
}

export function inRect(p, rect) {
  return p.x >= rect.x0 && p.x <= rect.x1 && p.y >= rect.y0 && p.y <= rect.y1
}

// Visible part of the route polyline, as clipped line segments, starting at fromIndex
// (the segment fromIndex-1 -> fromIndex is included so the line reaches the user's segment).
// Returns { lines: [[x1,y1,x2,y2]...], joints: [[x,y]...] } (joints = interior vertices, for round joins).
export function routeOverlay(points, project, center, anchor, rect, opts) {
  const o = opts || {}
  const maxSegments = o.maxSegments || 150
  const from = Math.max(0, (o.fromIndex || 0) - 1)
  const lines = []
  const joints = []
  if (!points || points.length < 2) return { lines, joints }
  let prev = toScreen(points[from][0], points[from][1], project, center, anchor)
  for (let i = from + 1; i < points.length && lines.length < maxSegments; i++) {
    const cur = toScreen(points[i][0], points[i][1], project, center, anchor)
    const c = clipSegment(prev.x, prev.y, cur.x, cur.y, rect)
    if (c) {
      lines.push(c)
      if (inRect(cur, rect) && i < points.length - 1) joints.push([cur.x, cur.y])
    }
    prev = cur
  }
  return { lines, joints }
}

// Index of the tile-ish pool slot assignment: given visible tiles and a lookup of cached paths,
// returns up to `max` { slot, x, y, src } entries (only tiles that are available).
export function assignTiles(visible, getPath, max) {
  const out = []
  for (const t of visible) {
    if (out.length >= max) break
    const src = getPath(t.key)
    if (src) out.push({ slot: out.length, x: Math.round(t.sx), y: Math.round(t.sy), src })
  }
  return out
}

// Diff tile-slot state. prev/next: arrays of { x, y, src, visible }. Returns the updates needed:
// [{ slot, visible, x?, y?, src? }] (x/y/src only when the slot becomes/stays visible and changed).
export function diffSlots(prev, next) {
  const out = []
  const n = Math.max(prev ? prev.length : 0, next ? next.length : 0)
  for (let i = 0; i < n; i++) {
    const p = (prev && prev[i]) || { visible: false }
    const q = (next && next[i]) || { visible: false }
    if (!q.visible) {
      if (p.visible) out.push({ slot: i, visible: false })
    } else if (!p.visible || p.x !== q.x || p.y !== q.y || p.src !== q.src) {
      out.push({ slot: i, visible: true, x: q.x, y: q.y, src: q.src, wasVisible: !!p.visible })
    }
  }
  return out
}

// Build the next slot array of fixed `size` from assignTiles() output.
export function slotsFromAssigned(used, size) {
  const out = []
  for (let i = 0; i < size; i++) {
    const u = used[i]
    out.push(u ? { x: u.x, y: u.y, src: u.src, visible: true } : { visible: false })
  }
  return out
}

// Config retry delay (ms) for the nth failed attempt (0-based): 10 s, 30 s, then 60 s forever.
export function configRetryDelay(attempt) {
  const d = [10000, 30000, 60000]
  return d[Math.min(Math.max(attempt | 0, 0), d.length - 1)]
}

// True when the tile source differs (cache must be recreated).
export function mapConfigChanged(a, b) {
  if (!a || !b) return a !== b
  return a.urlTemplate !== b.urlTemplate || a.zoom !== b.zoom || (a.rev || '') !== (b.rev || '') ||
    JSON.stringify(a.subdomains || []) !== JSON.stringify(b.subdomains || [])
}

// Stale tile files left by a crashed session in data://download.
export function isStaleTileFile(name) {
  return typeof name === 'string' && /^(converted-)?zml-download-.*\.(png|tga|jpg|jpeg|bin)$/i.test(name)
}

const WARNING_TEXT = {
  BAD_CUSTOM_URL: 'Map URL invalid \u2013 using CARTO',
  OSM_TILE_POLICY: 'OSM tiles not allowed \u2013 using CARTO',
}
export function warningText(code) {
  return typeof code === 'string' && code ? (WARNING_TEXT[code] || 'Map: ' + code) : ''
}

// Cheap signature of everything the canvas overlay depends on; equal signature -> skip clear+redraw.
// center: global px {x, y} of the user; gen: route generation; segIndex/stepIndex from nav state.
export function overlaySignature(center, o) {
  const g = o || {}
  return [Math.round(center.x), Math.round(center.y), g.gen | 0, g.segIndex | 0, g.stepIndex | 0,
    g.zoom | 0, g.view || ''].join('|')
}
