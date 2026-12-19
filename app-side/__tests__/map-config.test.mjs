import test from 'node:test'
import assert from 'node:assert/strict'
import { buildMapConfig, clampZoom, isValidCustomUrl, redactTemplate, restoreUrl, restoreFromSettings, mapWarning, isOsmTileHost } from '../lib/map-config.js'
import { createHandler } from '../handler.js'

const call = (store, method = 'GET_MAP_CONFIG') => {
  let out
  createHandler({ getItem: (k) => store[k] }).onRequest({ method }, (e, r) => { out = r })
  return out
}

test('presets and defaults', () => {
  const d = buildMapConfig({})
  assert.equal(d.map.urlTemplate, 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png')
  assert.equal(d.map.zoom, 16)
  assert.deepEqual(d.map.subdomains, ['a', 'b', 'c', 'd'])
  assert.equal(d.map.attribution, '© OpenStreetMap © CARTO')
  assert.match(buildMapConfig({ provider: 'carto-light' }).map.urlTemplate, /light_all/)
  assert.match(buildMapConfig({ provider: 'bogus' }).map.urlTemplate, /dark_all/)
})

test('custom url valid / invalid', () => {
  const u = 'https://api.maptiler.com/maps/streets-v2/256/{z}/{x}/{y}.png?key=K'
  const ok = buildMapConfig({ provider: 'custom', customUrl: u })
  assert.equal(ok.map.urlTemplate, 'https://api.maptiler.com/maps/streets-v2/256/{z}/{x}/{y}.png?{znavq}')
  assert.deepEqual(ok.map.subdomains, [])
  assert.equal(ok.map.attribution, '© OpenStreetMap')
  assert.equal(ok.warning, undefined)
  for (const bad of ['http://a/{z}/{x}/{y}.png', 'https://a/{z}/{x}.png', '', undefined]) {
    const r = buildMapConfig({ provider: 'custom', customUrl: bad })
    assert.equal(r.warning, 'BAD_CUSTOM_URL')
    assert.match(r.map.urlTemplate, /dark_all/)
    assert.equal(isValidCustomUrl(bad), false)
  }
})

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
  assert.match(r.map.urlTemplate, /light_all/)
  const w = call({ mapProvider: 'custom', mapCustomUrl: 'ftp://x' })
  assert.equal(w.warning, 'BAD_CUSTOM_URL')
  assert.equal(call({}, 'UNKNOWN'), undefined)
})

test('subdomains only with {s}', () => {
  const r = buildMapConfig({ provider: 'custom', customUrl: 'https://{s}.example.com/{z}/{x}/{y}.png' })
  assert.deepEqual(r.map.subdomains, ['a', 'b', 'c'])
})

test('OSM tile hosts blocked', () => {
  for (const h of ['tile.openstreetmap.org', 'a.tile.openstreetmap.org', '{s}.tile.openstreetmap.org', 'tile.osm.org']) {
    const u = `https://${h}/{z}/{x}/{y}.png`
    assert.equal(isOsmTileHost(u), true)
    const r = buildMapConfig({ provider: 'custom', customUrl: u })
    assert.equal(r.warning, 'OSM_TILE_POLICY')
    assert.equal(r.map.warning, 'OSM_TILE_POLICY')
    assert.match(r.map.urlTemplate, /dark_all/)
  }
  assert.equal(isOsmTileHost('https://notile.openstreetmap.org.evil.com/{z}/{x}/{y}'), false)
  assert.equal(mapWarning({ provider: 'custom', customUrl: 'x' }), 'BAD_CUSTOM_URL')
  assert.equal(mapWarning({ provider: 'carto-dark' }), '')
})

test('redaction hides key and restores round trip', () => {
  const key = 'abcdefghij0123456789KEY'
  const u = `https://tiles.example.com/${key}/{z}/{x}/{y}.png?key=SECRET&a=1`
  const { template, secret } = redactTemplate(u)
  assert.equal(template, 'https://tiles.example.com/{znavp}/{z}/{x}/{y}.png?{znavq}')
  assert.ok(!template.includes('SECRET') && !template.includes(key))
  const watchUrl = template.replace('{z}', '16').replace('{x}', '1').replace('{y}', '2')
  assert.equal(restoreUrl(watchUrl, secret), `https://tiles.example.com/${key}/16/1/2.png?key=SECRET&a=1`)
  // wrong host: never restore
  assert.equal(restoreUrl(watchUrl.replace('tiles.example.com', 'evil.com'), secret), watchUrl.replace('tiles.example.com', 'evil.com'))
  // handler output carries no secret
  const out = call({ mapProvider: 'custom', mapCustomUrl: u })
  assert.ok(!JSON.stringify(out).includes('SECRET') && !JSON.stringify(out).includes(key))
  assert.equal(restoreFromSettings({ provider: 'custom', customUrl: u }, watchUrl), `https://tiles.example.com/${key}/16/1/2.png?key=SECRET&a=1`)
  assert.equal(restoreFromSettings({ provider: 'carto-dark' }, 'https://a.basemaps.cartocdn.com/x.png'), 'https://a.basemaps.cartocdn.com/x.png')
})

test('restore with {s} host and tokens in query invalid', () => {
  const u = 'https://{s}.ex.com/{z}/{x}/{y}.png?k=1'
  const { template, secret } = redactTemplate(u)
  assert.equal(restoreUrl(template.replace('{s}', 'b'), secret), 'https://b.ex.com/{z}/{x}/{y}.png?k=1')
  assert.equal(isValidCustomUrl('https://ex.com/{z}/{x}/{y}.png?z={z}'), false)
})
