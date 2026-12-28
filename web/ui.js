// Small pieces the page is built from: elements made with createElement and textContent only (the
// page's CSP refuses HTML from strings), line icons, the app's colour icons, rings and the toast.

import { FLUENT } from './lib/fluent.js'

const SVG = 'http://www.w3.org/2000/svg'

/** An element: h('div', {class, text, on: {click}, ...attributes}, ...children). */
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag)
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null || v === false) continue
    if (k === 'class') el.className = v
    else if (k === 'text') el.textContent = v
    else if (k === 'on') for (const [ev, fn] of Object.entries(v)) el.addEventListener(ev, fn)
    else if (k === 'style') for (const [sk, sv] of Object.entries(v)) el.style.setProperty(sk, sv)
    else if (k in el && typeof v !== 'string') el[k] = v
    else el.setAttribute(k, v === true ? '' : v)
  }
  for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) el.append(c)
  return el
}

function svg(tag, attrs = {}, ...children) {
  const el = document.createElementNS(SVG, tag)
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v))
  for (const c of children) el.append(c)
  return el
}

// 24 × 24, drawn with the text colour. A string is a stroked path; {fill} is filled.
const ICONS = {
  home: ['M4 10.5L12 4l8 6.5V20h-5.5v-5.5h-5V20H4z'],
  accounts: ['M3.5 7h17v12h-17z', 'M3.5 10.5h17', 'M15 15h2.5'],
  reports: ['M5 20V11', 'M10 20V5', 'M15 20v-7', 'M20 20V8'],
  analysis: ['M4 4.5h16v15H4z', 'M4 9.5h16', 'M4 14.5h16', 'M9.5 4.5v15'],
  category: ['M4.5 4.5h6v6h-6z', 'M13.5 4.5h6v6h-6z', 'M4.5 13.5h6v6h-6z', 'M13.5 13.5h6v6h-6z'],
  budget: ['M12 4a8 8 0 1 0 8 8', 'M12 4v8h8a8 8 0 0 0-8-8z'],
  plus: ['M12 5v14', 'M5 12h14'],
  search: ['M10.5 4a6.5 6.5 0 1 1 0 13a6.5 6.5 0 1 1 0-13z', 'M20 20l-4.8-4.8'],
  prev: ['M14.5 6l-6 6 6 6'],
  next: ['M9.5 6l6 6-6 6'],
  close: ['M6 6l12 12', 'M18 6L6 18'],
  trash: ['M4 7h16', 'M10 11v6', 'M14 11v6', 'M6 7l1 13h10l1-13', 'M9 7V4h6v3'],
  eye: ['M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z', 'M12 9a3 3 0 1 1 0 6a3 3 0 1 1 0-6z'],
  eyeoff: ['M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z', 'M4 4l16 16'],
  cloudoff: ['M8.6 6.4A6.5 6.5 0 0 1 18.2 10.6 4.3 4.3 0 0 1 20.3 17.6', 'M17 19H7.5A4.6 4.6 0 0 1 6.3 9.9', 'M4.5 4.5l15 15'],
  signout: ['M9.5 20H5.5a1.5 1.5 0 0 1-1.5-1.5v-13A1.5 1.5 0 0 1 5.5 4h4', 'M15.5 16.5L20 12l-4.5-4.5', 'M20 12H9.5'],
  swap: ['M7 8h12', 'M15.5 4.5L19 8l-3.5 3.5', 'M17 16H5', 'M8.5 12.5L5 16l3.5 3.5'],
  down2: ['M7 6l5 5 5-5', 'M7 12l5 5 5-5'],
  up2: ['M7 12l5-5 5 5', 'M7 18l5-5 5 5'],
  back: ['M15 5l-7 7 7 7'],
  backspace: ['M8.5 5.5H20v13H8.5L3 12z', 'M11.5 9.5l5 5', 'M16.5 9.5l-5 5'],
  tag: ['M3.5 12.5V4h8.5l8.5 8.5-8 8z', { fill: 'M8 6.8a1.3 1.3 0 1 1 0 2.6a1.3 1.3 0 1 1 0-2.6z' }],
  donut: ['M12 3.5a8.5 8.5 0 1 1 0 17a8.5 8.5 0 1 1 0-17z', 'M12 8a4 4 0 1 1 0 8a4 4 0 1 1 0-8z'],
  photo: ['M4 7.5h3l1.5-2h7l1.5 2h3V19H4z', 'M12 10a3 3 0 1 1 0 6a3 3 0 1 1 0-6z'],
  calendar: ['M4 6h16v14H4z', 'M4 10h16', 'M8 3.5v4', 'M16 3.5v4'],
  mine: ['M12 4a4 4 0 1 1 0 8a4 4 0 1 1 0-8z', 'M4.5 20c.8-3.6 3.7-6 7.5-6s6.7 2.4 7.5 6'],
  edit: ['M4 20h4L19 9l-4-4L4 16z', 'M13.5 6.5l4 4'],
  copy: ['M8.5 8.5h11v11h-11z', 'M15.5 8.5v-4h-11v11h4'],
  check: ['M5 12.5l4.5 4.5L19 7.5'],
  repeat: ['M4 11V9a3 3 0 0 1 3-3h12', 'M16 3l3 3-3 3', 'M20 13v2a3 3 0 0 1-3 3H5', 'M8 21l-3-3 3-3'],
  more: [{ fill: 'M6 10.5a1.5 1.5 0 1 1 0 3a1.5 1.5 0 1 1 0-3zM12 10.5a1.5 1.5 0 1 1 0 3a1.5 1.5 0 1 1 0-3zM18 10.5a1.5 1.5 0 1 1 0 3a1.5 1.5 0 1 1 0-3z' }],
  filter: ['M4 6h16', 'M7 12h10', 'M10 18h4'],
  download: ['M12 4v11', 'M7.5 10.5L12 15l4.5-4.5', 'M5 19.5h14'],
  upload: ['M12 15V4', 'M7.5 8.5L12 4l4.5 4.5', 'M5 19.5h14'],
  history: ['M4.5 12a7.5 7.5 0 1 0 2.2-5.3', 'M4 4.5v3.5h3.5', 'M12 8v4.5l3 2'],
  gear: ['M12 9a3 3 0 1 1 0 6a3 3 0 1 1 0-6z', 'M12 2.8v2.6M12 18.6v2.6M21.2 12h-2.6M5.4 12H2.8M18.5 5.5l-1.8 1.8M7.3 16.7l-1.8 1.8M18.5 18.5l-1.8-1.8M7.3 7.3L5.5 5.5'],
  bell: ['M6 16.5V11a6 6 0 1 1 12 0v5.5l1.5 2h-15z', 'M10 20.5a2 2 0 0 0 4 0'],
  archive: ['M4 5h16v4H4z', 'M5.5 9v10h13V9', 'M10 13h4'],
  drag: [{ fill: 'M9 6a1.3 1.3 0 1 1 0 2.6A1.3 1.3 0 1 1 9 6zM15 6a1.3 1.3 0 1 1 0 2.6A1.3 1.3 0 1 1 15 6zM9 10.7a1.3 1.3 0 1 1 0 2.6a1.3 1.3 0 1 1 0-2.6zM15 10.7a1.3 1.3 0 1 1 0 2.6a1.3 1.3 0 1 1 0-2.6zM9 15.4a1.3 1.3 0 1 1 0 2.6a1.3 1.3 0 1 1 0-2.6zM15 15.4a1.3 1.3 0 1 1 0 2.6a1.3 1.3 0 1 1 0-2.6z' }],
  up: ['M6 15l6-6 6 6'],
  down: ['M6 9l6 6 6-6'],
  bookmark: ['M6.5 4h11v16l-5.5-4-5.5 4z'],
  receipt: ['M6 3.5h12v17l-2-1.4-2 1.4-2-1.4-2 1.4-2-1.4-2 1.4z', 'M9 8h6', 'M9 11.5h6', 'M9 15h3.5'], // tax labels and the tax pack
  wallet: ['M4 7.5h15a1 1 0 0 1 1 1V19H4z', 'M4 7.5l11-3v3', 'M15.5 13.5h2'],
  minus: ['M5 12h14'],
  pin: ['M12 21s-6-5.6-6-10.5a6 6 0 1 1 12 0C18 15.4 12 21 12 21z', 'M12 8a2.5 2.5 0 1 1 0 5a2.5 2.5 0 1 1 0-5z'],
  clock: ['M12 4a8 8 0 1 1 0 16a8 8 0 1 1 0-16z', 'M12 8v4.5l3 2'],
  ledger: ['M6 4h11a1 1 0 0 1 1 1v15H7a1.5 1.5 0 0 1-1.5-1.5V5.5', 'M5.5 18.5A1.5 1.5 0 0 1 7 17h11', 'M9.5 8h5'],
  person: ['M10 4.5a3.5 3.5 0 1 1 0 7a3.5 3.5 0 1 1 0-7z', 'M3.5 20c.7-3.4 3.2-5.5 6.5-5.5 1.3 0 2.5.3 3.5.9', 'M18.5 14v6', 'M15.5 17h6'],
  split: ['M12 20.5v-7', 'M12 13.5L6 6.5', 'M12 13.5l6-7', 'M5.5 10.5v-4.5h4.5', 'M18.5 10.5v-4.5H14'],
  share: ['M9 4.5a3.3 3.3 0 1 1 0 6.6a3.3 3.3 0 1 1 0-6.6z', 'M3 19.5c.6-3.3 3-5.3 6-5.3s5.4 2 6 5.3', 'M15.5 4.8a3.3 3.3 0 0 1 0 6.1', 'M17.5 14.6c1.8.7 3 2.4 3.5 4.9']
}

