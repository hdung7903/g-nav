// Generates maneuver arrow PNGs (200x200) and the app icon (248x248) using only Node built-ins.
// Usage: node scripts/gen-arrows.mjs   -> assets/common.s/arrows/<type>.png, assets/common.s/icon.png
import { deflateSync } from 'node:zlib'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const OUT = process.env.ARROW_OUT || join(dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'common.s')
const PREVIEW_BG = process.env.ARROW_PREVIEW_BG === '1' // debug: opaque dark-grey background
const WHITE = [255, 255, 255]
const GREEN = [61, 220, 132]

// ---------- PNG encoder ----------
const CRC = new Uint32Array(256).map((_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
function crc32(buf) {
  let c = 0xffffffff
  for (const b of buf) c = CRC[(c ^ b) & 255] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
function chunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(td))
  return Buffer.concat([len, td, crc])
}
function encodePng(w, h, rgba) {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(h, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // RGBA
  const raw = Buffer.alloc((w * 4 + 1) * h)
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0
    rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4)
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

// ---------- rasteriser ----------
// Shapes: {k:'line', pts:[[x,y]...], r} thick polyline w/ round caps; {k:'tri', a,b,c}; {k:'disc', c, r};
// {k:'ring', c, r, t}. Each has colour. Later shapes paint over earlier ones.
function distSeg(px, py, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1]
  const l2 = dx * dx + dy * dy
  let t = l2 ? ((px - a[0]) * dx + (py - a[1]) * dy) / l2 : 0
  t = Math.max(0, Math.min(1, t))
  return Math.hypot(px - (a[0] + t * dx), py - (a[1] + t * dy))
}
function inTri(px, py, [a, b, c]) {
  const s = (p, q, r) => (p[0] - r[0]) * (q[1] - r[1]) - (q[0] - r[0]) * (p[1] - r[1])
  const p = [px, py]
  const d1 = s(p, a, b), d2 = s(p, b, c), d3 = s(p, c, a)
  return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0))
}
function hit(sh, x, y) {
  switch (sh.k) {
    case 'line':
      for (let i = 0; i < sh.pts.length - 1; i++) if (distSeg(x, y, sh.pts[i], sh.pts[i + 1]) <= sh.r) return true
      return false
    case 'tri': return inTri(x, y, sh.p)
    case 'disc': return Math.hypot(x - sh.c[0], y - sh.c[1]) <= sh.r
    case 'ring': return Math.abs(Math.hypot(x - sh.c[0], y - sh.c[1]) - sh.r) <= sh.t / 2
    case 'clear': return Math.hypot(x - sh.c[0], y - sh.c[1]) <= sh.r
  }
  return false
}
function render(size, shapes, ss = 4, scale = 1) {
  const buf = Buffer.alloc(size * size * 4)
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    // accumulate premultiplied colour over subsamples
    let r = 0, g = 0, b = 0, a = 0
    for (let sy = 0; sy < ss; sy++) for (let sx = 0; sx < ss; sx++) {
      const px = (x + (sx + 0.5) / ss) / scale, py = (y + (sy + 0.5) / ss) / scale
      let col = null
      for (const sh of shapes) if (hit(sh, px, py)) col = sh.k === 'clear' ? null : sh.col
      if (col) { r += col[0]; g += col[1]; b += col[2]; a++ }
    }
    const n = ss * ss, o = (y * size + x) * 4
    if (PREVIEW_BG) { buf[o] = 40; buf[o + 1] = 40; buf[o + 2] = 40; buf[o + 3] = 255 }
    if (a && PREVIEW_BG) { buf[o] = r / a; buf[o + 1] = g / a; buf[o + 2] = b / a }
    else if (a) { buf[o] = r / a; buf[o + 1] = g / a; buf[o + 2] = b / a; buf[o + 3] = Math.round((255 * a) / n) }
  }
  return encodePng(size, size, buf)
}

