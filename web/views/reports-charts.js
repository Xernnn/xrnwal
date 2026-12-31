// Reports' charts (ui/Reports.kt's LineChart, Plot and Pie; ui/Charts.kt's PaceChart, CalendarHeat,
// StripHeat, WeekdayBars, FlowChart, MixChart and NetWorthChart), drawn in SVG made element by
// element. Each draws itself at the width its card gives it, again whenever that changes, and lets a
// point be picked: the pointer shows the one under it, a click or a drag keeps it, and with the chart
// focused the arrow keys step through the points. Colours come from the theme's (css/reports.css).

import { MONTH_NAMES, WEEKDAY_NAMES, weekday, ymd } from '../lib/periods.js'
import { axisFigure, compact, fitLabel, fitLabels, scaleSpan, scaleTop, shade, tick } from '../lib/insights.js'
import { covered } from '../state.js'
import { h } from '../ui.js'

const NS = 'http://www.w3.org/2000/svg'

/** An SVG element: attributes set one by one, never a style attribute (the page's policy). */
export function svg(tag, attrs = {}, ...children) {
  const el = document.createElementNS(NS, tag)
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue
    if (k === 'text') el.textContent = v
    else el.setAttribute(k, typeof v === 'number' ? String(Math.round(v * 100) / 100) : v)
  }
  for (const c of children.flat()) if (c) el.append(c)
  return el
}

const text = (value, x, y, cls, anchor = 'middle') => svg('text', { x, y, class: cls, 'text-anchor': anchor, text: value })
/** An amount on a chart, or nothing while the eye covers the page. */
const figure = value => (covered() ? '' : value)
const line = (x1, y1, x2, y2, cls) => svg('line', { x1, y1, x2, y2, class: cls })
const dot = (x, y, r, cls) => svg('circle', { cx: x, cy: y, r, class: cls })
const pathOf = pts => pts.map(([x, y], i) => `${i ? 'L' : 'M'}${Math.round(x * 100) / 100} ${Math.round(y * 100) / 100}`).join('')

/** A bar from [base] to [end] (either way up), rounded at its data end, square at the baseline. */
function bar(left, width, base, end, cls, extra = {}) {
  const height = Math.abs(end - base)
  if (height < 0.5) return null
  const r = Math.min(3, width / 2, height)
  const top = Math.min(base, end)
  const right = left + width
  const d = end < base
    ? `M${left} ${base}V${top + r}Q${left} ${top} ${left + r} ${top}H${right - r}Q${right} ${top} ${right} ${top + r}V${base}Z`
    : `M${left} ${base}V${end - r}Q${left} ${end} ${left + r} ${end}H${right - r}Q${right} ${end} ${right} ${end - r}V${base}Z`
  return svg('path', { d, class: cls, ...extra })
}

// ---- text widths --------------------------------------------------------------------------------

let ctx = null
/** How wide [value] is at [size] px in the page's font. */
export function textWidth(value, size = 11, weight = 400) {
  ctx ??= document.createElement('canvas').getContext('2d')
  ctx.font = `${weight} ${size}px MiSans, system-ui, sans-serif`
  return ctx.measureText(value).width
}

// ---- drawing at the card's width ----------------------------------------------------------------

const drawers = new WeakMap()
const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(entries => {
  for (const e of entries) {
    const host = e.target
    if (!host.isConnected) {
      observer.unobserve(host)
      continue
    }
    const width = Math.floor(e.contentRect.width)
    if (width > 0 && width !== host.drawnWidth) {
      host.drawnWidth = width
      drawers.get(host)?.(width)
    }
  }
})

/** [host] calls [draw](width) once it is laid out, and again whenever its width changes. */
export function sized(host, draw) {
  drawers.set(host, draw)
  observer?.observe(host)
  return host
}

// ---- picking a point ----------------------------------------------------------------------------

/**
 * Points of a chart to pick from. [o]: count, pinned() and pin(i) (kept by the page), fallback (shown
 * with none kept), indexAt(x, y) in the chart's own pixels (null off the points), show(i) to draw it,
 * valueText(i) for screen readers, keys {key: step}, valid(i), toggle (a click on the kept point lets
 * it go, as the trend's tap does), frame() the element the pointer is measured against.
 */
