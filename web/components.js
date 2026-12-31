// The page's shared pieces beyond ui.js's: layers (sheets, menus and popovers stacked over the page,
// each taking the keyboard while on top), dialogs, switches, list rows, page heads, the period
// switcher and its picker, the date picker, colour grids and the icon picker. Every view builds from
// these, so the page looks and answers the same everywhere.

import { dayOf, fyLabel, fyOf, isoDay, LONG_MONTHS, MONTH_NAMES, monthLength, monthNumber, monthOfYear, parseIsoDay, periodLabel, periodOf, periodRange, samePeriod, shiftPeriod, spanText, weekday, WEEKDAY_NAMES, weekNumber, weekRange, yearOf, ymd, monthOf } from './lib/periods.js'
import { OFFERED_ICONS, sameIcon } from './lib/seed.js'
import { argb } from './lib/wallet.js'
import { bubble, h, icon } from './ui.js'

// ---- layers -----------------------------------------------------------------------------------

const layers = []

/** Puts [layer] ({el, onKey?(ev) -> handled, close()}) on top; Escape and clicks go to the top one. */
export function pushLayer(layer) {
  layers.push(layer)
  return layer
}

export function dropLayer(layer) {
  const at = layers.indexOf(layer)
  if (at >= 0) layers.splice(at, 1)
}

export const topLayer = () => layers[layers.length - 1] ?? null
export const anyLayer = () => layers.length > 0

/** Closes every layer: the page is moving somewhere else. */
export function closeLayers() {
  for (const l of [...layers].reverse()) l.close()
}

/** app.js's keydown: the top layer's first. True when it took the key. */
export function layerKey(ev) {
  const top = topLayer()
  if (!top) return false
  if (top.onKey?.(ev)) return true
  if (ev.key === 'Escape') {
    ev.preventDefault()
    top.close()
    return true
  }
  return !!top.modal
}

const typingIn = el => !!el && (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || (el.tagName === 'INPUT' && !['button', 'checkbox', 'radio', 'range', 'color'].includes(el.type)))
export { typingIn }

// ---- sheets -----------------------------------------------------------------------------------

/**
 * A dialog over the page: a title, a close button, [body] that scrolls, and [actions] along the foot
 * ([{label, run, primary, danger, disabled}]; a primary one also answers Enter). [size] is 'small'
 * (a question), 'medium' or 'large'. Returns {el, body, close, setBody, setActions}.
 */
