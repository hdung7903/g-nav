import test from 'node:test'
import assert from 'node:assert/strict'
import { buildMapConfig, clampZoom, isValidCustomUrl, mapWarning, isOsmTileHost, wrapDownload, OPAQUE_URL_TEMPLATE } from '../lib/map-config.js'
import { createHandler } from '../handler.js'

const call = (store, method = 'GET_MAP_CONFIG') => {
  let out
  createHandler({ getItem: (k) => store[k] }).onRequest({ method }, (e, r) => { out = r })
  return out
}

test('zoom clamp', () => {
  assert.equal(clampZoom('14'), 15)
  assert.equal(clampZoom('20'), 17)
  assert.equal(clampZoom('17'), 17)
  assert.equal(clampZoom('x'), 16)
  assert.equal(clampZoom(undefined), 16)
})

test('handler GET_MAP_CONFIG', () => {
  const r = call({ mapProvider: 'carto-light', mapZoom: '17' })
  assert.equal(r.ok, true)
  assert.equal(r.map.zoom, 17)
  assert.equal(r.map.urlTemplate, OPAQUE_URL_TEMPLATE)
  const w = call({ mapProvider: 'custom', mapCustomUrl: 'ftp://x' })
  assert.equal(w.warning, 'BAD_CUSTOM_URL')
  assert.equal(call({}, 'UNKNOWN'), undefined)
})

const OP = OPAQUE_URL_TEMPLATE
const KEYED = 'https://{s}.tiles.example.com/KEYPATH123/{z}/{x}/{y}.png?key=SECRETQ'

test('GET_MAP_CONFIG is opaque for presets and custom', () => {
  for (const store of [{}, { mapProvider: 'carto-light', mapZoom: '17' }, { mapProvider: 'custom', mapCustomUrl: KEYED }, { mapProvider: 'custom', mapCustomUrl: 'ftp://x' }]) {
    const r = call(store)
    assert.equal(r.map.urlTemplate, OP)
    assert.deepEqual(r.map.subdomains, [])
    assert.ok(r.map.attribution)
    const j = JSON.stringify(r)
    for (const bad of ['example', 'KEYPATH', 'SECRETQ', 'cartocdn']) assert.ok(!j.includes(bad))
  }
  assert.equal(call({ mapProvider: 'carto-light', mapZoom: '17' }).map.zoom, 17)
  assert.equal(call({ mapProvider: 'custom', mapCustomUrl: 'ftp://x' }).warning, 'BAD_CUSTOM_URL')
  assert.equal(call({ mapProvider: 'custom', mapCustomUrl: 'ftp://x' }).map.warning, 'BAD_CUSTOM_URL')
})

function wrapped(settings) {
  const calls = []
  const host = { download(url, opts) { calls.push([this, url, opts]); return { task: 1 } } }
  host.download = wrapDownload(host.download, () => settings)
  return { host, calls }
}

test('wrapper rebuilds presets and custom', () => {
  let w = wrapped({ provider: 'carto-dark' })
  assert.deepEqual(w.host.download('https://tiles.znav.invalid/16/3/4.png', { a: 1 }), { task: 1 })
  assert.equal(w.calls[0][0], w.host)
  assert.equal(w.calls[0][1], 'https://d.basemaps.cartocdn.com/dark_all/16/3/4.png')
  assert.deepEqual(w.calls[0][2], { a: 1 })
  w = wrapped({ provider: 'custom', customUrl: KEYED })
  w.host.download('https://tiles.znav.invalid/16/3/5.png')
  assert.equal(w.calls[0][1], 'https://c.tiles.example.com/KEYPATH123/16/3/5.png?key=SECRETQ')
  w = wrapped({ provider: 'custom', customUrl: 'https://t.example.com/{z}/{x}/{y}.png' })
  w.host.download('https://tiles.znav.invalid/0/0/0.png')
  assert.equal(w.calls[0][1], 'https://t.example.com/0/0/0.png')
  // invalid custom settings fall back to the default preset
  w = wrapped({ provider: 'custom', customUrl: 'http://x/{z}/{x}/{y}' })
  w.host.download('https://tiles.znav.invalid/5/1/1.png')
  assert.match(w.calls[0][1], /^https:\/\/c\.basemaps\.cartocdn\.com\/dark_all\/5\/1\/1\.png$/)
})