export function pickable(host, o) {
  let hover = null
  let dragging = false
  const current = () => hover ?? o.pinned() ?? o.fallback
  const refresh = () => {
    const i = current()
    o.show(i, hover !== null)
    if (i === null || i === undefined) {
      host.removeAttribute('aria-valuenow')
      host.removeAttribute('aria-valuetext')
    } else {
      host.setAttribute('aria-valuenow', String(i))
      host.setAttribute('aria-valuetext', o.valueText(i))
    }
  }
  const at = ev => {
    const frame = (o.frame?.() ?? host).getBoundingClientRect()
    const scroll = o.frame?.()?.scrollLeft ?? 0
    return o.indexAt(ev.clientX - frame.left + scroll, ev.clientY - frame.top)
  }
  const ok = i => i !== null && i !== undefined && (!o.valid || o.valid(i))
  host.setAttribute('tabindex', '0')
  host.setAttribute('role', 'slider')
  host.setAttribute('aria-valuemin', '0')
  host.setAttribute('aria-valuemax', String(Math.max(o.count - 1, 0)))
  host.addEventListener('pointermove', ev => {
    const i = at(ev)
    if (dragging) {
      if (ok(i) && i !== o.pinned()) o.pin(i)
      hover = null
    } else {
      hover = ok(i) ? i : null
    }
    refresh()
  })
  host.addEventListener('pointerleave', () => {
    if (dragging) return
    hover = null
    refresh()
  })
  host.addEventListener('pointerdown', ev => {
    if (ev.button !== 0) return
    const i = at(ev)
    if (!ok(i)) return
    if (o.toggle && i === o.pinned()) {
      o.pin(null)
      refresh()
      return
    }
    o.pin(i)
    hover = null
    dragging = true
    host.setPointerCapture?.(ev.pointerId)
    refresh()
  })
  const stop = () => {
    dragging = false
  }
  host.addEventListener('pointerup', stop)
  host.addEventListener('pointercancel', stop)
  host.addEventListener('keydown', ev => {
    if (ev.altKey || ev.ctrlKey || ev.metaKey) return
    const from = current() ?? (o.count ? 0 : null)
    if (from === null) return
    let next = null
    if (ev.key in (o.keys ?? {})) next = from + o.keys[ev.key]
    else if (ev.key === 'Home') next = o.first ?? 0
    else if (ev.key === 'End') next = o.last ?? o.count - 1
    else if (ev.key === 'Escape' && o.toggle && o.pinned() !== null) {
      ev.preventDefault()
      ev.stopPropagation()
      o.pin(null)
      refresh()
      return
    } else return
    ev.preventDefault()
    ev.stopPropagation()
    // Steps over points that can't be picked (days after today), up to the ends.
    const dir = Math.sign(next - from) || 1
    while (next >= 0 && next < o.count && !ok(next)) next += dir
    if (next < 0 || next >= o.count) return
    hover = null
    o.pin(next)
    refresh()
    o.reveal?.(next)
  })
  return refresh
}

/** A tooltip inside [box], over the point at [x], above [top] or under it. */
export function placeTip(tip, box, x, top, below = false) {
  tip.hidden = false
  const w = tip.offsetWidth
  const room = box.clientWidth || box.offsetWidth
  tip.style.setProperty('left', `${Math.round(Math.max(0, Math.min(x - w / 2, room - w)))}px`)
  tip.style.setProperty('top', `${Math.round(top)}px`)
  tip.classList.toggle('below', below)
}

// ---- the trend (LineChart, Plot) ----------------------------------------------------------------

const TREND_HEIGHT = 200
const TREND_FOOT = 26
const TREND_TOP = 4

/**
 * The trend: a line over a scale of [scale].rows steps, the average dashed across it. Fitted, every
 * point shares the width and only some are labelled; scrolled, each gets at least 38 px and its
 * label. [o]: points, average (cents or null), monthly, fit, pinned(), pin(i), title(i) the tip's
 * text, focusDay (where a scrolled chart opens).
 */