export function sheet({ title = '', body = null, actions = [], size = 'medium', onClose = null, className = '', head = null } = {}) {
  let closed = false
  const bodyEl = h('div', { class: 'sheet-body' })
  const foot = h('div', { class: 'sheet-foot' })
  const panel = h('div', { class: `sheet ${size} ${className}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': title || 'Dialog', tabindex: '-1' },
    h('div', { class: 'sheet-head' }, h('h2', { class: 'sheet-title', text: title }), head,
      h('button', { class: 'icon-button', type: 'button', 'aria-label': 'Close', title: 'Close (Esc)', on: { click: () => close() } }, icon('close'))),
    bodyEl, foot)
  const veil = h('div', { class: 'sheet-veil', on: { mousedown: ev => { if (ev.target === veil) close() } } }, panel)
  let primary = null
  const layer = {
    el: veil,
    modal: true,
    close: () => close(),
    onKey: ev => {
      if (ev.key === 'Enter' && primary && !ev.isComposing && !(ev.target?.tagName === 'TEXTAREA') && !(ev.target?.tagName === 'BUTTON' && ev.target !== primary.el)) {
        ev.preventDefault()
        if (!primary.el.disabled) primary.el.click()
        return true
      }
      return false
    }
  }
  function setBody(node) {
    bodyEl.replaceChildren(...[node].flat().filter(Boolean))
  }
  function setActions(list) {
    primary = null
    foot.replaceChildren(...list.filter(Boolean).map(a => {
      const b = h('button', { class: a.primary ? 'solid' : a.danger ? 'text-button danger-text' : 'text-button', type: 'button', text: a.label, disabled: !!a.disabled, on: { click: () => a.run() } })
      if (a.primary) primary = { el: b }
      return b
    }))
    foot.hidden = !list.filter(Boolean).length
  }
  function close() {
    if (closed) return
    closed = true
    veil.remove()
    dropLayer(layer)
    onClose?.()
  }
  setBody(body)
  setActions(actions)
  document.body.append(veil)
  pushLayer(layer)
  requestAnimationFrame(() => {
    const first = panel.querySelector('input:not([type=hidden]), textarea, select')
    if (first && !first.disabled) first.focus()
    else panel.focus()
  })
  return { el: panel, body: bodyEl, close, setBody, setActions, get closed() { return closed } }
}

/** "Delete this?" with Cancel and [confirm]. Resolves true when confirmed. */
export function confirmDialog({ title, text = '', confirm = 'Delete', danger = true, cancel = 'Cancel' }) {
  return new Promise(resolve => {
    let answer = false
    const s = sheet({
      title,
      size: 'small',
      body: text ? h('p', { class: 'dialog-text', text }) : null,
      actions: [
        { label: cancel, run: () => s.close() },
        { label: confirm, primary: !danger, danger, run: () => { answer = true; s.close() } }
      ],
      onClose: () => resolve(answer)
    })
    if (danger) {
      // Enter confirms a deletion only on purpose: the button has to be reached.
      s.el.querySelector('.sheet-foot .danger-text')?.classList.add('danger-solid')
    }
  })
}

/**
 * One line of text: a nickname, a name. Resolves the trimmed text, or null when closed. [check]
 * returns what is wrong with a value, or null.
 */
export function promptDialog({ title, value = '', placeholder = '', confirm = 'OK', check = null, maxlength = 60, inputmode = null }) {
  return new Promise(resolve => {
    let answer = null
    const input = h('input', { class: 'field-input', type: 'text', value, placeholder, maxlength: String(maxlength), 'aria-label': title, ...(inputmode ? { inputmode } : {}) })
    const problem = h('div', { class: 'field-problem', role: 'alert' })
    const s = sheet({
      title,
      size: 'small',
      body: [input, problem],
      actions: [
        { label: 'Cancel', run: () => s.close() },
        {
          label: confirm,
          primary: true,
          run: () => {
            const text = input.value.trim()
            const wrong = check ? check(text) : text ? null : 'Please enter a name'
            if (wrong) {
              problem.textContent = wrong
              input.focus()
              return
            }
            answer = text
            s.close()
          }
        }
      ],
      onClose: () => resolve(answer)
    })
    requestAnimationFrame(() => input.select())
  })
}

/**
 * A list to pick one from: [{value, label, icon?, detail?, end?}]. Resolves the value picked, or
 * undefined when closed.
 */
export function chooseDialog({ title, options, selected = undefined, size = 'small' }) {
  return new Promise(resolve => {
    let answer
    const s = sheet({
      title,
      size,
      body: h('div', { class: 'choice-list', role: 'listbox' }, options.map(o => h('button', {
        class: `choice${o.value === selected ? ' on' : ''}`,
        type: 'button',
        role: 'option',
        'aria-selected': String(o.value === selected),
        on: { click: () => { answer = o.value; s.close() } }
      }, o.icon ? (typeof o.icon === 'string' ? bubble(o.icon, 34) : o.icon) : null,
      h('span', { class: 'choice-text' }, h('span', { class: 'choice-label', text: o.label }), o.detail ? h('span', { class: 'choice-detail', text: o.detail }) : null),
      o.end ?? (o.value === selected ? icon('check', 'icon small accent-text') : null)))),
      onClose: () => resolve(answer)
    })
    requestAnimationFrame(() => s.el.querySelector('.choice.on')?.scrollIntoView({ block: 'nearest' }))
  })
}

// ---- popovers and menus -----------------------------------------------------------------------

/**
 * [content] in a small card beside [anchor] (an element, or {x, y} for the pointer). It closes on a
 * click outside it, on Escape, and when the page scrolls. Returns {el, close}.
 */
export function popover(anchor, content, { className = '', align = 'start', onClose = null, modal = false } = {}) {
  let closed = false
  const el = h('div', { class: `popover ${className}`, role: 'dialog', tabindex: '-1' }, content)
  const layer = { el, modal, close: () => close() }
  const outside = ev => {
    if (!el.contains(ev.target) && !(anchor instanceof Element && anchor.contains(ev.target))) close()
  }
  // A turn of the wheel outside closes it, as the page moves away under it. Not any scroll: the page
  // drawn again after a choice made in it can scroll by itself, and that must leave it open.
  const onWheel = ev => {
    if (!el.contains(ev.target)) close()
  }
  function close() {
    if (closed) return
    closed = true
    el.remove()
    dropLayer(layer)
    document.removeEventListener('mousedown', outside, true)
    document.removeEventListener('wheel', onWheel, true)
    removeEventListener('resize', close)
    onClose?.()
  }
  document.body.append(el)
  place(el, anchor, align)
  pushLayer(layer)
  setTimeout(() => {
    if (closed) return
    document.addEventListener('mousedown', outside, true)
    document.addEventListener('wheel', onWheel, { capture: true, passive: true })
    addEventListener('resize', close)
  })
  requestAnimationFrame(() => (el.querySelector('.on, [autofocus]') ?? el).focus?.({ preventScroll: true }))
  return { el, close, place: () => place(el, anchor, align) }
}

function place(el, anchor, align) {
  const r = anchor instanceof Element ? anchor.getBoundingClientRect() : { left: anchor.x, right: anchor.x, top: anchor.y, bottom: anchor.y, width: 0 }
  const w = el.offsetWidth
  const hgt = el.offsetHeight
  const vw = innerWidth
  const vh = innerHeight
  let left = align === 'end' ? r.right - w : align === 'center' ? r.left + r.width / 2 - w / 2 : r.left
  left = Math.max(8, Math.min(left, vw - w - 8))
  let top = r.bottom + 6
  if (top + hgt > vh - 8) top = Math.max(8, r.top - hgt - 6)
  el.style.setProperty('left', `${Math.round(left)}px`)
  el.style.setProperty('top', `${Math.round(top)}px`)
}

/**
 * A menu of [items] ({label, icon?, run, danger?, disabled?, checked?} or null for a line) at
 * [anchor]. Arrow keys move through it.
 */
export function menu(anchor, items, { align = 'start' } = {}) {
  let p = null
  const buttons = []
  const list = h('div', { class: 'menu', role: 'menu' }, items.map(item => {
    if (!item) return h('div', { class: 'menu-line', role: 'separator' })
    const b = h('button', {
      class: `menu-item${item.danger ? ' danger-text' : ''}`,
      type: 'button',
      role: item.checked === undefined ? 'menuitem' : 'menuitemradio',
      'aria-checked': item.checked === undefined ? null : String(!!item.checked),
      disabled: !!item.disabled,
      on: { click: () => { p.close(); item.run() } }
    }, item.icon ? (typeof item.icon === 'string' && /^[a-z0-9]+$/.test(item.icon) ? icon(item.icon, 'icon small') : item.icon) : null,
    h('span', { text: item.label }),
    item.checked ? icon('check', 'icon small accent-text menu-check') : null)
    buttons.push(b)
    return b
  }))
  p = popover(anchor, list, { className: 'menu-pop', align })
  const layer = topLayer()
  layer.onKey = ev => {
    const live = buttons.filter(b => !b.disabled)
    const at = live.indexOf(document.activeElement)
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
      ev.preventDefault()
      const next = ev.key === 'ArrowDown' ? (at + 1) % live.length : (at - 1 + live.length) % live.length
      live[next]?.focus()
      return true
    }
    return false
  }
  requestAnimationFrame(() => buttons.find(b => !b.disabled)?.focus())
  return p
}

// ---- small controls ---------------------------------------------------------------------------

/** A switch: role=switch, [on] lit in the accent. */
export function toggle(on, onChange, label) {
  const b = h('button', {
    class: `switch${on ? ' on' : ''}`,
    type: 'button',
    role: 'switch',
    'aria-checked': String(!!on),
    'aria-label': label,
    on: { click: ev => { ev.stopPropagation(); onChange(!on) } }
  }, h('span', { class: 'switch-knob' }))
  return b
}

/** Options side by side, one chosen: [[value, label]]. */
export function segmented(options, value, onChange, { label = '', className = '' } = {}) {
  return h('div', { class: `segmented ${className}`, role: 'tablist', 'aria-label': label }, options.map(([v, text]) => h('button', {
    class: `segment${v === value ? ' on' : ''}`,
    type: 'button',
    role: 'tab',
    'aria-selected': String(v === value),
    text,
    on: { click: () => { if (v !== value) onChange(v) } }
  })))
}

/**
 * A row of a settings list: an icon (a glyph's text or an element), a title with a detail under it,
 * a value or control at the end, and a chevron when it opens something. [onClick] makes it a button.
 */
export function listRow({ icon: iconText = null, title, detail = null, value = null, end = null, chevron = null, onClick = null, danger = false, className = '', attrs = {} }) {
  const lead = iconText === null ? null : typeof iconText === 'string' ? bubble(iconText, 36) : iconText
  const children = [
    lead,
    h('span', { class: 'row-text' }, h('span', { class: `row-label${danger ? ' danger-text' : ''}`, text: title }), detail ? h('span', { class: 'row-sub', text: detail }) : null),
    value !== null && value !== undefined ? h('span', { class: 'row-value', text: String(value) }) : null,
    end,
    (chevron ?? !!onClick) && !end ? icon('next', 'icon small muted') : null
  ]
  return onClick
    ? h('button', { class: `list-row ${className}`, type: 'button', on: { click: onClick }, ...attrs }, children)
    : h('div', { class: `list-row ${className}`, ...attrs }, children)
}

/** A card of rows with an optional title over it. */
export function listGroup(title, rowsList, { className = '' } = {}) {
  const live = rowsList.flat().filter(Boolean)
  return h('section', { class: `list-group ${className}` }, title ? h('h2', { class: 'section-title', text: title }) : null, h('div', { class: 'panel list' }, live))
}

/** The top of a page: back (to [back], a hash), its title, and [actions] at the end. */
export function pageHead({ title, back = null, actions = [], children = [] }) {
  return h('div', { class: 'topbar page-head' },
    back ? h('a', { class: 'icon-button', href: back, 'aria-label': 'Back', title: 'Back' }, icon('back')) : null,
    h('h1', { class: 'title', text: title }),
    children,
    h('span', { class: 'topbar-gap' }),
    actions)
}

/** A labelled field: [label] over [control]. */
export function field(label, control, { hint = null, className = '' } = {}) {
  return h('label', { class: `field ${className}` }, h('span', { class: 'field-label', text: label }), control, hint ? h('span', { class: 'field-hint', text: hint }) : null)
}

/** A text input with the page's look. */
export function textInput({ value = '', placeholder = '', label = '', onInput = null, maxlength = 100, inputmode = null, className = '' } = {}) {
  return h('input', { class: `field-input ${className}`, type: 'text', value, placeholder, 'aria-label': label, maxlength: String(maxlength), ...(inputmode ? { inputmode } : {}), on: onInput ? { input: ev => onInput(ev.target.value) } : {} })
}

/** An empty state: a short line in the middle of a card. */
export const emptyNote = (text, action = null) => h('div', { class: 'panel empty' }, h('div', { text }), action)

// ---- colours and icons ------------------------------------------------------------------------

/** Swatches of ARGB [colours], [selected] ringed. */
export function colourGrid(colours, selected, onPick, { label = 'Colour' } = {}) {
  return h('div', { class: 'swatches', role: 'radiogroup', 'aria-label': label }, colours.map(c => h('button', {
    class: `swatch${(c >>> 0) === (selected >>> 0) ? ' on' : ''}`,
    type: 'button',
    role: 'radio',
    'aria-checked': String((c >>> 0) === (selected >>> 0)),
    'aria-label': `#${((c >>> 0) & 0xffffff).toString(16).padStart(6, '0')}`,
    style: { background: argb(c) },
    on: { click: () => onPick(c) }
  })))
}