export function icon(name, cls = 'icon') {
  const el = svg('svg', { viewBox: '0 0 24 24', class: cls, 'aria-hidden': 'true' })
  for (const part of ICONS[name] ?? []) {
    el.append(typeof part === 'string' ? svg('path', { d: part }) : svg('path', { d: part.fill, class: 'filled' }))
  }
  return el
}

// ---- the app's own icons ----------------------------------------------------------------------
//
// As the phone's Art: a plain emoji is its colour drawing; "s2:" to "s5:" are the phone's symbol
// styles, shown here as the colour drawing of the same subject; "e:" is the emoji as text.

const subject = icon => (/^s\d:/.test(icon) ? icon.slice(3) : icon).replace(/\uFE0F/g, '')
const keyOf = text => [...text].map(c => c.codePointAt(0).toString(16)).join('_')

/** The colour drawing for [icon], or null. */
export function drawingOf(iconText) {
  const text = String(iconText ?? '')
  if (text.startsWith('e:')) return null
  return FLUENT[keyOf(subject(text))] ?? null
}

/** [iconText] at [size] px: its colour drawing, or the emoji itself. */
export function glyph(iconText, size) {
  const text = String(iconText ?? '')
  const paths = drawingOf(text)
  if (paths) {
    const el = svg('svg', { viewBox: '0 0 32 32', width: size, height: size, class: 'glyph', 'aria-hidden': 'true' })
    for (const [fill, alpha, even, d] of paths) {
      const attrs = { d, fill }
      if (alpha !== 1) attrs['fill-opacity'] = alpha
      if (even) attrs['fill-rule'] = 'evenodd'
      el.append(svg('path', attrs))
    }
    return el
  }
  return h('span', { class: 'glyph-text', style: { 'font-size': `${Math.round(size * 0.85)}px` }, text: text.startsWith('e:') ? text.slice(2) : subject(text) })
}

