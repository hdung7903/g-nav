import test from 'node:test'
import assert from 'node:assert/strict'
import { buildMapConfig, clampZoom, isValidCustomUrl } from '../lib/map-config.js'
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
  assert.equal(ok.map.urlTemplate, u)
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
