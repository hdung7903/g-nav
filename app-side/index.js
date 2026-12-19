import { BaseSideService } from '@zeppos/zml/base-side'
import { sidePlugin } from '@zeppos/zml/file-pipeline/side'
import { geocode } from './geocode.js'
import { createHandler } from './handler.js'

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

BaseSideService.use(sidePlugin)

AppSideService(
  BaseSideService({
    onInit() {},

    // ZML hook; also fires on cold start with key === null (ignored).
    onSettingsChange({ key, newValue }) {
      if (key === 'searchQuery') runSearch(newValue)
    },

    onRequest(req, res) {
      return handler.onRequest(req, res)
    },

    onRun() {},
    onDestroy() {},
  }),
)
