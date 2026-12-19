// Pure geo helpers. Points are {lat, lon} or [lat, lon].
const R = 6371008.8
const RAD = Math.PI / 180

function lat(p) { return Array.isArray(p) ? p[0] : p.lat }
function lon(p) { return Array.isArray(p) ? p[1] : p.lon }

export function haversine(a, b) {
  const la1 = lat(a) * RAD
  const la2 = lat(b) * RAD
  const dLa = la2 - la1
  const dLo = (lon(b) - lon(a)) * RAD
  const s = Math.sin(dLa / 2)
  const t = Math.sin(dLo / 2)
  const h = s * s + Math.cos(la1) * Math.cos(la2) * t * t
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)))
}

// Project p onto segment a-b (local equirectangular around a).
// Returns { point: {lat, lon}, t (0..1), distance (m from p to point) }.
export function projectOnSegment(p, a, b) {
  const la = lat(a)
  const lo = lon(a)
  const kx = Math.cos(la * RAD) * R * RAD
  const ky = R * RAD
  const bx = (lon(b) - lo) * kx
  const by = (lat(b) - la) * ky
  const px = (lon(p) - lo) * kx
  const py = (lat(p) - la) * ky
  const len2 = bx * bx + by * by
  let t = len2 > 0 ? (px * bx + py * by) / len2 : 0
  if (t < 0) t = 0
  else if (t > 1) t = 1
  const dx = px - t * bx
  const dy = py - t * by
  return {
    point: { lat: la + (t * by) / ky, lon: lo + (t * bx) / kx },
    t: t,
    distance: Math.sqrt(dx * dx + dy * dy),
  }
}

// Initial bearing a -> b in degrees [0, 360).
export function bearing(a, b) {
  const la1 = lat(a) * RAD
  const la2 = lat(b) * RAD
  const dLo = (lon(b) - lon(a)) * RAD
  const y = Math.sin(dLo) * Math.cos(la2)
  const x = Math.cos(la1) * Math.sin(la2) - Math.sin(la1) * Math.cos(la2) * Math.cos(dLo)
  return (Math.atan2(y, x) / RAD + 360) % 360
}

export function formatDistance(m) {
  if (!(m > 0)) return '0 m'
  if (m < 995) return Math.round(m / 10) * 10 + ' m'
  const km = m / 1000
  if (km < 9.95) return km.toFixed(1) + ' km'
  return Math.round(km) + ' km'
}

export function formatDuration(s) {
  if (!(s > 0)) return '0 min'
  const min = Math.max(1, Math.round(s / 60))
  if (min < 60) return min + ' min'
  const h = Math.floor(min / 60)
  const r = min % 60
  return r ? h + ' h ' + r + ' min' : h + ' h'
}
