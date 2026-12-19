import * as hmUI from '@zos/ui'
import { Geolocation, Vibrator, VIBRATOR_SCENE_SHORT_STRONG, VIBRATOR_SCENE_NOTIFICATION,
  VIBRATOR_SCENE_DURATION, VIBRATOR_SCENE_STRONG_REMINDER } from '@zos/sensor'
import { setPageBrightTime, setWakeUpRelaunch, pauseDropWristScreenOff, resetDropWristScreenOff,
  resetPageBrightTime } from '@zos/display'
import { rmSync, readdirSync } from '@zos/fs'
import { BasePage } from '@zeppos/zml/base-page'
import { pagePlugin } from '@zeppos/zml/file-pipeline/page'
import { createNavigator } from '../../shared/nav-engine.js'
import { formatDistance, formatDuration } from '../../shared/geo.js'
import { METHOD } from '../../shared/protocol.js'
import { project, tileUrl } from '../../shared/mercator.js'
import { visibleTiles, corridorTiles, createTileCache, planWant } from '../../shared/tile-plan.js'
import { routeOverlay, toScreen, inRect, assignTiles, diffSlots, slotsFromAssigned, configRetryDelay,
  mapConfigChanged, isStaleTileFile, warningText, overlaySignature } from './map-overlay.js'
import * as L from './index.layout.js'
import { interpretRouteResponse, ERROR_TEXT } from './route-result.js'

const MAP_CONFIG_TIMEOUT_MS = 20000
const MAP_REDRAW_MS = 150
const DEFAULT_ZOOM = 16
const VIEW = { w: L.W, h: L.H, cx: L.MAP_CX, cy: L.MAP_CY }
const CLIP = { x0: 0, y0: L.TOP_H, x1: L.W, y1: L.BOT_Y } // route/markers are kept between the bands
const CORRIDOR_MAX = 40
const CAPACITY = 48
const WARNING_MS = 10000
// Covers phone download + image conversion + BLE transfer of one tile; 20 s was too tight for
// slow links (TODO: measure on device and make adaptive).
const TILE_TIMEOUT_MS = 45000
const DOWNLOAD_DIRS = ['download', 'data://download'] // readdirSync is relative to /data; fall back to the URI form

BasePage.use(pagePlugin)

