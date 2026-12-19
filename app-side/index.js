import { BaseSideService } from '@zeppos/zml/base-side'
import { sidePlugin } from '@zeppos/zml/file-pipeline/side'
import { geocode } from './geocode.js'
import { createHandler } from './handler.js'
import { mapWarning, wrapDownload, newRevSalt } from './lib/map-config.js'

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
      if (!settings.settingsStorage.getItem('mapRevSalt')) settings.settingsStorage.setItem('mapRevSalt', newRevSalt())
      // The watch only knows an opaque tile URL; rebuild the real one (with any key) here.
      if (typeof this.download !== 'function') {
        console.log('[znav] this.download is not a function: ZML file pipeline layout changed; map tiles will not load')
      } else {
        this.download = wrapDownload(this.download, mapSettings)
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