test('wrapper rejects bad znav.invalid urls and passes others', () => {
  const { host, calls } = wrapped({ provider: 'custom', customUrl: KEYED })
  for (const u of [
    'https://tiles.znav.invalid/16/3/4.jpg',
    'https://tiles.znav.invalid/21/3/4.png',
    'https://tiles.znav.invalid/4/16/0.png',
    'https://tiles.znav.invalid/4/0/16.png',
    'https://tiles.znav.invalid/4/0/1.png?x=1',
    'https://tiles.znav.invalid/4/0/1.png/',
    'http://tiles.znav.invalid/4/0/1.png',
    'https://evil.com/tiles.znav.invalid/4/0/1.png',
    'https://tiles.znav.invalid.evil.com/4/0/1.png',
    'https://evil.com\\@tiles.znav.invalid/4/0/1.png',
    'https://x.znav.invalid/4/0/1.png',
    'https://tiles.znav.invalid/00000000/0/1.png',
  ]) assert.throws(() => host.download(u), /Rejected/, u)
  assert.equal(calls.length, 0)
  host.download('https://example.org/a.png', 7)
  assert.deepEqual([calls[0][1], calls[0][2]], ['https://example.org/a.png', 7])
})

test('invalid custom templates', () => {
  const ok = 'https://t.example.com/{z}/{x}/{y}.png'
  assert.equal(isValidCustomUrl(ok), true)
  assert.equal(isValidCustomUrl('https://{s}.example.com/{z}/{x}/{y}.png'), true)
  for (const bad of [
    'https://evil.com\\@a.tiles.example.com/{z}/{x}/{y}.png',
    'https://u:p@t.example.com/{z}/{x}/{y}.png',
    'https://user@t.example.com/{z}/{x}/{y}.png',
    'https://{s}.com/{z}/{x}/{y}.png',
    'https://{s}/{z}/{x}/{y}.png',
    'https://t.example.com/ {z}/{x}/{y}.png',
    'https://t.example.com/a?p={z}/{x}/{y}',
    'https://t.example.com/{z}/{x}/{y}.png?z={z}',
    'https://t.example.com/{z}/{x}.png',
    'https://t.example.com?x=1/{z}/{x}/{y}',
    'https://a.{s}.example.com/{z}/{x}/{y}.png',
    'http://t.example.com/{z}/{x}/{y}.png',
  ]) {
    assert.equal(isValidCustomUrl(bad), false, bad)
  }
})

