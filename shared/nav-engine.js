import { haversine, projectOnSegment } from './geo.js'

const BACK_BEFORE = 5   // segments searched behind the last match
const FWD_AFTER = 30    // segments searched ahead of the last match
const BACK_GUARD = 30   // metres: smaller backward moves are treated as GPS jitter
const BACK_FIXES = 2    // consecutive backward-matching fixes needed to accept going back

export function createNavigator(initialRoute, options) {
  const o = Object.assign(
    { offRouteMeters: 40, offRouteSamples: 3, arriveMeters: 20, prepareMeters: 150, nowMeters: 30, maxJumpMeters: 150, maxAccuracy: 50, offRouteExitMeters: undefined, approachTimeoutMs: 120000, approachDivergeMeters: 50, approachProgressMeters: 10, nowRearmMeters: 60 },
    options || {}
  )
  if (o.offRouteExitMeters === undefined) o.offRouteExitMeters = o.offRouteMeters * 0.6
  let route, pts, steps, cum, total
  let lastSeg, progress, offCount, status, stepIndex, offDist
  let prepFired, nowFired, arrivedFired, approaching, lastPos, backCount, backMode, approachTimerStart, approachRef, approachMin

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
    approaching = pts.length >= 2
    lastPos = null
    backCount = 0
    backMode = false
    approachTimerStart = null
    approachRef = Infinity
    approachMin = Infinity
    prepFired = {}
    nowFired = {}
    arrivedFired = false
  }

  // First step to display: skip the leading "depart" when more steps exist.
  function firstStep() {
    return steps.length > 1 && steps[0].i <= 0 ? 1 : 0
  }

  // First displayable step whose position is still ahead of `prog` (else the last step).
  function stepFor(prog) {
    const last = Math.max(steps.length - 1, 0)
    let k = firstStep()
    while (k < last && stepDist(k) <= prog) k++
    return k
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
    // Accuracy filter is OPTIONAL: Zepp OS 4.2 Geolocation exposes no accuracy getter, so
    // fix.accuracy is normally undefined. `undefined > maxAccuracy` is false, so a fix with
    // unknown accuracy is treated as good. The filter only applies if a caller supplies accuracy.
    const acc = fix.accuracy
    const goodFix = !(acc > o.maxAccuracy)
    const nSeg = pts.length - 1
    let dist = 0
    let approachDist = 0
    let approachExit = null
    const wasApproaching = approaching
    const now = typeof fix.time === 'number' ? fix.time : Date.now()
    const hasDest = !!route.dest && typeof route.dest.lat === 'number' && typeof route.dest.lon === 'number'
    let alert = null

    const progressBefore = progress
    const gap = lastPos !== null && haversine(p, lastPos) > o.maxJumpMeters
    lastPos = p

    if (nSeg >= 1) {
      if (approaching) {
        // Until the user first reaches the road, do not track progress; but still detect
        // arrival at the destination, and give up (off-route) if the approach diverges / drags on.
        const g = search(p, 0, nSeg - 1, undefined, 0, 3)
        dist = g.distance
        if (approachTimerStart === null) approachTimerStart = now
        // Progress toward the route (>= approachProgressMeters closer than the reference) resets the timer.
        if (dist <= approachRef - o.approachProgressMeters) { approachRef = dist; approachTimerStart = now }
        if (dist < approachMin) approachMin = dist
        if (dist <= o.offRouteMeters) {
          approaching = false
          // Prefer the earliest segment about as close as the nearest one, so loop routes start near the beginning.
          for (let s = 0; s <= nSeg - 1; s++) {
            const r = projectOnSegment(p, pts[s], pts[s + 1])
            if (r.distance <= o.offRouteMeters && r.distance <= g.distance + 15) {
              r.seg = s
              r.prog = cum[s] + r.t * (cum[s + 1] - cum[s])
              approachExit = r
              break
            }
          }
          if (!approachExit) approachExit = g
        } else if (haversine(p, pts[nSeg]) <= o.arriveMeters || (hasDest && haversine(p, route.dest) <= o.arriveMeters)) {
          approaching = false
          status = 'arrived'
          arrivedFired = true
          alert = 'arrived'
          progress = total
          lastSeg = nSeg - 1
        } else if (dist > approachMin + o.approachDivergeMeters || now - approachTimerStart >= o.approachTimeoutMs) {
          // Divergence: user walks away -> 'off-route'. Timeout: not getting closer -> 'approach-timeout' (no vibration).
          const diverged = dist > approachMin + o.approachDivergeMeters
          approaching = false
          status = 'off-route'
          alert = diverged ? 'off-route' : 'approach-timeout'
          offCount = o.offRouteSamples
          progress = g.prog
          lastSeg = g.seg
        } else approachDist = haversine(p, pts[0])
      }
      if (approachExit) {
        progress = approachExit.prog
        lastSeg = approachExit.seg
        dist = approachExit.distance
      } else if (!approaching && !wasApproaching) {
        let m = null
        let relocalised = false
        if (gap && lastSeg >= 0) {
          // GPS gap: the local window may no longer contain the user, so search globally.
          const g = search(p, 0, nSeg - 1, undefined, 0.05)
          if (g.distance <= o.offRouteMeters) { m = g; relocalised = true }
        }
        if (!m && lastSeg >= 0) {
          m = search(p, Math.max(0, lastSeg - BACK_BEFORE), Math.min(nSeg - 1, lastSeg + FWD_AFTER), progress + o.maxJumpMeters, 0.05)
        }
        if (!relocalised && (!m || m.distance > o.offRouteMeters)) {
          const g = search(p, 0, nSeg - 1, undefined, 0, 3) // prefer earliest of near-ties
          if (!m || g.distance < m.distance - 10) {
            m = g
            relocalised = true
          }
        }
        if (relocalised) {
          progress = m.prog // accept re-localisation (may go backwards)
          lastSeg = m.seg
          backCount = 0
          backMode = false
        } else if (m.prog >= progress) {
          progress = m.prog
          lastSeg = m.seg
          backCount = 0
          backMode = false
        } else if (backMode) {
          progress = m.prog // already confirmed walking backwards: follow smoothly
          lastSeg = m.seg
        } else if (progress - m.prog < BACK_GUARD) {
          backCount = 0 // small backward move = GPS jitter, ignore
          if (lastSeg < 0) lastSeg = m.seg
        } else if (++backCount >= BACK_FIXES) {
          progress = m.prog // consistently further back: the user turned around
          lastSeg = m.seg
          backCount = 0
          backMode = true
        }
        dist = m.distance
      }
    } else if (pts.length === 1) {
      dist = haversine(p, pts[0])
    }
    offDist = dist

    // Arrival (latched).
    if (status !== 'arrived' && !approaching) {
      const near = nSeg >= 1 ? progress >= total - o.arriveMeters : false
      const destNear = pts.length > 0 && (haversine(p, pts[pts.length - 1]) <= o.arriveMeters || (hasDest && haversine(p, route.dest) <= o.arriveMeters)) && progress >= total - 4 * o.arriveMeters
      if (near || destNear || (pts.length === 1 && dist <= o.arriveMeters)) {
        status = 'arrived'
        if (!arrivedFired) { arrivedFired = true; alert = 'arrived' }
      }
    }

    if (status !== 'arrived') {
      // Off-route state machine with hysteresis (never during the approach phase).
      if (!approaching && goodFix) {
        if (status === 'off-route') {
          if (dist < o.offRouteExitMeters) { status = 'navigating'; offCount = 0 }
        } else if (dist > o.offRouteMeters) {
          offCount++
          if (offCount >= o.offRouteSamples) {
            status = 'off-route'
            alert = 'off-route'
          }
        } else {
          offCount = 0
        }
      }

      // Step index is always derived from progress (works after backward moves too).
      const prevIdx = stepIndex
      stepIndex = stepFor(progress)
      if (stepIndex < prevIdx) {
        // Went back: re-arm alerts for the new step and all later ones.
        for (let k = stepIndex; k <= prevIdx; k++) { delete prepFired[k]; delete nowFired[k] }
      }

      // Re-arm only when progress has gone back by more than prepareMeters relative to the step
      // (small jitter right after an alert must not re-fire it).
      if (progress < progressBefore - 1e-9 && steps[stepIndex] && stepDist(stepIndex) - progress > o.prepareMeters) {
        delete prepFired[stepIndex]
        delete nowFired[stepIndex]
      }

      // Re-arm after a U-turn: 'now' once clearly away again, 'prepare' once beyond prepareMeters.
      if (!approaching && steps[stepIndex]) {
        const dd = stepDist(stepIndex) - progress
        if (dd > o.nowMeters + o.nowRearmMeters) delete nowFired[stepIndex]
        if (dd > o.prepareMeters) delete prepFired[stepIndex]
      }

      // Step alerts.
      if (!alert && !approaching && status === 'navigating' && steps[stepIndex] && steps[stepIndex].type !== 'arrive') {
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
      segIndex: Math.max(0, lastSeg), // read-only: route segment the user is currently on (for map prefetch)
      distToStep: arrived ? 0 : Math.max(0, stepDist(stepIndex) - progress) + approachDist,
      distRemaining: arrived ? 0 : Math.max(0, total - progress) + approachDist,
      offRouteDistance: offDist,
      approaching: approaching,
      alert: alert,
    }
  }

  reset(initialRoute)
  return { update: update, reset: reset }
}
