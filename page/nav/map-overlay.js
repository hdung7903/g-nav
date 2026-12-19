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
