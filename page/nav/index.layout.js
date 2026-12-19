// Layout for 390x450 square screen (design width 390). Pure data, black AMOLED background.
import * as hmUI from '@zos/ui'

export const W = 390
export const H = 450
export const WHITE = 0xffffff
export const GREEN = 0x3ddc84
export const GREY = 0xb0b0b0
export const RED = 0xff5252

export const BG = { x: 0, y: 0, w: W, h: H, color: 0x000000 }
export const ARROW = { x: 95, y: 6, w: 200, h: 200, src: 'arrows/depart.png', auto_scale: false }
export const DIST = {
  x: 10, y: 208, w: 370, h: 76, color: WHITE, text_size: 64,
  align_h: hmUI.align.CENTER_H, align_v: hmUI.align.CENTER_V, text: '',
}
export const ROAD = {
  x: 15, y: 286, w: 360, h: 76, color: GREY, text_size: 30,
  align_h: hmUI.align.CENTER_H, align_v: hmUI.align.TOP,
  text_style: hmUI.text_style.WRAP, text: '',
}
export const BAR_LINE = { x: 20, y: 372, w: 350, h: 2, color: 0x444444 }
export const REMAIN = {
  x: 15, y: 380, w: 175, h: 56, color: GREEN, text_size: 34,
  align_h: hmUI.align.CENTER_H, align_v: hmUI.align.CENTER_V, text: '',
}
export const ETA = {
  x: 200, y: 380, w: 175, h: 56, color: WHITE, text_size: 34,
  align_h: hmUI.align.CENTER_H, align_v: hmUI.align.CENTER_V, text: '',
}
export const STATUS = {
  x: 20, y: 120, w: 350, h: 160, color: WHITE, text_size: 36,
  align_h: hmUI.align.CENTER_H, align_v: hmUI.align.CENTER_V,
  text_style: hmUI.text_style.WRAP, text: '',
}
export const RETRY = {
  x: 95, y: 310, w: 200, h: 72, radius: 36, text_size: 34, text: 'Retry',
  normal_color: 0x1b5e20, press_color: 0x0b3d12, color: WHITE,
}

// ---- map view ----
export const MAP_CX = 195
export const MAP_CY = 260
export const TOP_H = 110
export const BOT_Y = 400
export const BAND = 0x101418
export const ROUTE = 0x00c853
export const BLUE = 0x2979ff
export const DEST = 0xff1744
export const TILE_SIZE = 256
export const TILE_POOL = 12
export const TILE = { x: -300, y: -300, w: TILE_SIZE, h: TILE_SIZE, auto_scale: false }
export const MAP_CANVAS = { x: 0, y: 0, w: W, h: H }
export const TOP_BG = { x: 0, y: 0, w: W, h: TOP_H, color: BAND }
export const BOT_BG = { x: 0, y: BOT_Y, w: W, h: H - BOT_Y, color: BAND }
export const ARROW_S = { x: 8, y: 7, w: 96, h: 96, src: 'arrows_small/depart.png', auto_scale: false }
export const DIST_S = {
  x: 112, y: 6, w: 270, h: 54, color: WHITE, text_size: 44,
  align_h: hmUI.align.LEFT, align_v: hmUI.align.CENTER_V, text: '',
}
export const ROAD_S = {
  x: 112, y: 60, w: 270, h: 46, color: GREY, text_size: 26,
  align_h: hmUI.align.LEFT, align_v: hmUI.align.CENTER_V, text: '',
}
export const REMAIN_S = {
  x: 10, y: BOT_Y, w: 370, h: 32, color: WHITE, text_size: 28,
  align_h: hmUI.align.CENTER_H, align_v: hmUI.align.CENTER_V, text: '',
}
export const ATTR_S = {
  x: 10, y: BOT_Y + 32, w: 370, h: 18, color: 0x808080, text_size: 14,
  align_h: hmUI.align.CENTER_H, align_v: hmUI.align.CENTER_V, text: '',
}