export function trendChart(o) {
  const { points, scale } = o
  const n = Math.max(points.length, 1)
  const chart = TREND_HEIGHT - TREND_FOOT
  const yOf = units => chart - (units / scale.top) * chart + TREND_TOP
  const axis = svg('svg', { class: 'trend-axis', width: 44, height: TREND_HEIGHT, 'aria-hidden': 'true' })
  for (let row = 0; row <= scale.rows; row++) {
    const y = chart - (chart * row) / scale.rows + TREND_TOP
    axis.append(text(figure(axisFigure(scale.step * row)), 38, y + 4, 'chart-figure', 'end'))
  }
  const plot = h('div', { class: 'trend-plot' })
  const tip = h('div', { class: 'chart-tip', hidden: true })
  const frame = h('div', { class: `trend-frame${o.fit ? ' fit' : ' scroll'}` }, plot)
  const host = h('div', { class: 'trend-chart', 'aria-label': 'Trend', style: { height: `${TREND_HEIGHT}px` } }, axis, frame)
  let slot = 0
  let marks = null
  let drawn = false
  const xOf = i => slot * i + slot / 2
  const refresh = pickable(host, {
    count: points.length,
    pinned: o.pinned,
    pin: o.pin,
    fallback: null,
    toggle: true,
    keys: { ArrowLeft: -1, ArrowRight: 1 },
    frame: () => frame,
    indexAt: x => (slot ? Math.max(0, Math.min(points.length - 1, Math.floor(x / slot))) : null),
    valueText: i => o.title(i),
    reveal: i => {
      if (o.fit) return
      const x = xOf(i)
      if (x < frame.scrollLeft + slot || x > frame.scrollLeft + frame.clientWidth - slot) frame.scrollLeft = x - frame.clientWidth / 2
    },
    show: i => {
      if (!marks) return
      marks.replaceChildren()
      if (i === null || i === undefined || !points[i]) {
        tip.hidden = true
        return
      }
      const x = xOf(i)
      const y = yOf(points[i].cents / 100)
      marks.append(line(x, TREND_TOP, x, chart + TREND_TOP, 'pick-line'), dot(x, y, 5, 'pick-ring'), dot(x, y, 3.5, 'pick-dot'))
      tip.textContent = o.title(i)
      const height = 24
      const below = y < TREND_TOP + height + 8
      placeTip(tip, plot, x, below ? y + 10 : TREND_TOP, below)
    }
  })
  sized(frame, width => {
    slot = o.fit ? width / n : Math.max(38, width / n)
    const total = o.fit ? width : slot * n
    const s = svg('svg', { class: 'trend-svg', width: total, height: TREND_HEIGHT, 'aria-hidden': 'true' })
    for (let row = 0; row <= scale.rows; row++) {
      const y = chart - (chart * row) / scale.rows + TREND_TOP
      s.append(line(0, y, total, y, 'trend-grid'))
    }
    if (o.average !== null) {
      const y = yOf(o.average / 100)
      s.append(line(0, y, total, y, 'trend-average'))
    }
    s.append(svg('path', { d: pathOf(points.map((p, i) => [xOf(i), yOf(p.cents / 100)])), class: `trend-line${slot < 4 ? ' thin' : ''}` }))
    const r = slot >= 7 ? Math.min(3, slot * 0.3) : 0
    if (r) for (const [i, p] of points.entries()) if (p.cents > 0) s.append(dot(xOf(i), yOf(p.cents / 100), r, 'trend-dot'))
    const shown = o.fit ? new Set(fitLabels(points.map(p => p.day), o.monthly, Math.floor(width / (o.monthly ? 24 : 26)))) : null
    for (const [i, p] of points.entries()) {
      if (shown && !shown.has(i)) continue
      const label = o.fit ? fitLabel(p, o.monthly) : p.label
      const half = textWidth(label) / 2
      s.append(text(label, Math.max(half, Math.min(xOf(i), total - half)), TREND_HEIGHT - 6, 'chart-label'))
    }
    marks = svg('g', { class: 'marks' })
    s.append(marks)
    plot.style.setProperty('width', `${total}px`)
    plot.replaceChildren(s, tip)
    // A scrolled chart opens on the point kept, else today's.
    if (!o.fit && !drawn) {
      const at = o.pinned() ?? points.findIndex(p => p.day === o.focusDay)
      if (at > 0) frame.scrollLeft = xOf(at) - frame.clientWidth / 2
    }
    drawn = true
    refresh()
  })
  return host
}

// ---- the pie ------------------------------------------------------------------------------------

/**
 * A pie of [shares] (percentages) in [colours], each slice's share beside it from 2% up, a thin line
 * of the card's colour between slices. [o.onHover](i|null) and [o.onPick](i) follow the pointer.
 */
