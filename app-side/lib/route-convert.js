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

// opts: { tolerance=5, maxPoints=600 }
export function convertRoute(osrm, dest, profile, opts = {}) {
  const route = osrm && osrm.routes && osrm.routes[0]
  if (!osrm || osrm.code !== 'Ok' || !route) {
    const e = new Error('NO_ROUTE')
    e.code = 'NO_ROUTE'
    throw e
  }
  const geom = typeof route.geometry === 'string' ? decodePolyline(route.geometry, 6) : route.geometry.coordinates.map(([lo, la]) => [la, lo])
  const full = geom
  const rawSteps = []
  for (const leg of route.legs || []) for (const s of leg.steps || []) rawSteps.push(s)

  // Map steps to nearest original point index (monotonic search).
  const mapped = []
  let from = 0
  for (const s of rawSteps) {
    const mm = mapManeuver(s.maneuver)
    if (!mm) continue
    let idx
    if (mm.type === MANEUVER.DEPART) idx = 0
    else if (mm.type === MANEUVER.ARRIVE) idx = full.length - 1
    else {
      const loc = [s.maneuver.location[1], s.maneuver.location[0]]
      let best = Infinity
      idx = from
      for (let i = from; i < full.length; i++) {
        const d = sqDist(full[i], loc)
        if (d < best) { best = d; idx = i }
      }
      from = idx
    }
    mapped.push({ rawIdx: idx, type: mm.type, exit: mm.exit, name: s.name || s.ref || '' })
  }

  const keepIdx = simplifyToLimit(full, opts.tolerance || 5, opts.maxPoints || 600, mapped.map((m) => m.rawIdx))
  const pos = new Map(keepIdx.map((orig, k) => [orig, k]))
  const points = keepIdx.map((i) => [r5(full[i][0]), r5(full[i][1])])
  const steps = mapped.map((m) => {
    const st = { i: pos.get(m.rawIdx), type: m.type, name: m.name }
    if (m.exit !== undefined) st.exit = m.exit
    return st
  })

  return {
    dest: { name: dest.name, lat: dest.lat, lon: dest.lon },
    profile,
    distance: Math.round(route.distance),
    duration: Math.round(route.duration),
    points,
    steps,
  }
}
