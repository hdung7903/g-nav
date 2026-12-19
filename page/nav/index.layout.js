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
