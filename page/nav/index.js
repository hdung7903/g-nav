import * as hmUI from '@zos/ui'
import { Geolocation, Vibrator, VIBRATOR_SCENE_SHORT_STRONG, VIBRATOR_SCENE_NOTIFICATION,
  VIBRATOR_SCENE_DURATION, VIBRATOR_SCENE_STRONG_REMINDER } from '@zos/sensor'
import { setPageBrightTime, setWakeUpRelaunch, pauseDropWristScreenOff, resetPageBrightTime } from '@zos/display'
import { BasePage } from '@zeppos/zml/base-page'
import { createNavigator } from '../../shared/nav-engine.js'
import { formatDistance, formatDuration } from '../../shared/geo.js'
import { METHOD } from '../../shared/protocol.js'
import * as L from './index.layout.js'

const REROUTE_MIN_MS = 20000
const ROUTE_TIMEOUT_MS = 30000
const KEEP_AWAKE_MS = 600000 // re-armed every 5 min while page is alive
const ARROWS = ['depart', 'straight', 'slight-left', 'left', 'sharp-left', 'slight-right',
  'right', 'sharp-right', 'uturn', 'roundabout', 'arrive']

const ERROR_TEXT = {
  NO_DESTINATION: 'Set a destination in the Zepp app',
  NO_ROUTE: 'No route found',
  NETWORK: 'No connection (phone)',
}

