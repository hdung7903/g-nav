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
