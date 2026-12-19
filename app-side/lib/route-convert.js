// Convert an OSRM route response into the compact ZNav Route. Pure, no Zepp imports.
import { decodePolyline } from './polyline.js'
import { simplifyToLimit } from './simplify.js'

// Duplicated from shared/protocol.js (contract).
export const MANEUVER = {
  DEPART: 'depart',
  STRAIGHT: 'straight',
  SLIGHT_LEFT: 'slight-left',
  LEFT: 'left',
  SHARP_LEFT: 'sharp-left',
  SLIGHT_RIGHT: 'slight-right',
  RIGHT: 'right',
  SHARP_RIGHT: 'sharp-right',
  UTURN: 'uturn',
  ROUNDABOUT: 'roundabout',
  ARRIVE: 'arrive',
}

const MODIFIER = {
  'uturn': MANEUVER.UTURN,
  'sharp left': MANEUVER.SHARP_LEFT,
  'left': MANEUVER.LEFT,
  'slight left': MANEUVER.SLIGHT_LEFT,
  'straight': MANEUVER.STRAIGHT,
  'slight right': MANEUVER.SLIGHT_RIGHT,
  'right': MANEUVER.RIGHT,
  'sharp right': MANEUVER.SHARP_RIGHT,
}

// Returns {type, exit?} or null if the step should be dropped.
export function mapManeuver(m) {
  const t = m.type
  const mod = m.modifier
  switch (t) {
    case 'depart': return { type: MANEUVER.DEPART }
    case 'arrive': return { type: MANEUVER.ARRIVE }
    case 'roundabout':
    case 'rotary': {
      const r = { type: MANEUVER.ROUNDABOUT }
      if (typeof m.exit === 'number') r.exit = m.exit
      return r
    }
    case 'exit roundabout':
    case 'exit rotary':
    case 'notification':
    case 'new name':
      return null
    case 'continue':
      if (!mod || mod === 'straight') return null
      return { type: MODIFIER[mod] || MANEUVER.STRAIGHT }
    case 'fork': {
      // forks are usually gentle: left/right -> slight
      if (mod === 'left') return { type: MANEUVER.SLIGHT_LEFT }
      if (mod === 'right') return { type: MANEUVER.SLIGHT_RIGHT }
      return { type: MODIFIER[mod] || MANEUVER.STRAIGHT }
    }
    case 'merge':
    case 'on ramp':
    case 'off ramp':
    case 'turn':
    case 'end of road':
    case 'roundabout turn':
    default:
      return { type: MODIFIER[mod] || MANEUVER.STRAIGHT }
  }
}

function r5(v) {
  return Math.round(v * 1e5) / 1e5
}

function sqDist(a, b) {
  const dy = a[0] - b[0]
  const dx = (a[1] - b[1]) * Math.cos((a[0] * Math.PI) / 180)
  return dx * dx + dy * dy
}

function noRoute() {
  const e = new Error('NO_ROUTE')
  e.code = 'NO_ROUTE'
  return e
}

function decodeGeometry(g) {
  if (!g) return null
  if (typeof g === 'string') return decodePolyline(g, 6)
  if (Array.isArray(g.coordinates)) return g.coordinates.map(([lo, la]) => [la, lo])
  return null
}

const NEAREST_WINDOW = 2000 // points; only bounds the "nearest" fallback
const NEAR_SQ = 2e-5 * 2e-5 // ~2 m in degrees^2

// Fallback when step geometries are unavailable: scanning forward from the previous
// manoeuvre, collect points within ~2 m of the manoeuvre location. On self-crossing routes
// several passes match; pick the one whose along-route distance best fits OSRM's cumulative
// step distance (`expected`), else the first. If nothing is within 2 m, use the nearest
// point within a bounded window so a distant revisit can't be chosen.
function searchForward(full, loc, from, cum, expected) {
  const start = Math.min(from, full.length - 1)
  const nearestEnd = Math.min(full.length, start + NEAREST_WINDOW)
  const useDist = cum && Number.isFinite(expected)
  let best = Infinity
  let idx = start
  let match = -1
  let matchErr = Infinity
  for (let i = start; i < full.length; i++) {
    const d = sqDist(full[i], loc)
    if (d <= NEAR_SQ) {
      if (!useDist) return i
      const err = Math.abs(cum[i] - expected)
      if (err < matchErr) { matchErr = err; match = i }
    }
    if (i < nearestEnd && d < best) { best = d; idx = i }
  }
  return match >= 0 ? match : idx
}