export function pieChart(shares, colours, o = {}) {
  const height = 230
  const host = h('div', { class: 'pie-chart', style: { height: `${height}px` } })
  sized(host, width => {
    const radius = Math.min(width, height) * 0.38
    const cx = width / 2
    const cy = height / 2
    const total = Math.max(shares.reduce((s, v) => s + v, 0), 0.01)
    const s = svg('svg', { width, height, class: 'pie-svg', role: 'img', 'aria-label': 'Pie' })
    const slices = svg('g')
    const labels = svg('g')
    const edges = svg('g')
    let angle = 0
    const live = shares.filter(v => v > 0).length
    shares.forEach((share, i) => {
      const sweep = (share / total) * 360
      const a0 = (angle * Math.PI) / 180
      const a1 = ((angle + sweep) * Math.PI) / 180
      const d = sweep >= 359.99
        ? `M${cx - radius} ${cy}a${radius} ${radius} 0 1 0 ${radius * 2} 0a${radius} ${radius} 0 1 0 ${-radius * 2} 0Z`
        : `M${cx} ${cy}L${cx + radius * Math.cos(a0)} ${cy + radius * Math.sin(a0)}A${radius} ${radius} 0 ${sweep > 180 ? 1 : 0} 1 ${cx + radius * Math.cos(a1)} ${cy + radius * Math.sin(a1)}Z`
      const slice = svg('path', { d, fill: colours[i], class: 'pie-slice', 'data-index': String(i) })
      slice.addEventListener('pointerenter', () => o.onHover?.(i))
      slice.addEventListener('pointerleave', () => o.onHover?.(null))
      slice.addEventListener('click', () => o.onPick?.(i))
      slices.append(slice)
      if (share >= 2) {
        const middle = ((angle + sweep / 2) * Math.PI) / 180
        labels.append(text(`${Math.round(share * 10) / 10}%`, cx + (radius + 26) * Math.cos(middle), cy + (radius + 18) * Math.sin(middle) + 4, 'pie-label'))
      }
      if (live > 1) edges.append(line(cx, cy, cx + radius * Math.cos(a0), cy + radius * Math.sin(a0), 'pie-edge'))
      angle += sweep
    })
    s.append(slices, edges, labels)
    host.replaceChildren(s)
    host.pieSlices = slices
  })
  /** Lights slice [i] and dims the rest, or none. */
  host.light = i => {
    host.pieSlices?.querySelectorAll('.pie-slice').forEach(p => p.classList.toggle('dim', i !== null && Number(p.dataset.index) !== i))
  }
  return host
}

// ---- shared pieces of the card charts -----------------------------------------------------------

/** The scale's lines at 0, half and full, figures at their left in a [gutter]; ScaleLines. */
function scaleLines(s, top, left, right, y, gutter = 26) {
  s.append(line(gutter, y(0), right, y(0), 'chart-grid'))
  for (const level of [Math.trunc(top / 2), top]) {
    s.append(line(gutter, y(level), right, y(level), 'chart-grid'), text(figure(tick(level)), gutter - 5, y(level) + 4, 'chart-figure', 'end'))
  }
  return gutter
}

/** Month names under their columns, or first letters where three letters don't fit. */
function monthLabels(s, months, chosen, slot, baseline, left = 0) {
  const short = slot < textWidth('May', 10) + 4
  const out = []
  months.forEach((ym, i) => {
    const name = MONTH_NAMES[ym % 12]
    out.push(text(short ? name[0] : name, left + slot * i + slot / 2, baseline, `chart-label month-label${i === chosen ? ' on' : ''}`))
  })
  s.append(...out)
  return out
}

// ---- spending pace (PaceChart) ------------------------------------------------------------------

/**
 * Expenses added up through the period against the period before and, for a month with a budget,
 * an even spread of it, each line named at its end. [o]: pace (lib/insights.js), nowLabel,
 * thenLabel, pinned(), pin(i), fallback, show(i).
 */
export function paceChart(o) {
  const p = o.pace
  const height = 170
  const host = h('div', { class: 'pace-chart', 'aria-label': 'Spending pace', style: { height: `${height}px` } })
  let geometry = null
  let marks = null
  const refresh = pickable(host, {
    count: p.now.length,
    pinned: o.pinned,
    pin: o.pin,
    fallback: p.elapsed - 1,
    keys: { ArrowLeft: -1, ArrowRight: 1 },
    indexAt: x => {
      if (!geometry) return null
      const { left, width } = geometry
      return Math.max(0, Math.min(p.now.length - 1, Math.round(((x - left) / (width - left)) * (p.count - 1))))
    },
    valueText: i => o.valueText(i),
    show: (i, hovering) => {
      o.show(i, hovering)
      if (!marks || !geometry) return
      const { x, y, top, bottom } = geometry
      marks.replaceChildren(line(x(i), top, x(i), bottom, 'pick-line'))
      const { step, cents } = p.against[i]
      marks.append(dot(x(step), y(cents), 5, 'pick-ring'), dot(x(step), y(cents), 3.5, 'pace-then-dot'))
      marks.append(dot(x(i), y(p.now[i]), 6, 'pick-ring'), dot(x(i), y(p.now[i]), 4, 'pick-dot'))
    }
  })
  sized(host, w => {
    const names = [o.nowLabel, o.thenLabel, p.budget !== null ? 'Budget' : null].filter(Boolean)
    const right = Math.max(52, Math.ceil(Math.max(...names.map(n => textWidth(n))) + 12))
    const width = w - right
    const bottom = height - 4
    const top = 8
    const max = Math.max(0, ...p.now, ...p.then, p.budget ?? 0)
    const scale = scaleTop(max)
    const y = cents => bottom - (bottom - top) * (cents / scale)
    const s = svg('svg', { width: w, height, 'aria-hidden': 'true', class: 'pace-svg' })
    const left = scaleLines(s, scale, 0, width, y)
    const x = step => left + ((width - left) * step) / (p.count - 1)
    geometry = { left, width, x, y, top, bottom }
    const labels = []
    if (p.budget !== null) {
      s.append(line(x(0), y(0), x(p.steps - 1), y(p.budget), 'pace-budget'))
      labels.push(['Budget', y(p.budget)])
    }
    if (p.then.length) {
      s.append(svg('path', { d: pathOf(p.then.map((v, i) => [x(i), y(v)])), class: 'pace-then' }))
      labels.push([o.thenLabel, y(p.then[p.then.length - 1])])
    }
    s.append(svg('path', { d: pathOf(p.now.map((v, i) => [x(i), y(v)])), class: 'pace-now' }))
    const end = p.now.length - 1
    if (end === p.count - 1) {
      labels.push([o.nowLabel, y(p.now[end])])
    } else {
      // The current line is named beside its end, part way across.
      const half = textWidth(o.nowLabel) / 2
      s.append(text(o.nowLabel, Math.max(left + half, Math.min(x(end), width - half)), Math.max(y(p.now[end]) - 9, 10), 'chart-name'))
    }
    // Names at the right-hand end, nudged apart where lines finish close together.
    let last = -Infinity
    for (const [name, at] of labels.sort((a, b) => a[1] - b[1])) {
      const placed = Math.max(at, last + 13)
      s.append(text(name, width + 6, Math.min(placed, bottom) + 4, 'chart-name', 'start'))
      last = placed
    }
    marks = svg('g', { class: 'marks' })
    s.append(marks)
    host.replaceChildren(s)
    refresh()
  })
  return host
}