const REROUTE_MIN_MS = 20000
const REROUTE_MAX_MS = 120000 // exponential backoff cap for consecutive failed/repeated reroutes
// Longer than TILE_TIMEOUT_MS: an in-flight tile (cache is paused, but the current transfer
// finishes) may share BLE with the route request.
const ROUTE_TIMEOUT_MS = 60000
const KEEP_AWAKE_MS = 600000 // re-armed every 5 min while page is alive
const ARROWS = ['depart', 'straight', 'slight-left', 'left', 'sharp-left', 'slight-right',
  'right', 'sharp-right', 'uturn', 'roundabout', 'arrive']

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
      rerouteDelay: REROUTE_MIN_MS,
      awakeTimer: null,
      view: 'map', // map | arrow
      map: null, // { urlTemplate, subdomains, zoom, attribution } once GET_MAP_CONFIG succeeded
      lastS: null, // latest nav state
    },
    cache: null,
    renderTimer: null,
    cfgTimer: null,
    warnTimer: null,
    cfgAttempt: 0,
    cfgPending: false,
    cacheGen: 0,
    cacheHold: false,
    overlaySig: null,
    routeGen: 0,
    slots: [],
    gps: null,
    gpsCb: null,
    vibrator: null,
    w: {},
    destroyed: false,

    onInit() {
      this.cleanupStaleTiles()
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
      this.buildMap()
      w.retry = hmUI.createWidget(hmUI.widget.BUTTON, {
        ...L.RETRY,
        click_func: () => this.retry(),
      })
      this.vibrator = new Vibrator()
      this.setPhase('gps')
      this.startGps()
      this.fetchMapConfig()
    },

    // Remove tile files left behind by a crashed session.
    cleanupStaleTiles() {
      let names
      for (const dir of DOWNLOAD_DIRS) {
        try { names = readdirSync({ path: dir }) } catch (e) { names = undefined }
        if (Array.isArray(names)) break
      }
      if (!Array.isArray(names)) return
      for (const n of names) {
        if (!isStaleTileFile(n)) continue
        try { rmSync({ path: 'data://download/' + n }) } catch (e) { /* ignore */ }
      }
    },

    // ---- map view ----
    buildMap() {
      const w = this.w
      w.tiles = []
      this.slots = []
      this.overlaySig = null
      for (let i = 0; i < L.TILE_POOL; i++) {
        const t = hmUI.createWidget(hmUI.widget.IMG, { ...L.TILE })
        t.setProperty(hmUI.prop.VISIBLE, false)
        w.tiles.push(t)
      }
      w.topBg = hmUI.createWidget(hmUI.widget.FILL_RECT, L.TOP_BG)
      w.botBg = hmUI.createWidget(hmUI.widget.FILL_RECT, L.BOT_BG)
      w.arrowS = hmUI.createWidget(hmUI.widget.IMG, L.ARROW_S)
      w.distS = hmUI.createWidget(hmUI.widget.TEXT, L.DIST_S)
      w.roadS = hmUI.createWidget(hmUI.widget.TEXT, L.ROAD_S)
      w.remainS = hmUI.createWidget(hmUI.widget.TEXT, L.REMAIN_S)
      w.attrS = hmUI.createWidget(hmUI.widget.TEXT, L.ATTR_S)
      // Overlay canvas is top-most (below retry): it also acts as the tap target for the view toggle.
      w.canvas = hmUI.createWidget(hmUI.widget.CANVAS, {
        ...L.MAP_CANVAS,
        click_up: () => this.toggleView(),
      })
      w.mapGroup = [...w.tiles, w.topBg, w.botBg, w.arrowS, w.distS, w.roadS, w.remainS, w.attrS]
      w.arrowGroup = [w.arrow, w.dist, w.road, w.line, w.remain, w.eta]
    },

    // Requests the map config; on failure retries with backoff (10 s, 30 s, then every 60 s).
    fetchMapConfig() {
      if (this.destroyed || this.cfgPending) return
      if (this.cfgTimer) { clearTimeout(this.cfgTimer); this.cfgTimer = null }
      this.cfgPending = true
      const retry = () => {
        this.cfgPending = false
        if (this.destroyed) return
        const d = configRetryDelay(this.cfgAttempt++)
        this.cfgTimer = setTimeout(() => { this.cfgTimer = null; this.fetchMapConfig() }, d)
      }
      this.request({ method: METHOD.GET_MAP_CONFIG }, { timeout: MAP_CONFIG_TIMEOUT_MS }).then(
        (res) => {
          if (this.destroyed) return
          this.cfgPending = false
          let ok = false
          try {
            const m = res && res.ok && res.map
            if (m && typeof m.urlTemplate === 'string') {
              ok = true
              this.applyMapConfig(m, res.warning)
            }
          } catch (e) {
            console.log('ZNav map config error: ' + (e && e.message))
          }
          if (ok) this.cfgAttempt = 0
          else retry()
        },
        retry
      )
    },

    applyMapConfig(m, topWarning) {
      const zoom = Math.max(1, Math.min(19, parseInt(m.zoom, 10) || DEFAULT_ZOOM))
      const next = {
        urlTemplate: m.urlTemplate,
        subdomains: Array.isArray(m.subdomains) ? m.subdomains : [],
        zoom,
        attribution: typeof m.attribution === 'string' ? m.attribution : '',
        rev: typeof m.rev === 'string' ? m.rev : '', // provider change with identical opaque template
      }
      const changed = !this.cache || mapConfigChanged(this.state.map, next)
      this.state.map = next
      this.showAttribution(m.warning || topWarning)
      if (!changed) return
      const old = this.cache
      if (old) {
        try { old.clear() } catch (e) { /* ignore */ }
        // Keep every retired cache until its in-flight transfer settled, so rapid config changes
        // never overlap transfers (not just the immediately previous cache).
        this.retiredCaches = (this.retiredCaches || []).concat([old])
      }
      const myCfg = ++this.cacheGen
      const cache = createTileCache({
        capacity: CAPACITY,
        download: (t) => {
          const mp = this.state.map
          return this.downloadFile(tileUrl(mp.urlTemplate, t.z, t.x, t.y, mp.subdomains),
            { convertImage: true, timeout: TILE_TIMEOUT_MS })
        },
        remove: (path) => { try { rmSync({ path }) } catch (e) { /* ignore */ } },
        onReady: () => this.scheduleRender(),
      })
      this.cache = cache
      // Start paused until the old cache's in-flight transfer finished (no overlapping BLE transfers).
      cache.pause()
      const retired = this.retiredCaches || []
      this.cacheHold = retired.length > 0
      const go = () => {
        this.retiredCaches = (this.retiredCaches || []).filter((c) => retired.indexOf(c) < 0)
        if (this.destroyed || myCfg !== this.cacheGen || this.cache !== cache) return
        this.cacheHold = false
        if (!this.state.requesting) cache.resume()
        this.requestTiles()
        this.scheduleRender()
      }
      if (retired.length) Promise.all(retired.map((c) => c.whenIdle())).then(go, go)
      else go()
      this.scheduleRender()
    },

    // Warning (if any) replaces the attribution for WARNING_MS, then attribution returns.
    showAttribution(warning) {
      const w = this.w
      if (this.warnTimer) { clearTimeout(this.warnTimer); this.warnTimer = null }
      const text = warningText(warning)
      if (!text) {
        w.attrS.setProperty(hmUI.prop.COLOR, L.ATTR_S.color)
        w.attrS.setProperty(hmUI.prop.TEXT, this.state.map.attribution)
        return
      }
      w.attrS.setProperty(hmUI.prop.COLOR, 0xff9800)
      w.attrS.setProperty(hmUI.prop.TEXT, text)
      this.warnTimer = setTimeout(() => {
        this.warnTimer = null
        if (this.destroyed) return
        w.attrS.setProperty(hmUI.prop.COLOR, L.ATTR_S.color)
        w.attrS.setProperty(hmUI.prop.TEXT, this.state.map ? this.state.map.attribution : '')
      }, WARNING_MS)
    },

    resumeCache() {
      if (this.cache && !this.cacheHold) this.cache.resume()
    },

    toggleView() {
      const st = this.state
      if (this.destroyed || st.phase !== 'navigating') return
      st.view = st.view === 'map' ? 'arrow' : 'map'
      this.applyView()
      if (st.view === 'map') {
        this.requestTiles()
        this.scheduleRender()
      }
    },

    applyView() {
      const w = this.w
      const st = this.state
      const nav = st.phase === 'navigating'
      const map = nav && st.view === 'map'
      const vis = (widget, v) => widget.setProperty(hmUI.prop.VISIBLE, v)
      w.mapGroup.forEach((x) => vis(x, map))
      if (map) {
        w.tiles.forEach((t) => vis(t, false)) // re-shown by renderMap as needed
        this.slots = [] // all hidden now: forget cached slot state
        this.overlaySig = null
      }
      w.arrowGroup.forEach((x) => vis(x, nav && !map))
      vis(w.canvas, nav)
      if (!map) {
        try { w.canvas.clear() } catch (e) { /* ignore */ }
        this.overlaySig = null
      }
      if (nav && st.lastS) this.renderNav(st.lastS)
    },

    currentZoom() {
      return this.state.map ? this.state.map.zoom : DEFAULT_ZOOM
    },

    requestTiles() {
      const st = this.state
      if (!this.cache || !st.map || !st.fix || !st.route || st.view !== 'map' || st.phase !== 'navigating') return
      try {
        const z = st.map.zoom
        const c = project(st.fix.lat, st.fix.lon, z)
        const from = st.lastS && typeof st.lastS.segIndex === 'number' ? st.lastS.segIndex : 0
        this.cache.want(planWant(
          visibleTiles(c, VIEW, z, 1),
          corridorTiles(st.route.points, z, from, 1, CORRIDOR_MAX),
          CAPACITY
        ))
      } catch (e) {
        console.log('ZNav tile request error: ' + (e && e.message))
      }
    },

    scheduleRender() {
      if (this.destroyed || this.renderTimer) return
      this.renderTimer = setTimeout(() => {
        this.renderTimer = null
        if (this.destroyed) return
        try { this.renderMap() } catch (e) { console.log('ZNav map render error: ' + (e && e.message)) }
      }, MAP_REDRAW_MS)
    },

    renderMap() {
      const st = this.state
      const w = this.w
      if (this.destroyed || st.phase !== 'navigating' || st.view !== 'map' || !st.fix || !st.route) return
      const z = this.currentZoom()
      const center = project(st.fix.lat, st.fix.lon, z)
      // tiles
      const used = st.map && this.cache
        ? assignTiles(visibleTiles(center, VIEW, z, 0), (k) => this.cache.get(k), L.TILE_POOL)
        : []
      const nextSlots = slotsFromAssigned(used, w.tiles.length)
      for (const u of diffSlots(this.slots, nextSlots)) {
        const t = w.tiles[u.slot]
        if (u.visible) {
          t.setProperty(hmUI.prop.MORE, { x: u.x, y: u.y, w: L.TILE_SIZE, h: L.TILE_SIZE, src: u.src })
          if (!u.wasVisible) t.setProperty(hmUI.prop.VISIBLE, true)
        } else t.setProperty(hmUI.prop.VISIBLE, false)
      }
      this.slots = nextSlots
      // overlay
      const proj = (lat, lon) => project(lat, lon, z)
      const s = st.lastS
      const pts = st.route.points
      const ov = routeOverlay(pts, proj, center, VIEW, CLIP, { fromIndex: s ? s.segIndex : 0 })
      const sig = overlaySignature(center, {
        gen: this.routeGen, segIndex: s ? s.segIndex : 0, stepIndex: s ? s.stepIndex : 0, zoom: z, view: st.view,
      })
      if (sig === this.overlaySig) return
      this.overlaySig = sig
      const cv = w.canvas
      cv.clear()
      cv.setPaint({ color: L.ROUTE, line_width: 8 })
      for (const l of ov.lines) cv.drawLine({ x1: l[0], y1: l[1], x2: l[2], y2: l[3], color: L.ROUTE, line_width: 8 })
      for (const j of ov.joints) cv.drawCircle({ center_x: j[0], center_y: j[1], radius: 4, color: L.ROUTE })
      const dot = (p, r, color) => {
        if (inRect(p, CLIP)) cv.drawCircle({ center_x: p.x, center_y: p.y, radius: r, color })
      }
      const dest = st.route.dest
      if (dest && typeof dest.lat === 'number') dot(toScreen(dest.lat, dest.lon, proj, center, VIEW), 11, L.DEST)
      const step = s && st.route.steps && st.route.steps[s.stepIndex]
      if (step && pts[step.i] && step.type !== 'arrive') {
        const p = toScreen(pts[step.i][0], pts[step.i][1], proj, center, VIEW)
        dot(p, 12, 0xffffff)
        dot(p, 6, 0x000000)
      }
      cv.drawCircle({ center_x: L.MAP_CX, center_y: L.MAP_CY, radius: 14, color: 0xffffff })
      cv.drawCircle({ center_x: L.MAP_CX, center_y: L.MAP_CY, radius: 10, color: L.BLUE })
    },

    onDestroy() {
      this.destroyed = true
      this.stopGps()
      if (this.renderTimer) clearTimeout(this.renderTimer)
      this.renderTimer = null
      if (this.cfgTimer) clearTimeout(this.cfgTimer)
      this.cfgTimer = null
      if (this.warnTimer) clearTimeout(this.warnTimer)
      this.warnTimer = null
      try { this.cache && this.cache.clear() } catch (e) { /* ignore */ }
      this.cache = null
      if (this.state.awakeTimer) clearInterval(this.state.awakeTimer)
      this.state.awakeTimer = null
      try { resetPageBrightTime() } catch (e) { /* ignore */ }
      try { resetDropWristScreenOff() } catch (e) { /* ignore */ }
      try { setWakeUpRelaunch({ relaunch: false }) } catch (e) { /* ignore */ }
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
      if (this.destroyed || !g || g.getStatus() !== 'A') return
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
      if (this.cache) this.cache.pause()
      st.lastRouteAt = Date.now()
      if (!reroute) this.setPhase('loading')
      // Two separate failure paths: the request promise rejecting means a transport problem
      // (BLE down, ZML timeout) -> NETWORK; an exception in our own handling is a local bug
      // and must not be disguised as "No connection".
      const fail = (text) => {
        st.requesting = false
        st.rerouting = false
        this.resumeCache()
        if (reroute && st.nav) return // keep navigating on old route; retry after backoff
        try { this.setPhase('error', text) } catch (e) { console.log('ZNav setPhase error: ' + (e && e.message)) }
      }
      this.request(
        { method: METHOD.GET_ROUTE, params: { from: { lat: st.fix.lat, lon: st.fix.lon } } },
        { timeout: ROUTE_TIMEOUT_MS }
      ).then(
        (res) => {
          if (this.destroyed) return
          const r = interpretRouteResponse(res)
          if (r.error) {
            fail(r.error)
            return
          }
          try {
            st.requesting = false
            this.resumeCache()
            st.route = r.route
            this.routeGen++
            st.lastS = null
            if (st.nav) st.nav.reset(r.route)
            else st.nav = createNavigator(r.route, {
              offRouteMeters: 40, offRouteSamples: 3, arriveMeters: 20,
              prepareMeters: 150, nowMeters: 30,
            })
            st.rerouting = false
            this.setPhase('navigating')
            this.handleState(st.nav.update(st.fix))
            this.fetchMapConfig() // pick up provider/zoom changes for the new route
          } catch (e) {
            console.log('ZNav route handling error: ' + (e && e.message))
            fail(ERROR_TEXT.APP)
          }
        },
        () => {
          if (this.destroyed) return
          fail(ERROR_TEXT.NETWORK)
        }
      )
    },

    // ---- nav state ----
    handleState(s) {
      if (!s) return
      const st = this.state
      st.lastS = s
      if (s.alert) this.vibrate(s.alert)
      if (s.status === 'arrived') {
        this.stopGps()
        this.setPhase('arrived')
        return
      }
      if (s.status === 'off-route') {
        // Exponential backoff so a persistent off-route (e.g. bad GPS, unreachable road)
        // doesn't reroute + vibrate every 20 s forever.
        if (!st.requesting && Date.now() - st.lastRouteAt >= st.rerouteDelay) {
          st.rerouting = true
          st.rerouteDelay = Math.min(st.rerouteDelay * 2, REROUTE_MAX_MS)
          this.fetchRoute(true)
        }
      } else if (s.status === 'navigating' && !s.approaching) {
        // Reset backoff only once actually on the route; a reroute puts the engine back into
        // the approach phase, and resetting there would recreate the reroute loop.
        st.rerouteDelay = REROUTE_MIN_MS
      }
      this.renderNav(s)
      this.requestTiles()
      this.scheduleRender()
    },

    vibrate(alert) {
      const modes = {
        prepare: VIBRATOR_SCENE_SHORT_STRONG,
        now: VIBRATOR_SCENE_NOTIFICATION,
        'off-route': VIBRATOR_SCENE_DURATION,
        arrived: VIBRATOR_SCENE_STRONG_REMINDER,
        // 'approach-timeout' intentionally silent: reroute without buzzing the user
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
      w.arrowS.setProperty(hmUI.prop.SRC, 'arrows_small/' + type + '.png')
      w.dist.setProperty(hmUI.prop.TEXT, formatDistance(s.distToStep))
      w.distS.setProperty(hmUI.prop.TEXT, formatDistance(s.distToStep))
      const off = s.status === 'off-route'
      let road = (s.step && s.step.name) || ''
      if (type === 'roundabout' && s.step && s.step.exit) road = 'Exit ' + s.step.exit + (road ? ' - ' + road : '')
      if (off) road = this.state.rerouting ? 'Off route - recalculating...' : 'Off route'
      else if (s.approaching) road = 'Head to the route'
      w.road.setProperty(hmUI.prop.TEXT, road)
      w.road.setProperty(hmUI.prop.COLOR, off ? L.RED : L.GREY)
      w.roadS.setProperty(hmUI.prop.TEXT, road)
      w.roadS.setProperty(hmUI.prop.COLOR, off ? L.RED : L.GREY)
      const route = this.state.route
      const total = route && route.distance > 0 ? route.distance : 0
      const eta = total ? route.duration * Math.min(1, s.distRemaining / total) : 0
      w.remain.setProperty(hmUI.prop.TEXT, formatDistance(s.distRemaining))
      w.eta.setProperty(hmUI.prop.TEXT, formatDuration(eta))
      w.remainS.setProperty(hmUI.prop.TEXT, formatDistance(s.distRemaining) + ' \u00b7 ' + formatDuration(eta))
    },

    setPhase(phase, message) {
      const w = this.w
      this.state.phase = phase
      const nav = phase === 'navigating'
      const vis = (widget, v) => widget.setProperty(hmUI.prop.VISIBLE, v)
      this.applyView()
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
