// Fetch route from OSRM (FOSSGIS) and convert to compact format.
import { fetchJson as defaultFetchJson } from './lib/http.js'
import { convertRoute } from './lib/route-convert.js'

export { convertRoute }

export function buildUrl(profile, from, dest) {
  const p = profile === 'bike' || profile === 'car' ? profile : 'foot'
  return `https://routing.openstreetmap.de/routed-${p}/route/v1/driving/${from.lon},${from.lat};${dest.lon},${dest.lat}?overview=full&geometries=polyline6&steps=true`
}

// Throws Error with message NO_ROUTE | NETWORK | INTERNAL.
export async function getRoute(from, dest, profile, fetchJson = defaultFetchJson) {
  let json
  try {
    json = await fetchJson(buildUrl(profile, from, dest))
  } catch (e) {
    // OSRM returns HTTP 400 with code NoRoute for unroutable; treat other failures as network.
    throw new Error(/HTTP 400/.test(String(e && e.message)) ? 'NO_ROUTE' : 'NETWORK')
  }
  try {
    return convertRoute(json, dest, profile === 'bike' || profile === 'car' ? profile : 'foot')
  } catch (e) {
    if (e && e.code === 'NO_ROUTE') throw new Error('NO_ROUTE')
    console.log('convertRoute failed: ' + ((e && e.message) || e))
    throw new Error('INTERNAL')
  }
}