test('OSM variants blocked', () => {
  for (const h of ['tile.openstreetmap.org', 'a.tile.openstreetmap.org', '{s}.tile.openstreetmap.org', 'tile.osm.org', 'b.tile.osm.org',
    'TILE.OpenStreetMap.org.', 'tile.openstreetmap.fr', 'a.tile.openstreetmap.fr', 'tile.openstreetmap.de', 'x.tile.openstreetmap.de.', 'tile.openstreetmap.org:443']) {
    const u = `https://${h}/{z}/{x}/{y}.png`
    assert.equal(isOsmTileHost(u), true, h)
    const r = buildMapConfig({ provider: 'custom', customUrl: u })
    assert.equal(r.warning, 'OSM_TILE_POLICY', h)
    assert.equal(r.map.urlTemplate, OP)
  }
  assert.equal(isOsmTileHost('https://x@tile.openstreetmap.org/{z}/{x}/{y}'), true)
  assert.equal(isOsmTileHost('https://notile.openstreetmap.org.evil.com/{z}/{x}/{y}'), false)
  assert.equal(mapWarning({ provider: 'custom', customUrl: 'x' }), 'BAD_CUSTOM_URL')
  assert.equal(mapWarning({ provider: 'carto-dark' }), '')
  // blocked OSM template falls back to carto on rebuild
  const w = wrapped({ provider: 'custom', customUrl: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png' })
  w.host.download('https://tiles.znav.invalid/3/1/1.png')
  assert.match(w.calls[0][1], /cartocdn/)
})

test('rebuilt tile download failures do not leak the real URL', async () => {
  const { wrapDownload } = await import('../lib/map-config.js')
  let task
  const orig = (url) => { task = { url }; return task }
  const settings = { mapProvider: 'custom', mapCustomUrl: 'https://tiles.example.com/{z}/{x}/{y}.png?key=SECRETKEY123', mapZoom: '16' }
  const dl = wrapDownload(orig, () => settings)
  const t = dl('https://tiles.znav.invalid/16/1/2.png', {})
  let got
  t.onFail = (e) => { got = e }        // what ZML does
  task.onFail({ message: 'GET ' + task.url + ' failed' }) // what a native downloader might do
  assert.equal(got.message, 'Tile download failed')
  assert.ok(!JSON.stringify(got).includes('SECRETKEY123'))
  t.onFail = undefined                 // ZML clears it in finally
  assert.equal(task.onFail, undefined)
})

test('map rev changes with provider at same zoom and never contains the key', () => {
  const dark = buildMapConfig({ provider: 'carto-dark', zoom: '16' }).map
  const light = buildMapConfig({ provider: 'carto-light', zoom: '16' }).map
  const custom = buildMapConfig({ provider: 'custom', customUrl: 'https://tiles.example.com/{z}/{x}/{y}.png?key=SECRETKEY123', zoom: '16' }).map
  assert.equal(dark.urlTemplate, light.urlTemplate)
  assert.ok(dark.rev && light.rev && custom.rev)
  assert.notEqual(dark.rev, light.rev)
  assert.notEqual(dark.rev, custom.rev)
  assert.ok(!JSON.stringify(custom).includes('SECRETKEY123'))
  assert.ok(!JSON.stringify(custom).includes('example.com'))
})

test('{r} retina token in custom template is expanded to empty', () => {
  const url = 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png'
  const settings = { mapProvider: 'custom', mapCustomUrl: url, mapZoom: '16' }
  if (!isValidCustomUrl(url)) return // rejected outright is also acceptable
  let got
  const dl = wrapDownload((u) => { got = u; return {} }, () => settings)
  dl('https://tiles.znav.invalid/16/52038/28850.png', {})
  assert.ok(!got.includes('{r}'), got)
  assert.ok(got.endsWith('/16/52038/28850.png'), got)
})

test('sanitizeFailures keeps feeding a native prototype accessor', async () => {
  const { sanitizeFailures } = await import('../lib/map-config.js')
  let nativeCb
  class NativeTask {}
  Object.defineProperty(NativeTask.prototype, 'onFail', {
    configurable: true,
    get() { return nativeCb },
    set(fn) { nativeCb = fn },
  })
  const t = sanitizeFailures(new NativeTask())
  let got
  t.onFail = (e) => { got = e }
  assert.equal(typeof nativeCb, 'function', 'native side received a callback')
  nativeCb({ message: 'GET https://x.example/?key=SECRETKEY123 failed', code: 7 })
  assert.deepEqual(got, { message: 'Tile download failed', code: 7 })
  t.onFail = undefined
  assert.equal(nativeCb, undefined)
})

test('rev is salted: same config, different salt -> different rev; same salt stable', () => {
  const s = { provider: 'custom', customUrl: 'https://tiles.example.com/{z}/{x}/{y}.png?key=abc', zoom: '16' }
  const a = buildMapConfig({ ...s, salt: 'aaaa' }).map.rev
  const b = buildMapConfig({ ...s, salt: 'bbbb' }).map.rev
  assert.notEqual(a, b)
  assert.equal(a, buildMapConfig({ ...s, salt: 'aaaa' }).map.rev)
})