// ---- daily spending (CalendarHeat, StripHeat, WeekdayBars) --------------------------------------

/**
 * Each day of [range] shaded by what was spent on it in the four steps [cuts] set, days to come
 * pale. Up to 42 days a calendar of numbered days, weeks as rows; longer, each column a week with
 * months named over it. [o]: range, byDay, cuts, today, first (the week's first day), pinned(),
 * pin(day), fallback, show(day, hovering).
 */
export function heatChart(o) {
  const { range, byDay, cuts, today, first } = o
  const lead = (weekday(range.start) - first + 7) % 7
  const origin = range.start - lead
  const weeks = Math.floor((range.end - origin) / 7) + 1
  const calendar = range.end - range.start + 1 <= 42
  const head = calendar ? 18 : 16
  const cell = 36
  const side = 14
  const rowPitch = 14
  const height = calendar ? head + cell * weeks : head + rowPitch * 7
  const host = h('div', { class: `heat-chart ${calendar ? 'calendar' : 'strip'}`, 'aria-label': 'Daily spending', style: { height: `${height}px` } })
  const canPick = day => day >= range.start && day <= range.end && day <= today
  let place = null
  let marks = null
  const refresh = pickable(host, {
    count: range.end - range.start + 1,
    pinned: () => (o.pinned() === null ? null : o.pinned() - range.start),
    pin: i => o.pin(i === null ? null : range.start + i),
    fallback: o.fallback === null ? null : o.fallback - range.start,
    valid: i => canPick(range.start + i),
    keys: calendar ? { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 } : { ArrowUp: -1, ArrowDown: 1, ArrowLeft: -7, ArrowRight: 7 },
    first: 0,
    last: Math.min(range.end, today) - range.start,
    indexAt: (x, y) => {
      if (!place) return null
      const day = place.dayAt(x, y)
      return day === null || !canPick(day) ? null : day - range.start
    },
    valueText: i => o.valueText(range.start + i),
    show: (i, hovering) => {
      const day = i === null || i === undefined ? null : range.start + i
      o.show(day, hovering)
      if (!marks || !place) return
      marks.replaceChildren()
      if (day !== null) {
        const b = place.box(day)
        marks.append(svg('rect', { x: b.x, y: b.y, width: b.w, height: b.h, rx: b.r, class: 'heat-pick' }))
      }
    }
  })
  const shadeClass = day => (day > today ? 'heat-cell later' : `heat-cell s${shade(byDay.get(day) ?? 0, cuts)}`)
  sized(host, width => {
    const s = svg('svg', { width, height, 'aria-hidden': 'true', class: 'heat-svg' })
    if (calendar) {
      const colW = width / 7
      const gap = 3
      for (let c = 0; c < 7; c++) s.append(text(WEEKDAY_NAMES[(first - 1 + c) % 7][0], colW * c + colW / 2, 12, 'chart-label'))
      const box = day => {
        const k = day - origin
        return { x: colW * (k % 7) + gap / 2, y: head + cell * Math.floor(k / 7) + gap / 2, w: colW - gap, h: cell - gap, r: 7 }
      }
      for (let day = range.start; day <= range.end; day++) {
        const b = box(day)
        const sh = day > today ? 0 : shade(byDay.get(day) ?? 0, cuts)
        s.append(svg('rect', { x: b.x, y: b.y, width: b.w, height: b.h, rx: b.r, class: shadeClass(day) }),
          text(String(ymd(day).d), b.x + b.w / 2, b.y + b.h / 2 + 4, `heat-number${sh >= 3 ? ' on-dark' : ''}${day > today ? ' later' : ''}`))
      }
      place = {
        box,
        dayAt: (x, y) => {
          const row = Math.floor((y - head) / cell)
          const col = Math.max(0, Math.min(6, Math.floor(x / colW)))
          return row < 0 || row >= weeks ? null : origin + row * 7 + col
        }
      }
    } else {
      const pitch = Math.min((width - side) / weeks, 14)
      const gap = Math.max(1, Math.min(2, pitch * 0.2))
      const corner = Math.min(2, (pitch - gap) / 3)
      for (const row of [0, 2, 4, 6]) s.append(text(WEEKDAY_NAMES[(first - 1 + row) % 7][0], 0, head + rowPitch * row + rowPitch / 2 + 4, 'chart-label small', 'start'))
      let lastLabel = -Infinity
      for (let col = 0; col < weeks; col++) {
        const x = side + pitch * col
        for (let r = 0; r < 7; r++) {
          const day = origin + col * 7 + r
          if (day < range.start || day > range.end) continue
          if (ymd(day).d === 1 && x - lastLabel > 26) {
            s.append(text(MONTH_NAMES[ymd(day).m - 1], x, 11, 'chart-label small', 'start'))
            lastLabel = x
          }
          s.append(svg('rect', { x, y: head + rowPitch * r, width: pitch - gap, height: rowPitch - gap, rx: corner, class: shadeClass(day) }))
        }
      }
      place = {
        box: day => {
          const k = day - origin
          return { x: side + pitch * Math.floor(k / 7), y: head + rowPitch * (k % 7), w: pitch - gap, h: rowPitch - gap, r: corner }
        },
        dayAt: (x, y) => {
          const col = Math.floor((x - side) / pitch)
          const row = Math.floor((y - head) / rowPitch)
          return col < 0 || col >= weeks || row < 0 || row > 6 ? null : origin + col * 7 + row
        }
      }
    }
    marks = svg('g', { class: 'marks' })
    s.append(marks)
    host.replaceChildren(s)
    refresh()
  })
  return host
}

