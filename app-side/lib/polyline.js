// Polyline decoding (Google encoded polyline algorithm). Pure, no Zepp imports.
// OSRM geometries=polyline6 -> precision 6. Returns [[lat, lon], ...].
export function decodePolyline(str, precision = 6) {
  const factor = Math.pow(10, precision)
  const out = []
  let index = 0, lat = 0, lon = 0
  while (index < str.length) {
    for (let k = 0; k < 2; k++) {
      let result = 0, shift = 0, b
      do {
        b = str.charCodeAt(index++) - 63
        result |= (b & 0x1f) << shift
        shift += 5
      } while (b >= 0x20 && index < str.length)
      const d = result & 1 ? ~(result >> 1) : result >> 1
      if (k === 0) lat += d
      else lon += d
    }
    out.push([lat / factor, lon / factor])
  }
  return out
}

// Encoder (used by tests).
export function encodePolyline(points, precision = 6) {
  const factor = Math.pow(10, precision)
  let pl = 0, pn = 0, s = ''
  const enc = (v) => {
    v = v < 0 ? ~(v << 1) : v << 1
    let o = ''
    while (v >= 0x20) {
      o += String.fromCharCode((0x20 | (v & 0x1f)) + 63)
      v >>= 5
    }
    return o + String.fromCharCode(v + 63)
  }
  for (const [la, lo] of points) {
    const a = Math.round(la * factor), o = Math.round(lo * factor)
    s += enc(a - pl) + enc(o - pn)
    pl = a
    pn = o
  }
  return s
}
