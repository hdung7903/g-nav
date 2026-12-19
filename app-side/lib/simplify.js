// Douglas-Peucker simplification with forced-keep indices. Pure.
const R = 6371000
const RAD = Math.PI / 180

function toXY(points) {
  const lat0 = points[0][0] * RAD
  const cos = Math.cos(lat0)
  return points.map(([la, lo]) => [lo * RAD * R * cos, la * RAD * R])
}

function segDist(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1]
  const l2 = dx * dx + dy * dy
  let t = l2 === 0 ? 0 : ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2
  t = Math.max(0, Math.min(1, t))
  const x = a[0] + t * dx - p[0], y = a[1] + t * dy - p[1]
  return Math.sqrt(x * x + y * y)
}

// Returns sorted array of kept indices into `points`.
// forceKeep: Set/array of indices that must be kept.
export function simplifyIndices(points, tolerance, forceKeep = []) {
  const n = points.length
  if (n <= 2) return points.map((_, i) => i)
  const xy = toXY(points)
  const keep = new Uint8Array(n)
  keep[0] = 1
  keep[n - 1] = 1
  for (const i of forceKeep) if (i >= 0 && i < n) keep[i] = 1
  // Process each span between consecutive forced points with iterative DP.
  const anchors = []
  for (let i = 0; i < n; i++) if (keep[i]) anchors.push(i)
  for (let s = 0; s < anchors.length - 1; s++) {
    const stack = [[anchors[s], anchors[s + 1]]]
    while (stack.length) {
      const [a, b] = stack.pop()
      if (b - a < 2) continue
      let maxD = -1, idx = -1
      for (let i = a + 1; i < b; i++) {
        const d = segDist(xy[i], xy[a], xy[b])
        if (d > maxD) { maxD = d; idx = i }
      }
      if (maxD > tolerance) {
        keep[idx] = 1
        stack.push([a, idx], [idx, b])
      }
    }
  }
  const out = []
  for (let i = 0; i < n; i++) if (keep[i]) out.push(i)
  return out
}

// Simplify to at most maxPoints, growing tolerance as needed.
export function simplifyToLimit(points, tolerance = 5, maxPoints = 600, forceKeep = []) {
  let tol = tolerance
  let idx = simplifyIndices(points, tol, forceKeep)
  let guard = 0
  while (idx.length > maxPoints && guard++ < 40) {
    tol *= 1.5
    idx = simplifyIndices(points, tol, forceKeep)
  }
  return idx
}
