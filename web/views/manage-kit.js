// What Accounts, My Ledgers, Category, Tags and Checklist share on the laptop: dragging to reorder
// (the phone's ReorderGrid, ui/Components.kt: hold and drag there, press and drag here, or Alt and
// the arrow keys), the right-click menu a long press would open, keys a page answers (N for a new
// one, Enter and Escape in its editor), the currency picker and a few drawing helpers.

import { anyLayer, chooseDialog, menu, typingIn } from '../components.js'
import { CURRENCIES, currencyName, flag } from '../lib/money.js'
import { render, S, write } from '../state.js'
import { h, icon } from '../ui.js'

// ---- dragging to reorder ----------------------------------------------------------------------

const STEP = 6 // px the pointer moves before a press becomes a drag

/**
 * Lets the [items] (a selector for [container]'s own children) be put in another order by pressing
 * and dragging one, or with Alt and an arrow key while one has the keyboard. The others make way as
 * it passes; [onMove] gets the ids ([idOf]) in their new order once it is let go. Escape puts them
 * back. Children that aren't items (an add tile, an open panel) stay where they are.
 */
export function sortable(container, { items, onMove, idOf = el => Number(el.dataset.id) }) {
  const list = () => [...container.children].filter(c => c.matches(items))
  container.addEventListener('dragstart', ev => ev.preventDefault())

  container.addEventListener('pointerdown', ev => {
    if (ev.button !== 0 || S.readOnly) return
    const el = ev.target.closest(items)
    if (!el || el.parentElement !== container || ev.target.closest('input, textarea, select, [data-nodrag]')) return
    const start = { x: ev.clientX, y: ev.clientY }
    const before = list()
    const anchor = before.at(-1)?.nextSibling ?? null
    let on = false
    let grab = null
    let tx = 0
    let ty = 0

    const follow = (x, y) => {
      const r = el.getBoundingClientRect()
      tx = x - grab.x - (r.left - tx)
      ty = y - grab.y - (r.top - ty)
      el.style.setProperty('transform', `translate(${tx}px, ${ty}px)`)
    }
    const move = e => {
      if (!on) {
        if (Math.hypot(e.clientX - start.x, e.clientY - start.y) < STEP) return
        on = true
        const r = el.getBoundingClientRect()
        grab = { x: start.x - r.left, y: start.y - r.top }
        el.classList.add('dragging')
        container.classList.add('sorting')
        document.body.classList.add('dragging-now')
      }
      e.preventDefault()
      const all = list()
      const over = all.find(o => o !== el && within(o.getBoundingClientRect(), e.clientX, e.clientY))
      if (over) {
        const from = all.indexOf(el)
        const to = all.indexOf(over)
        container.insertBefore(el, from < to ? over.nextSibling : over)
      }
      scrollNear(container, e.clientY)
      follow(e.clientX, e.clientY)
    }
    const end = () => {
      document.removeEventListener('pointermove', move)
      document.removeEventListener('pointerup', up)
      document.removeEventListener('pointercancel', cancel)
      document.removeEventListener('keydown', escape, true)
      el.classList.remove('dragging')
      container.classList.remove('sorting')
      document.body.classList.remove('dragging-now')
      el.style.removeProperty('transform')
    }
    const swallowClick = () => {
      // The press and release make a click: it isn't one.
      const swallow = c => {
        c.preventDefault()
        c.stopPropagation()
      }
      addEventListener('click', swallow, { capture: true, once: true })
      setTimeout(() => removeEventListener('click', swallow, { capture: true }), 0)
    }
    const up = () => {
      end()
      if (!on) return
      swallowClick()
      const after = list()
      if (after.some((x, i) => x !== before[i])) onMove(after.map(idOf))
    }
    const cancel = () => {
      end()
      if (!on) return
      for (const x of before) container.insertBefore(x, anchor)
    }
    const escape = e => {
      if (e.key !== 'Escape' || !on) return
      e.preventDefault()
      e.stopImmediatePropagation()
      cancel()
      swallowClick()
    }
    document.addEventListener('pointermove', move)
    document.addEventListener('pointerup', up)
    document.addEventListener('pointercancel', cancel)
    document.addEventListener('keydown', escape, true)
  })

  container.addEventListener('keydown', ev => {
    if (!ev.altKey || ev.ctrlKey || ev.metaKey || S.readOnly) return
    const step = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }[ev.key]
    const el = ev.target.closest?.(items)
    if (!step || !el || el.parentElement !== container || ev.target.closest('input, textarea, select')) return
    ev.preventDefault()
    ev.stopPropagation()
    const all = list()
    const to = all.indexOf(el) + step
    if (to < 0 || to >= all.length) return
    const focused = ev.target
    container.insertBefore(el, step > 0 ? all[to].nextSibling : all[to])
    focused.focus()
    onMove(list().map(idOf))
  })
  return container
}

