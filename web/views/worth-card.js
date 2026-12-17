// Net Assets over time by kind (docs/next.md part 6; ui/WorthChart.kt on the phone): a column a month,
// stacked by what holds the money (accounts, people, then each kind of holding), each past month at
// its prices and values. A month is picked with the pointer or the arrow keys; the figures above say
// its net assets and the change from the month before, and the kinds under it say each part of it.
//
// The colours are a fixed order a kind each (css/holdings.css), so a kind keeps its colour whichever
// others a wallet has.

import { compact, labelEvery, scaleSpan } from '../lib/manage.js'
import { WORTH_NAMES } from '../lib/holdings.js'
import { monthLabel, MONTH_NAMES, monthNumber } from '../lib/periods.js'
import { S, uiOf } from '../state.js'
import { h } from '../ui.js'
import { svg } from './manage-kit.js'

const GUTTER = 42
const SIDE = 12
const HEIGHT = 176
const GAP = 2 // the surface between two segments of a column
const ROUND = 4 // the corner at a column's far end

/** The kinds any month holds, in their fixed order. */
export const kindsIn = points => WORTH_NAMES.map((_, k) => k).filter(k => points.some(p => (p.kinds[k] ?? 0) !== 0))

/** Each kind's span in a month's column: positives stacked up from 0, negatives down, in kind order. */
export function stackOf(kinds) {
  let up = 0
  let down = 0
  const out = []
  kinds.forEach((c, k) => {
    if (!c) return
    if (c > 0) { out.push({ kind: k, from: up, to: up + c }); up += c } else { out.push({ kind: k, from: down, to: down + c }); down += c }
  })
  return { parts: out, top: up, bottom: down }
}

/** A rectangle from y [a] to [b] (a above b), its top corners rounded when [roundTop], its bottom ones when [roundBottom]. */
function bar(x, a, b, width, roundTop, roundBottom) {
  const r = Math.min(ROUND, width / 2, Math.max(0, (b - a) / 2))
  const rt = roundTop ? r : 0
  const rb = roundBottom ? r : 0
  const right = x + width
  return `M${x} ${a + rt}` + (rt ? `Q${x} ${a} ${x + rt} ${a}` : '') + `L${right - rt} ${a}` + (rt ? `Q${right} ${a} ${right} ${a + rt}` : '') +
    `L${right} ${b - rb}` + (rb ? `Q${right} ${b} ${right - rb} ${b}` : '') + `L${x + rb} ${b}` + (rb ? `Q${x} ${b} ${x} ${b - rb}` : '') + 'Z'
}

/** The card: [points] from lib/networth.js ({ym, cents, kinds}), [t] today. */
export function worthCard(points, t) {
  const w = S.wallet
  const u = uiOf('accounts', () => ({ netPick: null }))
  let at = points.findIndex(p => p.ym === u.netPick)
  if (at < 0) at = points.length - 1
  const kinds = kindsIn(points)
  const label = ym => monthLabel(ym, t)
  const aside = h('span', { class: 'muted' })
  const figures = h('div', { class: 'net-figures' })
  const parts = h('div', { class: 'worth-kinds' })
  const plot = h('div', { class: 'net-plot worth-plot', tabindex: '0', role: 'slider', 'aria-label': 'Net Assets by month', 'aria-valuemin': '0', 'aria-valuemax': String(points.length - 1) })
  let width = 0
  let drawn = -1
  const pick = i => {
    const next = Math.max(0, Math.min(points.length - 1, i))
    if (next === drawn) return
    at = drawn = next
    const p = points[at]
    u.netPick = p.ym
    aside.textContent = label(p.ym)
    plot.setAttribute('aria-valuenow', String(at))
    plot.setAttribute('aria-valuetext', `${label(p.ym)}: ${w.money(p.cents)}`)
    figures.replaceChildren(
      h('div', { class: 'net-figure' }, h('div', { class: 'net-value', text: w.money(p.cents) }),
        h('div', { class: 'net-label muted', text: label(p.ym) })),
      at > 0 ? h('div', { class: 'net-figure' }, h('div', { class: 'net-value', text: w.signed(p.cents - points[at - 1].cents, w.base) }),
        h('div', { class: 'net-label muted', text: `vs ${label(points[at - 1].ym)}` })) : null)
    // The legend is the table too: each kind's part of the month picked.
    parts.replaceChildren(...kinds.map(k => h('div', { class: 'worth-kind', 'data-kind': String(k) },
      h('span', { class: `worth-swatch k${k}` }),
      h('span', { class: 'worth-kind-name', text: WORTH_NAMES[k] }),
      h('span', { class: 'worth-kind-value', text: w.money(p.kinds[k] ?? 0) }))))
    if (width) plot.replaceChildren(worthChart(points, at, width))
  }
  const indexAt = x => {
    const r = plot.getBoundingClientRect()
    const slot = (r.width - SIDE - GUTTER) / points.length
    return Math.floor((x - r.left - GUTTER) / slot)
  }
  plot.addEventListener('pointermove', ev => pick(indexAt(ev.clientX)))
  plot.addEventListener('pointerdown', ev => pick(indexAt(ev.clientX)))
  plot.addEventListener('keydown', ev => {
    const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: points.length - 1 }[ev.key]
    if (to === undefined || ev.altKey || ev.ctrlKey || ev.metaKey) return
    ev.preventDefault()
    pick(to)
  })
  new ResizeObserver(entries => {
    const next = Math.round(entries[0].contentRect.width)
    if (next && next !== width) {
      width = next
      plot.replaceChildren(worthChart(points, at, width))
    }
  }).observe(plot)
  pick(at)
  return h('section', { class: 'panel net-card worth-card', 'aria-label': 'Net Assets over time' },
    h('div', { class: 'net-head' }, h('span', { class: 'net-title', text: 'Net Assets' }), aside), figures, plot, parts)
}

