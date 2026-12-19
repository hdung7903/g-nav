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
export const OPAQUE_URL_TEMPLATE = 'https://tiles.znav.invalid/{z}/{x}/{y}.png'
const OPAQUE_RE = /^https:\/\/tiles\.znav\.invalid\/(\d{1,2})\/(\d{1,7})\/(\d{1,7})\.png$/
const CUSTOM_SUBS = ['a', 'b', 'c']
const HOST_RE = /^(\{s\}\.)?[a-z0-9-]+(\.[a-z0-9-]+)*\.?(:\d{1,5})?$/i

// Authority = text after "https://" up to the first of / ? # \ (lowercase).
function authorityOf(s) {
  const m = /^https:\/\/([^/?#\\]*)/i.exec(s)
  return m ? m[1].toLowerCase() : ''
}

function hostOf(authority) {
  return authority.replace(/:\d*$/, '').replace(/\.+$/, '')
}

// tile.openstreetmap.{org,fr,de}, tile.osm.org and their subdomains forbid app use.
const OSM_RE = /(^|\.)tile\.(openstreetmap\.(org|fr|de)|osm\.org)$/
export function isOsmTileHost(u) {
  const s = typeof u === 'string' ? u.trim() : ''
  const auth = authorityOf(s)
  // Check both sides of any "@" so userinfo tricks cannot hide the real host.
  return auth.split('@').some((part) => OSM_RE.test(hostOf(part)))
}

export function isValidCustomUrl(u) {
  if (typeof u !== 'string') return false
  const s = u.trim()
  if (!/^https:\/\//i.test(s) || /[\\\s]/.test(s) || s.includes('#')) return false
  const auth = authorityOf(s)
  if (!auth || auth.includes('@') || !HOST_RE.test(auth)) return false
  // {s} only as a leading label, followed by >= 2 more labels.
  if (auth.startsWith('{s}.') && hostOf(auth.slice(4)).split('.').length < 2) return false
  const rest = s.slice('https://'.length + auth.length)
  const qi = rest.indexOf('?')
  const path = qi >= 0 ? rest.slice(0, qi) : rest
  const query = qi >= 0 ? rest.slice(qi) : ''
  if (!path.startsWith('/') || !path.includes('{z}') || !path.includes('{x}') || !path.includes('{y}')) return false
  if (TILE_TOKENS.test(query)) return false
  return true
}

// Non-secret revision of the effective tile source, so the watch can tell that the provider
// changed even though it always sees the same opaque template. Mixed with a random per-install
// salt that never leaves the phone, so the rev carries no usable information about the key
// (not even for short keys an attacker could brute-force against an unsalted hash).
export function configRev(base, z, salt = '') {
  const str = salt + '|' + base.template + '|' + base.subdomains.join(',') + '|' + z
  let h = 5381
  for (let i = 0; i < str.length; i++) h = ((h * 33) ^ str.charCodeAt(i)) >>> 0
  return h.toString(16)
}

function opaque(z, base, warning, salt) {
  const map = { urlTemplate: OPAQUE_URL_TEMPLATE, subdomains: [], zoom: z, attribution: base.attribution }
  if (base.template) map.rev = configRev(base, z, salt)
  if (warning) map.warning = warning
  return { map, warning }
}

// Phone-side only: the real template and its subdomains for the current settings.
function resolveReal({ provider, customUrl } = {}) {
  if (provider === 'custom' && !isOsmTileHost(customUrl) && isValidCustomUrl(customUrl)) {
    return { template: customUrl.trim(), subdomains: CUSTOM_SUBS, attribution: '© OpenStreetMap' }
  }
  const p = PRESETS[provider] || PRESETS[DEFAULT_PROVIDER]
  return { template: p.urlTemplate, subdomains: p.subdomains, attribution: p.attribution }
}

// Returns { map, warning? }. The map object is opaque: it never contains any part of a custom
// template (host, path, key). The real URL is rebuilt phone-side by wrapDownload().
// Random salt for configRev; generated once by the side service and kept in settingsStorage.
export function newRevSalt() {
  let s = ''
  for (let i = 0; i < 4; i++) s += Math.floor(Math.random() * 0x100000000).toString(16).padStart(8, '0')
  return s
}

export function buildMapConfig({ provider, customUrl, zoom, salt } = {}) {
  const z = clampZoom(zoom)
  let warning
  if (provider === 'custom') {
    if (isOsmTileHost(customUrl)) warning = 'OSM_TILE_POLICY'
    else if (!isValidCustomUrl(customUrl)) warning = 'BAD_CUSTOM_URL'
  }
  return opaque(z, resolveReal({ provider, customUrl }), warning, salt || '')
}

// '' | 'BAD_CUSTOM_URL' | 'OSM_TILE_POLICY' for the settings page.
export function mapWarning(settings) {
  return buildMapConfig(settings).warning || ''
}

// Turn an opaque watch URL into the real tile URL; null if it is not a valid opaque URL.
export function rebuildUrl(settings, url) {
  const m = typeof url === 'string' ? OPAQUE_RE.exec(url) : null
  if (!m) return null
  const z = Number(m[1])
  const x = Number(m[2])
  const y = Number(m[3])
  if (z > 20 || x >= 2 ** z || y >= 2 ** z) return null
  const r = resolveReal(settings)
  const sub = r.subdomains.length ? r.subdomains[(x + y) % r.subdomains.length] : ''
  return r.template
    .replace(/\{s\}/g, sub)
    .replace(/\{z\}/g, String(z))
    .replace(/\{x\}/g, String(x))
    .replace(/\{y\}/g, String(y))
    .replace(/\{r\}/g, '') // retina suffix: always request 256-px tiles
}

// Wrap a host's download(url, opts). Opaque URLs are rebuilt from the CURRENT settings; any other
// URL mentioning znav.invalid throws (the file pipeline turns that into a failed transfer);
// unrelated URLs pass through unchanged.
// The ZML file pipeline assigns `task.onFail = (e) => reject(Error(e.message))`, and that message
// travels back to the watch. A platform downloader might include the real URL (with the key) in
// it, so for rebuilt tile URLs we intercept onFail and pass a generic message instead.
// Best effort: if the native task object refuses accessors, it is left untouched.
export function sanitizeFailures(task) {
  if (!task || (typeof task !== 'object' && typeof task !== 'function')) return task
  try {
    // If the host object takes callbacks through a native accessor (own or on its prototype),
    // keep feeding it, otherwise the native side would never see a fail callback.
    let nativeSet
    for (let o = task; o && !nativeSet; o = Object.getPrototypeOf(o)) {
      const d = Object.getOwnPropertyDescriptor(o, 'onFail')
      if (d) { nativeSet = d.set; break }
    }
    let handler
    const wrapped = (e) => handler && handler({ message: 'Tile download failed', code: e && e.code })
    Object.defineProperty(task, 'onFail', {
      configurable: true,
      enumerable: false,
      get() { return handler ? wrapped : undefined },
      set(fn) {
        handler = typeof fn === 'function' ? fn : undefined
        if (nativeSet) nativeSet.call(task, handler ? wrapped : fn)
      },
    })
  } catch (e) { /* non-configurable native property: leave as is */ }
  return task
}

export function wrapDownload(originalFn, getSettings) {
  return function download(url, opts) {
    if (typeof url === 'string' && /znav\.invalid/i.test(url)) {
      const real = rebuildUrl(getSettings(), url)
      if (!real) throw new Error('Rejected tile URL')
      return sanitizeFailures(originalFn.call(this, real, opts))
    }
    return originalFn.call(this, url, opts)
  }
}