/**
 * The icon picker (ui/Manage.kt's IconPicker): the colour drawings, then the same subjects as emoji.
 * The phone's line, duo, round and solid styles have no drawings here; an icon in one of them keeps
 * its style until another is picked. Resolves the icon, or undefined when closed.
 */
export function iconDialog({ title = 'Icon', selected = '' } = {}) {
  return new Promise(resolve => {
    let answer
    let tab = String(selected).startsWith('e:') ? 1 : 0
    const s = sheet({ title, size: 'medium', className: 'icon-sheet', onClose: () => resolve(answer) })
    const draw = () => {
      const options = OFFERED_ICONS.map(i => (tab === 1 ? `e:${i}` : i))
      s.setBody([
        segmented([[0, 'Colour'], [1, 'Emoji']], tab, t => { tab = t; draw() }, { label: 'Style' }),
        h('div', { class: 'icon-grid' }, options.map(o => h('button', {
          class: `icon-choice${sameIcon(o, selected) ? ' on' : ''}`,
          type: 'button',
          'aria-label': o.replace(/^e:/, ''),
          on: { click: () => { answer = o; s.close() } }
        }, bubble(o, 52))))
      ])
    }
    draw()
  })
}

// ---- days -------------------------------------------------------------------------------------

/** The weekday names starting from [first] (1 Monday ... 7 Sunday). */
export const weekdayNames = first => Array.from({ length: 7 }, (_, i) => WEEKDAY_NAMES[(first - 1 + i) % 7])

