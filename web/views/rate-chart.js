// A currency's rate over time, as a line (the phone's ui/Rates.kt RateChart): a scale of round steps
// at the left, the days labelled underneath, and a point picked by the pointer, a click or the arrow
// keys, as the Reports charts pick theirs (reports-charts.js).

import { chartTicks, rateScale, scaleLabel } from '../lib/rates.js'
import { h } from '../ui.js'
import { pickable, sized, svg, textWidth } from './reports-charts.js'

const FOOT = 22
const TOP = 10

/**
 * [o]: points [{day, rate}] in day order, span ('month', 'year', 'all'), pinned() and pin(i) (kept by
 * the page), show(i) to name the point picked, valueText(i) for screen readers.
 */
export function rateChart(o) {
  const values = o.points.map(p => p.rate)
  let chartHeight = 220
  const host = h('div', { class: 'rate-chart', 'aria-label': 'Rate', style: { height: `${chartHeight}px` } })
  let geometry = null
  let marks = null
  const refresh = pickable(host, {
    count: values.length,
    pinned: o.pinned,
    pin: o.pin,
    fallback: values.length - 1,
    keys: { ArrowLeft: -1, ArrowRight: 1, PageUp: -7, PageDown: 7 },
    indexAt: x => {
      if (!geometry) return null
      const { left, right } = geometry
      return Math.max(0, Math.min(values.length - 1, Math.round(((x - left) / (right - left)) * (values.length - 1))))
    },
    valueText: o.valueText,
    show: (i, hovering) => {
      o.show(i, hovering)
      if (!marks || !geometry || i === null || i === undefined) return
      const { x, y, top, bottom } = geometry
      marks.replaceChildren(
        svg('line', { x1: x(i), y1: top, x2: x(i), y2: bottom, class: 'pick-line' }),
        svg('circle', { cx: x(i), cy: y(values[i]), r: 6, class: 'pick-ring' }),
        svg('circle', { cx: x(i), cy: y(values[i]), r: 4, class: 'pick-dot' }))
    }
  })
  sized(host, width => {
    // Taller in a wide window, so a year's line keeps its shape.
    chartHeight = Math.round(Math.min(300, Math.max(200, width * 0.42)))
    host.style.setProperty('height', `${chartHeight}px`)
    const scale = rateScale(Math.min(...values), Math.max(...values))
    const levels = []
    for (let v = scale.bottom; v <= scale.top + scale.step / 2; v += scale.step) levels.push(v)
    const labels = levels.map(v => scaleLabel(v, scale.step))
    const left = Math.max(30, Math.ceil(Math.max(...labels.map(t => textWidth(t, 10))) + 10))
    const right = width - 12
    const bottom = chartHeight - FOOT
    const y = v => bottom - (bottom - TOP) * ((v - scale.bottom) / (scale.top - scale.bottom))
    const x = i => (values.length < 2 ? (left + right) / 2 : left + ((right - left) * i) / (values.length - 1))
    geometry = { left, right, x, y, top: TOP, bottom }
    const s = svg('svg', { width, height: chartHeight, 'aria-hidden': 'true', class: 'rate-svg' })
    levels.forEach((v, k) => s.append(
      svg('line', { x1: left, y1: y(v), x2: right, y2: y(v), class: 'chart-grid' }),
      svg('text', { x: left - 6, y: y(v) + 4, class: 'chart-figure', 'text-anchor': 'end', text: labels[k] })))
    const line = o.points.map((p, i) => `${i ? 'L' : 'M'}${Math.round(x(i) * 100) / 100} ${Math.round(y(p.rate) * 100) / 100}`).join('')
    const area = `${line}L${Math.round(x(values.length - 1) * 100) / 100} ${bottom}L${Math.round(x(0) * 100) / 100} ${bottom}Z`
    s.append(svg('path', { d: area, class: 'rate-area' }), svg('path', { d: line, class: 'rate-line' }))
    // Labels that would run into the one before are left out.
    let lastEnd = -Infinity
    for (const t of chartTicks(o.points.map(p => p.day), o.span)) {
      const w = textWidth(t.text, 11)
      const cx = Math.max(left + w / 2, Math.min(right - w / 2, x(t.i)))
      if (cx - w / 2 < lastEnd + 8) continue
      lastEnd = cx + w / 2
      s.append(svg('text', { x: cx, y: chartHeight - 5, class: 'chart-label', 'text-anchor': 'middle', text: t.text }))
    }
    marks = svg('g', { class: 'marks' })
    s.append(marks)
    host.replaceChildren(s)
    refresh()
  })
  return host
}
