// Geocoding via Photon with Nominatim fallback. `fetchJson(url)` is injected for testability.
import { fetchJson as defaultFetchJson } from './lib/http.js'

export function parsePhoton(json) {
  const out = []
  for (const f of (json && json.features) || []) {
    const p = f.properties || {}
    const c = f.geometry && f.geometry.coordinates
    if (!c || c.length < 2) continue
    const street = [p.street, p.housenumber].filter(Boolean).join(' ')
    const parts = [p.name, street, p.district || p.locality, p.city || p.county, p.state, p.country]
    out.push({ name: dedupe(parts).join(', '), lat: round(c[1]), lon: round(c[0]) })
  }
  return out
}

export function parseNominatim(json) {
  const out = []
  for (const r of Array.isArray(json) ? json : []) {
    const lat = parseFloat(r.lat), lon = parseFloat(r.lon)
    if (isNaN(lat) || isNaN(lon)) continue
    out.push({ name: r.display_name || r.name || '', lat: round(lat), lon: round(lon) })
  }
  return out
}

function dedupe(parts) {
  const seen = []
  for (const p of parts) if (p && seen.indexOf(p) < 0) seen.push(p)
  return seen
}
function round(v) {
  return Math.round(v * 1e6) / 1e6
}

export async function geocode(query, bias, fetchJson = defaultFetchJson) {
  const q = encodeURIComponent(query)
  let url = `https://photon.komoot.io/api/?q=${q}&limit=8`
  if (bias && typeof bias.lat === 'number' && typeof bias.lon === 'number') {
    url += `&lat=${bias.lat}&lon=${bias.lon}`
  }
  try {
    const res = parsePhoton(await fetchJson(url))
    if (res.length) return res
  } catch (e) {
    // fall through to Nominatim
  }
  const nom = await fetchJson(`https://nominatim.openstreetmap.org/search?format=jsonv2&q=${q}&limit=8`)
  return parseNominatim(nom)
}