/** [start]..[end] laid out in weeks from [first]: null before the first day. */
export function dayCells(start, end, first) {
  const lead = (weekday(start) - first + 7) % 7
  const cells = Array.from({ length: lead }, () => null)
  for (let d = start; d <= end; d++) cells.push(d)
  while (cells.length % 7) cells.push(null)
  return cells
}

/**
 * A calendar month to pick a day from. Resolves the day, or null when closed. Days after [max] or
 * before [min] can't be picked.
 */
export function datePicker(anchor, { day, max = null, min = null, firstDayOfWeek = 1, today }) {
  return new Promise(resolve => {
    let answer = null
    let ym = monthOfYear(ymd(day).y, ymd(day).m)
    const box = h('div', { class: 'date-picker' })
    const p = popover(anchor, box, { className: 'date-pop', onClose: () => resolve(answer) })
    const draw = () => {
      const start = dayOf(yearOf(ym), monthNumber(ym), 1)
      const end = start + monthLength(ym) - 1
      box.replaceChildren(
        h('div', { class: 'dp-head' },
          h('button', { class: 'icon-button', type: 'button', 'aria-label': 'Previous month', on: { click: () => { ym--; draw() } } }, icon('prev')),
          h('span', { class: 'dp-title', text: `${LONG_MONTHS[monthNumber(ym) - 1]} ${yearOf(ym)}` }),
          h('button', { class: 'icon-button', type: 'button', 'aria-label': 'Next month', disabled: max !== null && end >= max, on: { click: () => { ym++; draw() } } }, icon('next'))),
        h('div', { class: 'dp-grid' },
          weekdayNames(firstDayOfWeek).map(n => h('span', { class: 'dp-weekday', text: n.slice(0, 2) })),
          dayCells(start, end, firstDayOfWeek).map(d => d === null ? h('span') : h('button', {
            class: `dp-day${d === day ? ' on' : ''}${d === today ? ' today' : ''}`,
            type: 'button',
            text: String(ymd(d).d),
            'aria-label': isoDay(d),
            disabled: (max !== null && d > max) || (min !== null && d < min),
            on: { click: () => { answer = d; p.close() } }
          }))),
        today !== undefined && (max === null || today <= max) ? h('button', { class: 'text-button dp-today', type: 'button', text: 'Today', on: { click: () => { answer = today; p.close() } } }) : null)
      p.place()
    }
    draw()
  })
}

