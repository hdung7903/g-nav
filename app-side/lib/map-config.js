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

export function isValidCustomUrl(u) {
  if (typeof u !== 'string') return false
  const s = u.trim()
  return /^https:\/\//i.test(s) && s.includes('{z}') && s.includes('{x}') && s.includes('{y}')
}

export function buildMapConfig({ provider, customUrl, zoom } = {}) {
  const z = clampZoom(zoom)
  if (provider === 'custom') {
    if (isValidCustomUrl(customUrl)) {
      return { map: { urlTemplate: customUrl.trim(), subdomains: SUBS.slice(), zoom: z, attribution: '© OpenStreetMap' } }
    }
    const p = PRESETS[DEFAULT_PROVIDER]
    return { map: { ...p, subdomains: p.subdomains.slice(), zoom: z }, warning: 'BAD_CUSTOM_URL' }
  }
  const p = PRESETS[provider] || PRESETS[DEFAULT_PROVIDER]
  return { map: { ...p, subdomains: p.subdomains.slice(), zoom: z } }
}