/** The average for each weekday as seven bars, the highest in full colour, its figure on top. */
export function weekdayBars(values, first, letters) {
  const height = letters ? 70 : 56
  const host = h('div', { class: 'weekday-bars', style: { height: `${height}px` } })
  const highest = Math.max(...values.values(), 0) || 1
  sized(host, width => {
    const s = svg('svg', { width, height, role: 'img', 'aria-label': 'Average', class: 'weekday-svg' })
    const col = width / 7
    const base = height - (letters ? 18 : 2)
    const tallest = base - 16
    for (let i = 0; i < 7; i++) {
      const wd = ((first - 1 + i) % 7) + 1
      const value = values.get(wd) ?? 0
      const centre = col * i + col / 2
      const w = Math.min(col * 0.5, 22)
      const end = base - (tallest * value) / highest
      s.append(svg('g', {}, svg('title', { text: WEEKDAY_NAMES[wd - 1] }),
        bar(centre - w / 2, w, base, Math.min(end, base - 1), value === highest ? 'weekday-bar top' : 'weekday-bar'),
        text(figure(compact(value)), centre, end - 4, 'chart-figure ink'),
        letters ? text(WEEKDAY_NAMES[wd - 1][0], centre, height - 3, 'chart-label') : null))
    }
    host.replaceChildren(s)
  })
  return host
}

// ---- twelve months (FlowChart, MixChart) --------------------------------------------------------

/**
 * Income above the line and expenses below for each month, the net as a line across them. [o]:
 * flows, pinned(), pin(i), fallback, show(i, hovering), valueText(i).
 */