// ---- the period switcher ----------------------------------------------------------------------

const KIND_LABELS = { week: 'Week', month: 'Month', year: 'Year', fy: 'Financial year', custom: 'Custom' }
// The picker's tabs are narrow: the financial year's reads FY there, its full name on hover.
const KIND_TABS = { ...KIND_LABELS, fy: 'FY' }

/**
 * ‹ Nov › with a picker under the name (ui/Pickers.kt's PeriodSwitcher): [kinds] the periods it
 * offers, [has](period) whether any bill falls in one (empty months are faint), [onChange] given the
 * period chosen. [rules] places months and weeks.
 */
export function periodSwitcher({ period, kinds = ['month'], rules, today, onChange, has = null, label = 'Period' }) {
  const name = h('button', { class: 'switcher-label', type: 'button', 'aria-haspopup': 'dialog', title: 'Choose a period', text: periodLabel(period, rules, today), on: { click: () => periodPicker(name, { period, kinds, rules, today, onChange, has }) } })
  return h('div', { class: 'switcher', role: 'group', 'aria-label': label },
    h('button', { class: 'icon-button', type: 'button', 'aria-label': `Previous ${KIND_LABELS[period.kind].toLowerCase()}`, on: { click: () => onChange(shiftPeriod(period, -1)) } }, icon('prev')),
    name,
    h('button', { class: 'icon-button', type: 'button', 'aria-label': `Next ${KIND_LABELS[period.kind].toLowerCase()}`, on: { click: () => onChange(shiftPeriod(period, 1)) } }, icon('next')))
}

