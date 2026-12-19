import { BaseSideService } from '@zeppos/zml/base-side'
import { sidePlugin } from '@zeppos/zml/file-pipeline/side'
import { geocode } from './geocode.js'
import { createHandler } from './handler.js'
import { mapWarning, restoreFromSettings } from './lib/map-config.js'

const handler = createHandler({ getItem: (k) => settings.settingsStorage.getItem(k) })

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
    const results = await geocode(q, handler.getLastFrom())
    if (seq !== searchSeq) return
    settings.settingsStorage.setItem('searchResults', JSON.stringify(results))
    settings.settingsStorage.setItem('searchStatus', results.length ? 'ok' : 'empty')
  } catch (e) {
    if (seq !== searchSeq) return
    settings.settingsStorage.setItem('searchResults', '[]')
    settings.settingsStorage.setItem('searchStatus', 'error')
  }
}

const mapSettings = () => ({
  provider: settings.settingsStorage.getItem('mapProvider'),
  customUrl: settings.settingsStorage.getItem('mapCustomUrl'),
  zoom: settings.settingsStorage.getItem('mapZoom'),
})

function syncMapWarning() {
  const w = mapWarning(mapSettings())
  if ((settings.settingsStorage.getItem('mapWarning') || '') !== w) settings.settingsStorage.setItem('mapWarning', w)
}

BaseSideService.use(sidePlugin)

AppSideService(
  BaseSideService({
    onInit() {
      syncMapWarning()
      // The file pipeline calls this.download(url) with the URL the watch sent. The watch only
      // knows the redacted template; put the secret query/path back here, phone-side.
      const orig = this.download
      if (typeof orig === 'function') {
        this.download = (url, opts) => orig.call(this, restoreFromSettings(mapSettings(), url), opts)
      }
    },

    // ZML hook; also fires on cold start with key === null (ignored).
    onSettingsChange({ key, newValue }) {
      if (key === 'searchQuery') runSearch(newValue)
      if (key === 'mapProvider' || key === 'mapCustomUrl' || key === 'mapZoom') syncMapWarning()
    },

    onRequest(req, res) {
      return handler.onRequest(req, res)
    },

    onRun() {},
    onDestroy() {},
  }),
)