// ---------- arrow construction ----------
const SW = 15 // half stroke width -> 30 px shaft
// Thick path ending in a triangular head pointing along the last segment.
function arrow(pts, col = WHITE, headLen = 52, headHalf = 40) {
  const n = pts.length
  const [ex, ey] = pts[n - 1], [sx, sy] = pts[n - 2]
  const d = Math.hypot(ex - sx, ey - sy)
  const ux = (ex - sx) / d, uy = (ey - sy) / d
  const base = [ex, ey]
  const tip = [ex + ux * headLen, ey + uy * headLen]
  const nx = -uy, ny = ux
  return [
    { k: 'line', pts, r: SW, col },
    { k: 'tri', p: [tip, [base[0] + nx * headHalf, base[1] + ny * headHalf], [base[0] - nx * headHalf, base[1] - ny * headHalf]], col },
  ]
}
const mirror = (pts) => pts.map(([x, y]) => [200 - x, y])
function arc(cx, cy, r, a0, a1, steps = 32) {
  const out = []
  for (let i = 0; i <= steps; i++) {
    const a = ((a0 + ((a1 - a0) * i) / steps) * Math.PI) / 180
    out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)])
  }
  return out
}

const LEFT = {
  straight: [[100, 190], [100, 80]],
  'slight-left': [[110, 190], [110, 125], [72, 78]],
  left: [[130, 190], [130, 105], [62, 105]],
  'sharp-left': [[132, 190], [132, 70], [72, 128]],
}
const A = {}
A.depart = () => [...arrow([[100, 190], [100, 80]], GREEN), { k: 'disc', c: [100, 186], r: 22, col: GREEN }]
A.straight = () => arrow(LEFT.straight)
for (const k of ['slight', 'sharp', '']) {
  const name = k ? `${k}-` : ''
  A[`${name}left`] = () => arrow(LEFT[`${name}left`])
  A[`${name}right`] = () => arrow(mirror(LEFT[`${name}left`]))
}
A.uturn = () =>
  arrow([[60, 190], [60, 95], ...arc(100, 95, 40, 180, 360, 24).slice(1), [140, 95], [140, 125]].filter(Boolean), WHITE, 48, 38)
A.roundabout = () => [
  { k: 'ring', c: [100, 122], r: 40, t: 20, col: WHITE },
  { k: 'line', pts: [[100, 195], [100, 160]], r: 10, col: WHITE },
  ...arrow([[100, 90], [100, 55]], GREEN, 40, 34),
]
A.arrive = () => [
  { k: 'disc', c: [100, 85], r: 62, col: GREEN },
  { k: 'tri', p: [[52, 118], [148, 118], [100, 190]], col: GREEN },
  { k: 'clear', c: [100, 85], r: 26 },
]

// ---------- icon ----------
function icon() {
  const bg = [{ k: 'disc', c: [124, 124], r: 124, col: [20, 24, 28] }]
  const s = 248 / 200
  const sc = (shapes) => shapes.map((sh) => {
    const f = (p) => [p[0] * s, p[1] * s]
    if (sh.k === 'line') return { ...sh, pts: sh.pts.map(f), r: sh.r * s }
    if (sh.k === 'tri') return { ...sh, p: sh.p.map(f) }
    return { ...sh, c: f(sh.c), r: sh.r * s }
  })
  // location-style chevron: green arrow pointing up, centred and scaled down
  const inner = arrow([[100, 150], [100, 100]], GREEN, 64, 52)
  const scaled = sc(inner).map((sh) => {
    const sh2 = JSON.parse(JSON.stringify(sh))
    return sh2
  })
  return render(248, [...bg, ...scaled, { k: 'ring', c: [124, 124], r: 112, t: 6, col: GREEN }], 3)
}

mkdirSync(join(OUT, 'arrows'), { recursive: true })
for (const [name, fn] of Object.entries(A)) writeFileSync(join(OUT, 'arrows', `${name}.png`), render(200, fn()))
// 96x96 variants for the map-view turn card (same shapes, sampled at 0.48 scale)
mkdirSync(join(OUT, 'arrows_small'), { recursive: true })
for (const [name, fn] of Object.entries(A)) writeFileSync(join(OUT, 'arrows_small', `${name}.png`), render(96, fn(), 4, 0.48))
writeFileSync(join(OUT, 'icon.png'), icon())
console.log(`wrote ${Object.keys(A).length} arrows (200px + 96px) + icon to ${OUT}`)