/** An icon in a circle: grey behind a colour drawing, or [background] (an account's colour). */
export function bubble(iconText, size, background = null) {
  return h('span', { class: 'bubble', style: { width: `${size}px`, height: `${size}px`, ...(background ? { background } : {}) } }, glyph(iconText, Math.round(size * 0.6)))
}

// ---- rings and charts -------------------------------------------------------------------------

/** A ring [fraction] full in the accent, the rest in grey, with [inner] in the middle. */
export function ring(fraction, size, stroke, inner) {
  const r = (size - stroke) / 2
  const c = 2 * Math.PI * r
  const f = Math.max(0, Math.min(1, fraction))
  const el = svg('svg', { viewBox: `0 0 ${size} ${size}`, width: size, height: size, class: 'ring-svg', 'aria-hidden': 'true' },
    svg('circle', { cx: size / 2, cy: size / 2, r, class: 'ring-track', 'stroke-width': stroke, fill: 'none' }),
    svg('circle', { cx: size / 2, cy: size / 2, r, class: 'ring-fill', 'stroke-width': stroke, fill: 'none', 'stroke-dasharray': `${c * f} ${c}`, 'stroke-linecap': f > 0 ? 'round' : 'butt', transform: `rotate(-90 ${size / 2} ${size / 2})` }))
  return h('div', { class: 'ring', style: { width: `${size}px`, height: `${size}px` } }, el, h('div', { class: 'ring-inner' }, inner))
}

/** A pie of [shares] (percentages), each slice in [colours][i]. */
export function donut(shares, colours, size = 180, stroke = 34) {
  const r = (size - stroke) / 2
  const c = 2 * Math.PI * r
  const el = svg('svg', { viewBox: `0 0 ${size} ${size}`, width: size, height: size, class: 'donut', 'aria-hidden': 'true' })
  let at = 0
  shares.forEach((share, i) => {
    const len = (c * share) / 100
    el.append(svg('circle', { cx: size / 2, cy: size / 2, r, fill: 'none', stroke: colours[i], 'stroke-width': stroke, 'stroke-dasharray': `${Math.max(len - 1.5, 0.5)} ${c}`, 'stroke-dashoffset': -at, transform: `rotate(-90 ${size / 2} ${size / 2})` }))
    at += len
  })
  return el
}

// ---- the toast --------------------------------------------------------------------------------

let toastTimer = null

/** A line at the foot of the page for a few seconds, with one action if given. */
export function toast(text, action = null, ms = 4000) {
  document.querySelector('.toast')?.remove()
  clearTimeout(toastTimer)
  const el = h('div', { class: 'toast', role: 'status' }, h('span', { text }),
    action ? h('button', { type: 'button', class: 'toast-action', text: action.label, on: { click: () => { el.remove(); action.run() } } }) : null)
  document.body.append(el)
  toastTimer = setTimeout(() => el.remove(), ms)
}