// Cumulative along-route distance in metres (equirectangular approximation).
function cumulative(full) {
  const cum = [0]
  for (let i = 1; i < full.length; i++) cum.push(cum[i - 1] + Math.sqrt(sqDist(full[i - 1], full[i])) * 111320)
  return cum
}

// opts: { tolerance=5, maxPoints=600 }
// Throws code NO_ROUTE for unroutable/empty responses; any other exception is a bug (INTERNAL upstream).
export function convertRoute(osrm, dest, profile, opts = {}) {
  const route = osrm && osrm.routes && osrm.routes[0]
  if (!osrm || osrm.code !== 'Ok' || !route) throw noRoute()
  const full = decodeGeometry(route.geometry)
  if (!full || full.length < 2) throw noRoute()
  const rawSteps = []
  for (const leg of route.legs || []) for (const s of leg.steps || []) rawSteps.push(s)

  // Exact start index of each raw step in the full geometry: cumulative count of step geometry
  // points (consecutive steps share their boundary point). Only trusted if it adds up.
  let starts = null
  {
    const arr = []
    let acc = 0
    let ok = rawSteps.length > 0
    for (const s of rawSteps) {
      const g = ok ? decodeGeometry(s.geometry) : null
      if (!g || g.length < 1) { ok = false; break }
      arr.push(acc)
      acc += g.length - 1
    }
    if (ok && acc + 1 === full.length) starts = arr
  }

  const mapped = []
  let prev = 0
  const cum = starts ? null : cumulative(full)
  let expected = 0 // OSRM cumulative distance at the start of step k
  rawSteps.forEach((s, k) => {
    const stepStart = expected
    expected += typeof s.distance === 'number' ? s.distance : NaN
    const mm = mapManeuver(s.maneuver || {})
    if (!mm) return
    let idx
    if (mm.type === MANEUVER.DEPART) idx = 0
    else if (mm.type === MANEUVER.ARRIVE) idx = full.length - 1
    else if (starts) idx = starts[k]
    else {
      const l = s.maneuver && s.maneuver.location
      if (!l) return
      idx = searchForward(full, [l[1], l[0]], prev, cum, stepStart)
    }
    idx = Math.max(prev, Math.min(idx, full.length - 1))
    prev = idx
    mapped.push({ rawIdx: idx, type: mm.type, exit: mm.exit, name: s.name || s.ref || '' })
  })
  if (!mapped.length || mapped[mapped.length - 1].type !== MANEUVER.ARRIVE) {
    // ensure the route ends with an arrive step
    mapped.push({ rawIdx: full.length - 1, type: MANEUVER.ARRIVE, exit: undefined, name: '' })
  }
  mapped[mapped.length - 1].rawIdx = full.length - 1

  const keepIdx = simplifyToLimit(full, opts.tolerance || 5, opts.maxPoints || 600, mapped.map((m) => m.rawIdx))
  const pos = new Map(keepIdx.map((orig, k) => [orig, k]))
  const points = keepIdx.map((i) => [r5(full[i][0]), r5(full[i][1])])
  if (points.length < 2) throw noRoute()
  const steps = mapped.map((m) => {
    const st = { i: pos.get(m.rawIdx), type: m.type, name: m.name }
    if (m.exit !== undefined) st.exit = m.exit
    return st
  })
  // validate step indices
  let last = 0
  for (const st of steps) {
    if (!Number.isInteger(st.i) || st.i < 0 || st.i > points.length - 1 || st.i < last) {
      throw new Error('INTERNAL: invalid step index ' + st.i)
    }
    last = st.i
  }
  if (steps[steps.length - 1].type !== MANEUVER.ARRIVE || steps[steps.length - 1].i !== points.length - 1) {
    throw new Error('INTERNAL: last step is not arrive at end')
  }

  return {
    dest: { name: dest.name, lat: dest.lat, lon: dest.lon },
    profile,
    distance: Math.round(route.distance),
    duration: Math.round(route.duration),
    points,
    steps,
  }
}