export function flowChart(o) {
  const { flows } = o
  const height = 180
  const host = h('div', { class: 'flow-chart', 'aria-label': 'Income and expenses', style: { height: `${height}px` } })
  let slot = 0
  let bars = []
  let labels = []
  let netDots = []
  const right = 30
  const refresh = pickable(host, {
    count: flows.length,
    pinned: o.pinned,
    pin: o.pin,
    fallback: o.fallback,
    keys: { ArrowLeft: -1, ArrowRight: 1 },
    indexAt: x => (slot && x < slot * flows.length ? Math.max(0, Math.min(flows.length - 1, Math.floor(x / slot))) : null),
    valueText: o.valueText,
    show: (i, hovering) => {
      o.show(i, hovering)
      bars.forEach((list, k) => list.forEach(b => b?.classList.toggle('dim', k !== i)))
      labels.forEach((l, k) => l.classList.toggle('on', k === i))
      netDots.forEach(([ring, d], k) => {
        ring.setAttribute('r', k === i ? '6' : '4')
        d.setAttribute('r', k === i ? '4' : '2.5')
      })
    }
  })
  sized(host, width => {
    const up = Math.max(...flows.map(f => Math.max(f.income, f.net)), 1)
    const down = Math.max(...flows.map(f => Math.max(f.expense, -f.net)), 1)
    slot = (width - right) / flows.length
    const top = 4
    const bottom = height - 20
    const zero = top + ((bottom - top) * up) / (up + down)
    const y = c => zero - ((zero - top) * c) / up
    const yDown = c => zero + ((bottom - zero) * c) / down
    const yNet = c => (c >= 0 ? y(c) : yDown(-c))
    const w = Math.min(slot * 0.55, 16)
    const s = svg('svg', { width, height, 'aria-hidden': 'true', class: 'flow-svg' })
    bars = flows.map((f, i) => {
      const left = slot * i + (slot - w) / 2
      return [bar(left, w, zero - 1, y(f.income), 'flow-income'), bar(left, w, zero + 1, yDown(f.expense), 'flow-expense')]
    })
    s.append(...bars.flat().filter(Boolean), line(0, zero, width - right, zero, 'chart-grid'))
    s.append(svg('path', { d: pathOf(flows.map((f, i) => [slot * i + slot / 2, yNet(f.net)])), class: 'flow-net' }))
    netDots = flows.map((f, i) => {
      const ring = dot(slot * i + slot / 2, yNet(f.net), 4, 'pick-ring')
      const d = dot(slot * i + slot / 2, yNet(f.net), 2.5, 'flow-net-dot')
      s.append(ring, d)
      return [ring, d]
    })
    s.append(text('Net', slot * flows.length + 4, yNet(flows[flows.length - 1].net) + 4, 'chart-name', 'start'))
    labels = monthLabels(s, flows.map(f => f.ym), -1, slot, height - 4)
    host.replaceChildren(s)
    refresh()
  })
  return host
}

/**
 * Twelve months of expenses stacked by category, the month picked naming each band's share beside
 * the chart. [o]: slices, months, colours, pinned(), pin(i), fallback, show(i, hovering), valueText(i).
 */
export function mixChart(o) {
  const { slices, months, colours } = o
  const height = 200
  const host = h('div', { class: 'mix-chart', 'aria-label': 'Categories by month', style: { height: `${height}px` } })
  const totals = months.map((_, m) => slices.reduce((s, sl) => s + sl.perMonth[m], 0))
  let geometry = null
  let names = null
  let columns = []
  let labels = []
  const refresh = pickable(host, {
    count: months.length,
    pinned: o.pinned,
    pin: o.pin,
    fallback: o.fallback,
    keys: { ArrowLeft: -1, ArrowRight: 1 },
    indexAt: x => {
      if (!geometry) return null
      const { gutter, slot } = geometry
      return x < gutter || x > gutter + slot * months.length ? null : Math.max(0, Math.min(months.length - 1, Math.floor((x - gutter) / slot)))
    },
    valueText: o.valueText,
    show: (m, hovering) => {
      o.show(m, hovering)
      if (!geometry) return
      columns.forEach((g, k) => g.classList.toggle('dim', k !== m))
      labels.forEach((l, k) => l.classList.toggle('on', k === m))
      // The month picked: each band's name and share beside the chart, top band first.
      const { bottom, height: hOf, nameLeft } = geometry
      const total = Math.max(totals[m], 1)
      let base = bottom
      const middles = []
      slices.forEach((sl, k) => {
        const v = sl.perMonth[m]
        if (v <= 0) return
        const hgt = hOf(v)
        middles.push([k, base - hgt / 2])
        base -= hgt
      })
      let last = -Infinity
      names.replaceChildren(...middles.sort((a, b) => a[1] - b[1]).map(([k, middle]) => {
        const yy = Math.max(middle, last + 16)
        last = yy
        return h('div', { class: 'mix-name', style: { top: `${Math.round(yy - 9)}px`, left: `${Math.round(nameLeft)}px` } },
          h('span', { class: 'mix-dot', style: { background: colours[k] } }),
          h('span', { class: 'mix-title', text: slices[k].category?.name ?? 'Other' }),
          h('span', { class: 'mix-share', text: `${Math.round((slices[k].perMonth[m] * 100) / total)}%` }))
      }))
    }
  })
  sized(host, width => {
    const right = Math.min(150, Math.max(112, width * 0.26))
    const top = scaleTop(Math.max(...totals, 0))
    const chartTop = 8
    const bottom = height - 20
    const hOf = c => ((bottom - chartTop) * c) / top
    const s = svg('svg', { width, height, 'aria-hidden': 'true', class: 'mix-svg' })
    const gutter = scaleLines(s, top, 0, width - right, c => bottom - hOf(c))
    const slot = (width - right - gutter) / months.length
    const w = Math.min(slot * 0.6, 18)
    const gap = 2
    columns = months.map((_, m) => {
      const g = svg('g', { class: 'mix-column' })
      const left = gutter + slot * m + (slot - w) / 2
      let base = bottom
      const shown = slices.map((sl, k) => k).filter(k => slices[k].perMonth[m] > 0)
      shown.forEach((k, n) => {
        const hgt = hOf(slices[k].perMonth[m])
        const end = base - hgt
        if (hgt > gap) {
          if (n === shown.length - 1) g.append(bar(left, w, base, end, 'mix-band', { fill: colours[k] }))
          else g.append(svg('rect', { x: left, y: end + gap, width: w, height: hgt - gap, fill: colours[k], class: 'mix-band' }))
        }
        base = end
      })
      s.append(g)
      return g
    })
    labels = monthLabels(s, months, -1, slot, height - 4, gutter)
    geometry = { gutter, slot, bottom, height: hOf, nameLeft: gutter + slot * months.length + 10 }
    names = h('div', { class: 'mix-names' })
    host.replaceChildren(s, names)
    refresh()
  })
  return host
}

