// Web Mercator helpers (256-px tiles). Pure, no platform APIs.
export const TILE = 256
const MAX_LAT = 85.0511
const RAD = Math.PI / 180

export function project(lat, lon, z) {
  const la = lat > MAX_LAT ? MAX_LAT : lat < -MAX_LAT ? -MAX_LAT : lat
  const size = TILE * Math.pow(2, z)
  const s = Math.sin(la * RAD)
  return {
    x: ((lon + 180) / 360) * size,
    y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * size,
  }
}

export function unproject(x, y, z) {
  const size = TILE * Math.pow(2, z)
  const n = Math.PI - (2 * Math.PI * y) / size
  return {
    lat: (Math.atan(Math.sinh(n)) * 180) / Math.PI,
    lon: (x / size) * 360 - 180,
  }
}

// Template placeholders: {z} {x} {y} {s} {r}. {r} (retina suffix) is always "".
export function tileUrl(template, z, x, y, subdomains) {
  const n = subdomains && subdomains.length ? subdomains.length : 0
  const s = n ? String(subdomains[(((x + y) % n) + n) % n]) : ''
  return String(template).replace(/\{([zxysr])\}/g, (m, k) =>
    k === 'z' ? z : k === 'x' ? x : k === 'y' ? y : k === 's' ? s : '')
}