Page(
  BasePage({
    state: {
      phase: 'gps', // gps | loading | navigating | arrived | error
      nav: null,
      route: null,
      fix: null,
      lastRouteAt: 0,
      requesting: false,
      rerouting: false,
      awakeTimer: null,
    },
    gps: null,
    gpsCb: null,
    vibrator: null,
    w: {},

    onInit() {
      this.keepAwake()
      this.state.awakeTimer = setInterval(() => this.keepAwake(), 300000)
    },

    build() {
      const w = this.w
      hmUI.createWidget(hmUI.widget.FILL_RECT, L.BG)
      w.arrow = hmUI.createWidget(hmUI.widget.IMG, L.ARROW)
      w.dist = hmUI.createWidget(hmUI.widget.TEXT, L.DIST)
      w.road = hmUI.createWidget(hmUI.widget.TEXT, L.ROAD)
      w.line = hmUI.createWidget(hmUI.widget.FILL_RECT, L.BAR_LINE)
      w.remain = hmUI.createWidget(hmUI.widget.TEXT, L.REMAIN)
      w.eta = hmUI.createWidget(hmUI.widget.TEXT, L.ETA)
      w.status = hmUI.createWidget(hmUI.widget.TEXT, L.STATUS)
      w.retry = hmUI.createWidget(hmUI.widget.BUTTON, {
        ...L.RETRY,
        click_func: () => this.retry(),
      })
      this.vibrator = new Vibrator()
      this.setPhase('gps')
      this.startGps()
    },

    onDestroy() {
      this.stopGps()
      if (this.state.awakeTimer) clearInterval(this.state.awakeTimer)
      this.state.awakeTimer = null
      try { resetPageBrightTime() } catch (e) { /* ignore */ }
      try { this.vibrator && this.vibrator.stop() } catch (e) { /* ignore */ }
    },

    // ---- screen ----
    keepAwake() {
      try { setPageBrightTime({ brightTime: KEEP_AWAKE_MS }) } catch (e) { /* ignore */ }
      try { pauseDropWristScreenOff({ duration: 0 }) } catch (e) { /* ignore */ }
      try { setWakeUpRelaunch({ relaunch: true }) } catch (e) { /* ignore */ }
    },

    // ---- GPS ----
    startGps() {
      if (this.gps) return
      this.gps = new Geolocation()
      this.gpsCb = () => this.onGps()
      this.gps.onChange(this.gpsCb)
      this.gps.start()
      this.onGps() // in case a fix already exists
    },

    stopGps() {
      if (!this.gps) return
      try { this.gps.offChange(this.gpsCb) } catch (e) { /* ignore */ }
      try { this.gps.stop() } catch (e) { /* ignore */ }
      this.gps = null
      this.gpsCb = null
    },

    onGps() {
      const g = this.gps
      if (!g || g.getStatus() !== 'A') return
      const lat = g.getLatitude()
      const lon = g.getLongitude()
      if (typeof lat !== 'number' || typeof lon !== 'number' || (lat === 0 && lon === 0)) return
      const st = this.state
      st.fix = { lat, lon }
      if (st.phase === 'gps') {
        this.fetchRoute()
      } else if (st.phase === 'navigating' && st.nav) {
        this.handleState(st.nav.update(st.fix))
      }
    },

    // ---- route ----
    retry() {
      const st = this.state
      if (st.fix) this.fetchRoute()
      else this.setPhase('gps')
    },

    fetchRoute(reroute) {
      const st = this.state
      if (st.requesting || !st.fix) return
      st.requesting = true
      st.lastRouteAt = Date.now()
      if (!reroute) this.setPhase('loading')
      this.request(
        { method: METHOD.GET_ROUTE, params: { from: { lat: st.fix.lat, lon: st.fix.lon } } },
        { timeout: ROUTE_TIMEOUT_MS }
      )
        .then((res) => {
          st.requesting = false
          if (!res || !res.ok || !res.route) {
            throw new Error((res && res.error) || 'UNKNOWN')
          }
          st.route = res.route
          if (st.nav) st.nav.reset(res.route)
          else st.nav = createNavigator(res.route, {
            offRouteMeters: 40, offRouteSamples: 3, arriveMeters: 20,
            prepareMeters: 150, nowMeters: 30,
          })
          st.rerouting = false
          this.setPhase('navigating')
          this.handleState(st.nav.update(st.fix))
        })
        .catch((err) => {
          st.requesting = false
          st.rerouting = false
          if (reroute && st.nav) {
            // keep navigating on old route; will retry after debounce
            return
          }
          const msg = String((err && err.message) || err || 'UNKNOWN')
          this.setPhase('error', ERROR_TEXT[msg] || 'Error: ' + msg)
        })
    },

    // ---- nav state ----
    handleState(s) {
      if (!s) return
      const st = this.state
      if (s.alert) this.vibrate(s.alert)
      if (s.status === 'arrived') {
        this.stopGps()
        this.setPhase('arrived')
        return
      }
      if (s.status === 'off-route' && !st.requesting && Date.now() - st.lastRouteAt >= REROUTE_MIN_MS) {
        st.rerouting = true
        this.fetchRoute(true)
      }
      this.renderNav(s)
    },

    vibrate(alert) {
      const modes = {
        prepare: VIBRATOR_SCENE_SHORT_STRONG,
        now: VIBRATOR_SCENE_NOTIFICATION,
        'off-route': VIBRATOR_SCENE_DURATION,
        arrived: VIBRATOR_SCENE_STRONG_REMINDER,
      }
      const mode = modes[alert]
      if (mode === undefined || !this.vibrator) return
      try {
        this.vibrator.stop()
        this.vibrator.setMode(mode)
        this.vibrator.start()
      } catch (e) { /* ignore */ }
    },

    renderNav(s) {
      const w = this.w
      const type = ARROWS.indexOf(s.step && s.step.type) >= 0 ? s.step.type : 'straight'
      w.arrow.setProperty(hmUI.prop.SRC, 'arrows/' + type + '.png')
      w.dist.setProperty(hmUI.prop.TEXT, formatDistance(s.distToStep))
      const off = s.status === 'off-route'
      let road = (s.step && s.step.name) || ''
      if (type === 'roundabout' && s.step && s.step.exit) road = 'Exit ' + s.step.exit + (road ? ' - ' + road : '')
      if (off) road = this.state.rerouting ? 'Off route - recalculating...' : 'Off route'
      w.road.setProperty(hmUI.prop.TEXT, road)
      w.road.setProperty(hmUI.prop.COLOR, off ? L.RED : L.GREY)
      const route = this.state.route
      const total = route && route.distance > 0 ? route.distance : 0
      const eta = total ? route.duration * Math.min(1, s.distRemaining / total) : 0
      w.remain.setProperty(hmUI.prop.TEXT, formatDistance(s.distRemaining))
      w.eta.setProperty(hmUI.prop.TEXT, formatDuration(eta))
    },

    setPhase(phase, message) {
      const w = this.w
      this.state.phase = phase
      const nav = phase === 'navigating'
      const vis = (widget, v) => widget.setProperty(hmUI.prop.VISIBLE, v)
      ;[w.arrow, w.dist, w.road, w.line, w.remain, w.eta].forEach((x) => vis(x, nav))
      vis(w.status, !nav)
      vis(w.retry, phase === 'error')
      if (phase === 'gps') w.status.setProperty(hmUI.prop.TEXT, 'Waiting for GPS...')
      else if (phase === 'loading') w.status.setProperty(hmUI.prop.TEXT, 'Loading route...')
      else if (phase === 'arrived') {
        w.status.setProperty(hmUI.prop.TEXT, 'You have arrived')
        w.status.setProperty(hmUI.prop.COLOR, L.GREEN)
      } else if (phase === 'error') {
        w.status.setProperty(hmUI.prop.TEXT, message || 'Error')
        w.status.setProperty(hmUI.prop.COLOR, L.RED)
      }
      if (phase === 'gps' || phase === 'loading') w.status.setProperty(hmUI.prop.COLOR, L.WHITE)
    },
  })
)