/** Writes a reorder edit; when it can't be saved, the page goes back to the order kept. */
export async function saveOrder(kind, ids, extra = {}) {
  if ((await write({ kind, ids, ...extra })) === null) render()
}

const within = (r, x, y) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom

/** Near the top or foot of the page while dragging: the page scrolls that way. */
function scrollNear(el, y) {
  const main = el.closest('.main, .sheet-body')
  if (!main) return
  const r = main.getBoundingClientRect()
  if (y < r.top + 48) main.scrollTop -= 16
  else if (y > r.bottom - 48) main.scrollTop += 16
}

// ---- menus ------------------------------------------------------------------------------------

/**
 * The menu holding a row would open on the phone: the right button, the menu key or Shift+F10
 * opens [items]() (menu() items). Nothing while the copy can't be written.
 */
export function withMenu(el, items) {
  el.addEventListener('contextmenu', ev => {
    if (S.readOnly) return
    ev.preventDefault()
    ev.stopPropagation()
    menu({ x: ev.clientX, y: ev.clientY }, items())
  })
  el.addEventListener('keydown', ev => {
    if (S.readOnly || ev.target !== el) return
    if (ev.key === 'ContextMenu' || (ev.shiftKey && ev.key === 'F10')) {
      ev.preventDefault()
      menu(el, items())
    }
  })
  return el
}

/** A ⋯ button opening [items](). */
export function moreButton(items, label = 'More') {
  const b = h('button', { class: 'icon-button', type: 'button', 'aria-label': label, title: label, 'aria-haspopup': 'menu', disabled: !!S.readOnly, on: { click: () => menu(b, items(), { align: 'end' }) } }, icon('more'))
  return b
}

// ---- keys -------------------------------------------------------------------------------------

const handlers = new WeakMap()

/**
 * Keys [page] answers while it is shown and nothing is open over it: [fn](ev, typing) returns true
 * when it took the key. Ahead of the page's own keys (app.js), so N here is a new one of this page's,
 * not a new bill.
 */
export function pageKeys(page, fn) {
  handlers.set(page, fn)
  page.setAttribute('data-keys', '')
  return page
}

// Registered as this module loads, before app.js's own listener.
document.addEventListener('keydown', ev => {
  if (ev.isComposing || anyLayer() || S.editor) return
  const page = document.querySelector('.main [data-keys]')
  const fn = page && handlers.get(page)
  if (fn && fn(ev, typingIn(ev.target))) {
    ev.preventDefault()
    ev.stopImmediatePropagation()
  }
})

/** N, alone: a new one. */
export const isNew = (ev, typing) => !typing && !ev.ctrlKey && !ev.metaKey && !ev.altKey && (ev.key === 'n' || ev.key === 'N')

/** Whether the page has just been opened at [key] (a route), rather than drawn again. */
/** Puts the cursor in a page's first field once it is drawn, unless one already has it. */
export function focusSoon(selector) {
  requestAnimationFrame(() => {
    if (document.activeElement?.matches?.('input, textarea, select')) return
    document.querySelector(selector)?.focus()
  })
}

export const entered = key => document.getElementById('app')?.dataset.view !== key

// ---- pickers ----------------------------------------------------------------------------------

/** "AUD  Australian Dollar" with its flag, from [codes]. Resolves the code, or undefined. */
export function chooseCurrency(codes, selected, title = 'Currency') {
  const list = [...new Set([...codes, selected].filter(Boolean))]
  return chooseDialog({
    title,
    selected,
    options: list.map(code => ({ value: code, label: `${code}  ${currencyName(code)}`, icon: `e:${flag(code)}` }))
  })
}

export const ALL_CURRENCIES = Object.keys(CURRENCIES)

// ---- drawing ----------------------------------------------------------------------------------

const SVG = 'http://www.w3.org/2000/svg'

/** An SVG element with [attrs], for the Net Assets line. */
export function svg(tag, attrs = {}, ...children) {
  const el = document.createElementNS(SVG, tag)
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined) el.setAttribute(k, String(v))
  for (const c of children.flat()) if (c) el.append(c)
  return el
}

/** The grip a draggable row shows on hover. */
export const grip = () => h('span', { class: 'grip', 'aria-hidden': 'true' }, icon('drag', 'icon small'))