/** The columns: the scale's levels, a stacked column a month, the month picked behind a band. */
function worthChart(points, at, width) {
  const stacks = points.map(p => stackOf(p.kinds))
  const low = Math.min(0, ...stacks.map(s => s.bottom))
  const [bottomLevel, hi, step] = scaleSpan(low, Math.max(0, ...stacks.map(s => s.top)))
  // Parts under the line are rare and small: the scale goes only a quarter step past them.
  const lo = low < 0 ? Math.max(bottomLevel, -Math.ceil(-low / (step / 4)) * (step / 4)) : bottomLevel
  const left = GUTTER
  const right = width - SIDE
  const top = 8
  const bottom = HEIGHT - 24
  const y = c => bottom - (bottom - top) * ((c - lo) / (hi - lo))
  const slot = (right - left) / points.length
  const barWidth = Math.max(4, Math.min(30, slot * 0.58))
  const out = []
  out.push(svg('rect', { x: left + slot * at + 1, y: top - 4, width: slot - 2, height: bottom - top + 8, rx: 8, class: 'worth-band' }))
  for (let level = Math.ceil(lo / step) * step; level <= hi; level += step) {
    out.push(svg('line', { x1: left, x2: right, y1: y(level), y2: y(level), class: level === 0 ? 'net-zero' : 'net-grid' }))
    const name = svg('text', { x: left - 7, y: y(level) + 3.5, class: 'net-scale' })
    name.textContent = compact(level)
    out.push(name)
  }
  stacks.forEach((s, i) => {
    const x = left + slot * i + (slot - barWidth) / 2
    const ups = s.parts.filter(p => p.to > 0)
    const downs = s.parts.filter(p => p.to < 0)
    for (const [list, sign] of [[ups, 1], [downs, -1]]) {
      list.forEach((p, j) => {
        const last = j === list.length - 1
        // Each segment gives up a pixel at each joint, so two of them meet over a 2px gap.
        let a = y(sign > 0 ? p.to : p.from) + (sign > 0 && !last ? GAP / 2 : 0) + (sign < 0 && j > 0 ? GAP / 2 : 0)
        let b = y(sign > 0 ? p.from : p.to) - (sign > 0 && j > 0 ? GAP / 2 : 0) - (sign < 0 && !last ? GAP / 2 : 0)
        if (b - a < 1) { const mid = (a + b) / 2; a = mid - 0.5; b = mid + 0.5 }
        out.push(svg('path', { d: bar(x, a, b, barWidth, sign > 0 && last, sign < 0 && last), class: `worth-part k${p.kind}`, 'data-kind': String(p.kind) }))
      })
    }
  })
  const every = labelEvery(points.length, right - left)
  points.forEach((p, i) => {
    if ((points.length - 1 - i) % every !== 0) return
    const name = svg('text', { x: left + slot * (i + 0.5), y: HEIGHT - 6, class: `net-month${i === at ? ' on' : ''}` })
    name.textContent = MONTH_NAMES[monthNumber(p.ym) - 1].slice(0, 3)
    out.push(name)
  })
  return svg('svg', { width, height: HEIGHT, viewBox: `0 0 ${width} ${HEIGHT}`, class: 'net-svg worth-svg', 'aria-hidden': 'true' }, out)
}
