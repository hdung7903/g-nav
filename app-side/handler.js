// Pure request handler (no Zepp imports) so it can be unit tested in node.
import { getRoute } from './route.js'
import { buildMapConfig } from './lib/map-config.js'
import { fetchJson as defaultFetchJson } from './lib/http.js'

function readJson(v) {
  if (!v) return null
  try {
    return typeof v === 'string' ? JSON.parse(v) : v
  } catch (e) {
    return null
  }
}

const KNOWN_ERRORS = ['NO_ROUTE', 'NETWORK', 'INTERNAL']

export function createHandler({ getItem, fetchJson = defaultFetchJson }) {
  let lastFrom = null

  function getProfile() {
    const p = getItem('profile')
    return p === 'bike' || p === 'car' ? p : 'foot'
  }

  function getDestination() {
    const d = readJson(getItem('destination'))
    if (d && typeof d.lat === 'number' && typeof d.lon === 'number') return d
    return null
  }

  function onRequest(req, res) {
    const method = req && req.method
    const params = (req && req.params) || {}
    if (method === 'GET_DESTINATION') {
      res(null, { ok: true, destination: getDestination(), profile: getProfile() })
      return
    }
    if (method === 'GET_MAP_CONFIG') {
      const cfg = buildMapConfig({
        provider: getItem('mapProvider'),
        customUrl: getItem('mapCustomUrl'),
        zoom: getItem('mapZoom'),
      })
      // cfg.secret stays on the phone; never forward it.
      res(null, { ok: true, map: cfg.map, ...(cfg.warning ? { warning: cfg.warning } : {}) })
      return
    }
    if (method === 'GET_ROUTE') {
      const dest = getDestination()
      if (!dest) {
        res(null, { ok: false, error: 'NO_DESTINATION' })
        return
      }
      const from = params.from
      if (!from || typeof from.lat !== 'number' || typeof from.lon !== 'number') {
        res(null, { ok: false, error: 'BAD_REQUEST' })
        return
      }
      lastFrom = { lat: from.lat, lon: from.lon }
      return getRoute(from, dest, getProfile(), fetchJson)
        .then((route) => res(null, { ok: true, route }))
        .catch((e) => {
          const m = e && e.message
          if (!KNOWN_ERRORS.includes(m)) console.log('GET_ROUTE failed: ' + m)
          res(null, { ok: false, error: KNOWN_ERRORS.includes(m) ? m : 'INTERNAL' })
        })
    }
    // Unknown method: do not reply, so ZML built-in plugins can handle their own methods.
  }

  return { onRequest, getLastFrom: () => lastFrom }
}
