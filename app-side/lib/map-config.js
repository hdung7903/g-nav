// Pure map tile config (no Zepp imports). See docs/ARCHITECTURE.md "Map view v2 contract".
const SUBS = ['a', 'b', 'c', 'd']
export const PRESETS = {
  'carto-dark': {
    urlTemplate: 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png',
    subdomains: SUBS,
    attribution: '© OpenStreetMap © CARTO',
  },
  'carto-light': {
    urlTemplate: 'https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}.png',
    subdomains: SUBS,
    attribution: '© OpenStreetMap © CARTO',
  },
}
export const DEFAULT_PROVIDER = 'carto-dark'
export const DEFAULT_ZOOM = 16

export function clampZoom(v) {
  const n = Math.round(Number(v))
  if (!Number.isFinite(n)) return DEFAULT_ZOOM
  return Math.min(17, Math.max(15, n))
}

const TILE_TOKENS = /\{[zxysr]\}/
const KEY_SEGMENT = /^[A-Za-z0-9_-]{20,}$/

function parseHost(u) {
  const m = /^https:\/\/([^/?#\s]+)/i.exec(u)
  return m ? m[1].toLowerCase().replace(/:\d+$/, '').replace(/^[^@]*@/, '') : ''
}

// tile.openstreetmap.org, *.tile.openstreetmap.org, tile.osm.org forbid app use.
export function isOsmTileHost(u) {
  const h = parseHost(typeof u === 'string' ? u.trim() : '')
  return /(^|\.)tile\.openstreetmap\.org$/.test(h) || /(^|\.)tile\.osm\.org$/.test(h)
}

export function isValidCustomUrl(u) {
  if (typeof u !== 'string') return false
  const s = u.trim()
  if (!(/^https:\/\//i.test(s) && s.includes('{z}') && s.includes('{x}') && s.includes('{y}'))) return false
  // Tile tokens inside the query would be lost by redaction (the watch cannot expand them there).
  const q = s.indexOf('?')
  if (q >= 0 && TILE_TOKENS.test(s.slice(q))) return false
  return true
}

// Redaction: the watch must never see secrets. The query string becomes `?{znavq}` and any
// path segment that looks like a key (>= 20 alnum chars) becomes `{znavp}`. The originals are
// kept phone-side in `secret` and put back by restoreUrl() just before the download.
export function redactTemplate(tpl) {
  const s = tpl.trim().replace(/#.*$/, '')
  const qi = s.indexOf('?')
  const base = qi >= 0 ? s.slice(0, qi) : s
  const q = qi >= 0 ? s.slice(qi + 1) : ''
  const m = /^(https:\/\/[^/]*)(.*)$/i.exec(base)
  const origin = m[1]
  const p = []
  const path = m[2]
    .split('/')
    .map((seg) => {
      if (KEY_SEGMENT.test(seg)) {
        p.push(seg)
        return '{znavp}'
      }
      return seg
    })
    .join('/')
  return {
    template: origin + path + (q ? '?{znavq}' : ''),
    secret: { host: parseHost(base), q, p },
  }
}

// Replace placeholders in `url` (already expanded by the watch) with the stored secrets.
// Only done when the URL's host matches the configured custom host, so a bad caller cannot
// make us send the key to another server.
export function restoreUrl(url, secret) {
  if (typeof url !== 'string' || !secret || !/\{znav[qp]\}/.test(url)) return url
  const hp = secret.host.split('{s}').map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[a-z0-9-]+')
  if (parseHost(url.replace(/\{znav[qp]\}/g, 'x')) === '' || !new RegExp('^' + hp + '$').test(parseHost(url))) return url
  let i = 0
  const out = url.replace(/\{znavp\}/g, () => (i < secret.p.length ? secret.p[i++] : '{znavp}'))
  return out.replace(/\{znavq\}/, () => secret.q)
}

function carto(z, warning) {
  const p = PRESETS[DEFAULT_PROVIDER]
  const map = { ...p, subdomains: p.subdomains.slice(), zoom: z }
  if (warning) map.warning = warning
  return { map, warning, secret: null }
}

// Returns { map, warning?, secret }. `secret` is phone-side only: never send it to the watch.
export function buildMapConfig({ provider, customUrl, zoom } = {}) {
  const z = clampZoom(zoom)
  if (provider === 'custom') {
    if (isOsmTileHost(customUrl)) return carto(z, 'OSM_TILE_POLICY')
    if (!isValidCustomUrl(customUrl)) return carto(z, 'BAD_CUSTOM_URL')
    const { template, secret } = redactTemplate(customUrl)
    return {
      map: {
        urlTemplate: template,
        subdomains: template.includes('{s}') ? ['a', 'b', 'c'] : [],
        zoom: z,
        attribution: '© OpenStreetMap',
      },
      secret,
    }
  }
  const p = PRESETS[provider] || PRESETS[DEFAULT_PROVIDER]
  return { map: { ...p, subdomains: p.subdomains.slice(), zoom: z }, secret: null }
}

// '' | 'BAD_CUSTOM_URL' | 'OSM_TILE_POLICY' for the settings page.
export function mapWarning(settings) {
  return buildMapConfig(settings).warning || ''
}

// Used by the side service's download hook.
export function restoreFromSettings(settings, url) {
  return restoreUrl(url, buildMapConfig(settings).secret)
}