/** The picker the period's name opens: Week, Month, Year, Financial year and Custom as [kinds] offers them. */
export function periodPicker(anchor, { period, kinds, rules, today, onChange, has = null }) {
  let kind = period.kind
  let year = period.kind === 'month' ? yearOf(period.ym) : period.kind === 'year' || period.kind === 'fy' ? period.year : ymd(periodRange(period, rules).start).y
  // The year whose weeks are listed. A week is of the year its fourth day is in, so on New Year's Day
  // this one can be last year's week 53: it was in neither list, and couldn't be picked.
  const shown = periodRange(period, rules)
  let weekYear = period.kind === 'week' ? weekNumber(period.day, rules).year : shown.start <= today && today <= shown.end ? weekNumber(today, rules).year : year
  const box = h('div', { class: 'period-picker' })
  const p = popover(anchor, box, { className: 'period-pop', align: 'center' })
  const pick = next => {
    p.close()
    if (!samePeriod(next, period)) onChange(next)
  }
  const draw = () => {
    const parts = []
    if (kinds.length > 1) {
      const tabs = segmented(kinds.map(k => [k, KIND_TABS[k]]), kind, k => { kind = k; draw() }, { label: 'Kind of period', className: 'pp-kinds' })
      tabs.querySelectorAll('.segment').forEach((b, i) => { b.title = KIND_LABELS[kinds[i]]; b.dataset.kind = kinds[i] })
      parts.push(tabs)
    }
    if (kind === 'month') {
      const current = monthOf(today, rules)
      parts.push(h('div', { class: 'pp-year' },
        h('button', { class: 'icon-button', type: 'button', 'aria-label': 'Previous year', on: { click: () => { year--; draw() } } }, icon('prev')),
        h('span', { class: 'pp-year-name', text: String(year) }),
        h('button', { class: 'icon-button', type: 'button', 'aria-label': 'Next year', on: { click: () => { year++; draw() } } }, icon('next'))),
      h('div', { class: 'pp-months' }, MONTH_NAMES.map((n, i) => {
        const ym = monthOfYear(year, i + 1)
        const chosen = period.kind === 'month' && period.ym === ym
        const empty = has ? !has({ kind: 'month', ym }) : false
        return h('button', { class: `pp-month${chosen ? ' on' : ''}${ym === current ? ' current' : ''}${empty && !chosen ? ' faint' : ''}`, type: 'button', text: n, on: { click: () => pick({ kind: 'month', ym }) } })
      })),
      h('button', { class: 'text-button pp-now', type: 'button', text: 'This month', on: { click: () => pick({ kind: 'month', ym: current }) } }))
    } else if (kind === 'week') {
      // Every week of the year shown, oldest first, opening on the chosen one.
      const first = weekRange(dayOf(weekYear, 1, 4), rules).start
      const list = h('div', { class: 'pp-weeks' })
      const chosenStart = period.kind === 'week' ? weekRange(period.day, rules).start : null
      for (let d = first; ymd(d + 3).y === weekYear || d === first; d += 7) {
        const { week } = weekNumber(d, rules)
        list.append(h('button', { class: `pp-week${d === chosenStart ? ' on' : ''}${d <= today && today <= d + 6 ? ' current' : ''}`, type: 'button', on: { click: () => pick({ kind: 'week', day: d }) } },
          h('span', { class: 'pp-week-no', text: `Week ${week}` }), h('span', { class: 'muted', text: spanText(d, d + 6, today) })))
        if (d > first + 7 * 60) break
      }
      parts.push(h('div', { class: 'pp-year' },
        h('button', { class: 'icon-button', type: 'button', 'aria-label': 'Previous year', on: { click: () => { weekYear--; draw() } } }, icon('prev')),
        h('span', { class: 'pp-year-name', text: String(weekYear) }),
        h('button', { class: 'icon-button', type: 'button', 'aria-label': 'Next year', on: { click: () => { weekYear++; draw() } } }, icon('next'))), list,
      h('button', { class: 'text-button pp-now', type: 'button', text: 'This week', on: { click: () => pick(periodOf('week', today, rules)) } }))
      requestAnimationFrame(() => list.querySelector('.on, .current')?.scrollIntoView({ block: 'center' }))
    } else if (kind === 'year') {
      const thisYear = yearOf(monthOf(today, rules))
      const years = []
      for (let y = thisYear + 1; y >= thisYear - 11; y--) years.push(y)
      parts.push(h('div', { class: 'pp-years' }, years.map(y => {
        const empty = has ? !has({ kind: 'year', year: y }) : false
        const chosen = period.kind === 'year' && period.year === y
        return h('button', { class: `pp-month${chosen ? ' on' : ''}${y === thisYear ? ' current' : ''}${empty && !chosen ? ' faint' : ''}`, type: 'button', text: String(y), on: { click: () => pick({ kind: 'year', year: y }) } })
      })))
    } else if (kind === 'fy') {
      // The financial years, as Year lists years: next year's, this one's and eleven before (tax-subs).
      const thisOne = fyOf(today, rules)
      const years = []
      for (let y = thisOne + 1; y >= thisOne - 11; y--) years.push(y)
      parts.push(h('div', { class: 'pp-years pp-fys' }, years.map(y => {
        const empty = has ? !has({ kind: 'fy', year: y }) : false
        const chosen = period.kind === 'fy' && period.year === y
        // "2026–27" under the FY tab; its whole name, "FY 2026–27", to hover and to a screen reader.
        const name = fyLabel(y, rules)
        return h('button', { class: `pp-month${chosen ? ' on' : ''}${y === thisOne ? ' current' : ''}${empty && !chosen ? ' faint' : ''}`, type: 'button', text: name.replace(/^FY /, ''), title: name, 'aria-label': name, 'data-fy': String(y), on: { click: () => pick({ kind: 'fy', year: y }) } })
      })))
    } else {
      const range = periodRange(period, rules)
      const from = h('input', { type: 'date', class: 'field-input', 'aria-label': 'From', value: isoDay(range.start) })
      const to = h('input', { type: 'date', class: 'field-input', 'aria-label': 'To', value: isoDay(range.end) })
      parts.push(h('div', { class: 'pp-custom' }, field('From', from), field('To', to),
        h('button', { class: 'solid', type: 'button', text: 'OK', on: { click: () => {
          const a = parseIsoDay(from.value)
          const b = parseIsoDay(to.value)
          if (a === null || b === null) return
          pick({ kind: 'custom', start: Math.min(a, b), end: Math.max(a, b) })
        } } })))
    }
    box.replaceChildren(...parts)
    p.place()
  }
  draw()
  return p
}
