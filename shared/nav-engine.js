import { haversine, projectOnSegment } from './geo.js'

const BACK_BEFORE = 5   // segments searched behind the last match
const FWD_AFTER = 30    // segments searched ahead of the last match

export function createNavigator(initialRoute, options) {
  const o = Object.assign(
    { offRouteMeters: 40, offRouteSamples: 3, arriveMeters: 20, prepareMeters: 150, nowMeters: 30, maxJumpMeters: 150, maxAccuracy: 50 },
    options || {}
  )
  let route, pts, steps, cum, total
  let lastSeg, progress, offCount, status, stepIndex, offDist
  let prepFired, nowFired, arrivedFired

  function reset(r) {
    route = r || {}
    pts = route.points || []
    steps = route.steps || []
    cum = [0]
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + haversine(pts[i - 1], pts[i]))
    total = cum.length ? cum[cum.length - 1] : 0
    lastSeg = -1
    progress = 0
    offCount = 0
    status = 'navigating'
    stepIndex = firstStep()
    offDist = 0
    prepFired = {}
    nowFired = {}
    arrivedFired = false
  }

  // First step to display: skip the leading "depart" when more steps exist.
  function firstStep() {
    return steps.length > 1 && steps[0].i <= 0 ? 1 : 0
  }

  function stepDist(k) {
    const st = steps[k]
    if (!st) return total
    const i = Math.min(Math.max(st.i | 0, 0), cum.length - 1)
    return cum.length ? cum[i] : 0
  }

  // Best segment in [from, to]. Score = distance + penalty * |progress jump|, so near-ties
  // (parallel / returning legs) resolve to the part of the route closest to current progress.
  function search(p, from, to, maxProg, penalty, tol) {
    let best = null
    let bestScore = 0
    for (let s = from; s <= to; s++) {
      if (maxProg !== undefined && cum[s] > maxProg) break
      const r = projectOnSegment(p, pts[s], pts[s + 1])
      const pr = cum[s] + r.t * (cum[s + 1] - cum[s])
      const score = r.distance + (penalty ? penalty * Math.abs(pr - progress) : 0)
      if (best === null || score < bestScore - (tol || 0)) {
        best = r
        best.seg = s
        best.prog = pr
        bestScore = score
      }
    }
    return best
  }

  function update(fix) {
    const p = { lat: fix.lat, lon: fix.lon }
    const acc = fix.accuracy
    const goodFix = !(acc > o.maxAccuracy)
    const nSeg = pts.length - 1
    let dist = 0

    if (nSeg >= 1) {
      let m = null
      if (lastSeg >= 0) {
        m = search(p, Math.max(0, lastSeg - BACK_BEFORE), Math.min(nSeg - 1, lastSeg + FWD_AFTER), progress + o.maxJumpMeters, 0.05)
      }
      let cand = m ? m.prog : 0
      if (!m || m.distance > o.offRouteMeters) {
        const g = search(p, 0, nSeg - 1, undefined, 0, 3) // prefer earliest of near-ties
        if (!m || g.distance < m.distance - 10) {
          m = g
          cand = g.prog
          progress = cand // accept re-localisation (may go backwards)
          lastSeg = g.seg
        }
      }
      if (cand > progress) {
        progress = cand
        lastSeg = m.seg
      } else if (lastSeg < 0) {
        lastSeg = m.seg
      }
      dist = m.distance
    } else if (pts.length === 1) {
      dist = haversine(p, pts[0])
    }
    offDist = dist

    let alert = null

    // Arrival (latched).
    if (status !== 'arrived') {
      const near = nSeg >= 1 ? progress >= total - o.arriveMeters : false
      const destNear = pts.length > 0 && haversine(p, pts[pts.length - 1]) <= o.arriveMeters && progress >= total - 4 * o.arriveMeters
      if (near || destNear || (pts.length === 1 && dist <= o.arriveMeters)) {
        status = 'arrived'
        if (!arrivedFired) { arrivedFired = true; alert = 'arrived' }
      }
    }

    if (status !== 'arrived') {
      // Off-route state machine.
      if (dist > o.offRouteMeters) {
        if (goodFix) {
          offCount++
          if (offCount >= o.offRouteSamples && status !== 'off-route') {
            status = 'off-route'
            alert = 'off-route'
          }
        }
      } else if (goodFix) {
        offCount = 0
        status = 'navigating'
      }

      // Advance step (never past the last one).
      const last = Math.max(steps.length - 1, 0)
      while (stepIndex < last && stepDist(stepIndex) <= progress) stepIndex++

      // Step alerts.
      if (!alert && status === 'navigating' && steps[stepIndex] && steps[stepIndex].type !== 'arrive') {
        const d = stepDist(stepIndex) - progress
        if (d <= o.nowMeters) {
          if (!nowFired[stepIndex]) { nowFired[stepIndex] = true; prepFired[stepIndex] = true; alert = 'now' }
        } else if (d <= o.prepareMeters && !prepFired[stepIndex]) {
          prepFired[stepIndex] = true
          alert = 'prepare'
        }
      }
    }

    const cur = steps[stepIndex]
    const step = cur ? { type: cur.type, name: cur.name || '' } : { type: 'arrive', name: '' }
    if (cur && cur.exit !== undefined) step.exit = cur.exit
    const arrived = status === 'arrived'
    return {
      status: status,
      step: arrived ? { type: 'arrive', name: step.type === 'arrive' ? step.name : '' } : step,
      stepIndex: stepIndex,
      distToStep: arrived ? 0 : Math.max(0, stepDist(stepIndex) - progress),
      distRemaining: arrived ? 0 : Math.max(0, total - progress),
      offRouteDistance: offDist,
      alert: alert,
    }
  }

  reset(initialRoute)
  return { update: update, reset: reset }
}