// ---- net assets (NetWorthChart) -----------------------------------------------------------------

/** Net assets at each month's end as a line, the zero line darker. [o]: points, pinned(), pin(i), fallback, show, valueText. */
export function netChart(o) {
  const values = o.points.map(p => p.cents)
  const height = 170
  const host = h('div', { class: 'net-chart', 'aria-label': 'Net Assets', style: { height: `${height}px` } })
  let geometry = null
  let marks = null
  let labels = []
  const refresh = pickable(host, {
    count: values.length,
    pinned: o.pinned,
    pin: o.pin,
    fallback: o.fallback,
    keys: { ArrowLeft: -1, ArrowRight: 1 },
    indexAt: x => {
      if (!geometry) return null
      const { left, right } = geometry
      return Math.max(0, Math.min(values.length - 1, Math.round(((x - left) / (right - left)) * (values.length - 1))))
    },
    valueText: o.valueText,
    show: (i, hovering) => {
      o.show(i, hovering)
      if (!marks || !geometry) return
      const { x, y, top, bottom } = geometry
      marks.replaceChildren(line(x(i), top, x(i), bottom, 'pick-line'), dot(x(i), y(values[i]), 6, 'pick-ring'), dot(x(i), y(values[i]), 4, 'pick-dot'))
      labels.forEach(([k, l]) => l.classList.toggle('on', k === i))
    }
  })
  sized(host, width => {
    const span = scaleSpan(Math.min(...values), Math.max(...values))
    const left = Math.max(34, Math.ceil(Math.max(textWidth(compact(span.bottom), 10), textWidth(compact(span.top), 10)) + 9))
    const right = width - 10
    const top = 8
    const bottom = height - 20
    const y = c => bottom - (bottom - top) * ((c - span.bottom) / (span.top - span.bottom))
    const x = i => left + ((right - left) * i) / (values.length - 1)
    geometry = { left, right, x, y, top, bottom }
    const s = svg('svg', { width, height, 'aria-hidden': 'true', class: 'net-svg' })
    for (let level = span.bottom; level <= span.top; level += span.step) {
      s.append(line(left, y(level), right, y(level), level === 0 ? 'chart-zero' : 'chart-grid'), text(figure(tick(level)), left - 5, y(level) + 4, 'chart-figure', 'end'))
    }
    s.append(svg('path', { d: pathOf(values.map((v, i) => [x(i), y(v)])), class: 'net-line' }))
    const room = Math.max(Math.floor((right - left) / 30), 2)
    const every = Math.max(Math.ceil(values.length / room), 1)
    labels = []
    o.points.forEach((p, i) => {
      if ((values.length - 1 - i) % every !== 0) return
      const l = text(MONTH_NAMES[p.ym % 12], x(i), height - 4, 'chart-label month-label')
      labels.push([i, l])
      s.append(l)
    })
    marks = svg('g', { class: 'marks' })
    s.append(marks)
    host.replaceChildren(s)
    refresh()
  })
  return host
}
