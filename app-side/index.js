import { BaseSideService } from '@zeppos/zml/base-side'
import { geocode } from './geocode.js'
import { getRoute } from './route.js'

function readJson(v) {
  if (!v) return null
  try {
    return typeof v === 'string' ? JSON.parse(v) : v
  } catch (e) {
    return null
  }
}

function getProfile() {
  const p = settings.settingsStorage.getItem('profile')
  return p === 'bike' || p === 'car' ? p : 'foot'
}

function getDestination() {
  const d = readJson(settings.settingsStorage.getItem('destination'))
  if (d && typeof d.lat === 'number' && typeof d.lon === 'number') return d
  return null
}

let lastFrom = null
let searchSeq = 0

async function runSearch(query) {
  const seq = ++searchSeq
  const q = (query || '').trim()
  if (!q) {
    settings.settingsStorage.setItem('searchResults', '[]')
    return
  }
  settings.settingsStorage.setItem('searchStatus', 'searching')
  try {
    const results = await geocode(q, lastFrom)
    if (seq !== searchSeq) return
    settings.settingsStorage.setItem('searchResults', JSON.stringify(results))
    settings.settingsStorage.setItem('searchStatus', results.length ? 'ok' : 'empty')
  } catch (e) {
    if (seq !== searchSeq) return
    settings.settingsStorage.setItem('searchResults', '[]')
    settings.settingsStorage.setItem('searchStatus', 'error')
  }
}

AppSideService(
  BaseSideService({
    onInit() {},

    // ZML hook; also fires on cold start with key === null (ignored).
    onSettingsChange({ key, newValue }) {
      if (key === 'searchQuery') runSearch(newValue)
    },

    onRequest(req, res) {
      const method = req && req.method
      const params = (req && req.params) || {}
      if (method === 'GET_DESTINATION') {
        res(null, { ok: true, destination: getDestination(), profile: getProfile() })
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
        getRoute(from, dest, getProfile())
          .then((route) => res(null, { ok: true, route }))
          .catch((e) => res(null, { ok: false, error: (e && e.message) || 'NETWORK' }))
        return
      }
      // Unknown method: do not reply, so ZML built-in plugins can handle their own methods.
    },

    onRun() {},
    onDestroy() {},
  }),
)
