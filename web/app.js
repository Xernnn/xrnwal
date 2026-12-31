// The laptop page: the wallet the phone syncs, read from the home server and changed a row at a
// time. The figures come from lib/, worked out as the phone works them; the writes go through
// state.js's write and lib/api.js's commit, which sends only what changed; while the page is open it
// hears of other devices' changes as they are made (lib/live.js). Each page is a view module
// (views/), routed by the address's #/name/args; this file is the frame around them.

import { anyLayer, closeLayers, layerKey, typingIn } from './components.js'
import { closeEditor, editorDirty, leaveFor, openEditor, setAside, takeUp } from './editor.js'
import { LockedOut, SignedOut } from './lib/api.js'
import { removesRow } from './lib/changes.js'
import { PROBLEMS } from './lib/doc.js'
import { sectionOf } from './lib/picks.js'
import { ensureHoldingRates, updateRates } from './rates.js'
import { api, dayTurned, hooks, listener, openEditor as openViaHook, pickTimer, picksBack, READ_ONLY, S, setCopy, theme, today, VERSION } from './state.js'
import { h, icon, toast } from './ui.js'
import * as accounts from './views/accounts.js'
import * as analysis from './views/analysis.js'
import * as budget from './views/budget.js'
import * as calendar from './views/calendar.js'
import * as categories from './views/categories.js'
import * as checklists from './views/checklists.js'
import * as currencies from './views/currencies.js'
import * as data from './views/data.js'
import * as filter from './views/filter.js'
import * as guide from './views/guide.js'
import * as holdings from './views/holdings.js'
import * as home from './views/home.js'
import * as ledgers from './views/ledgers.js'
import * as mine from './views/mine.js'
import * as people from './views/people.js'
import * as recurring from './views/recurring.js'
import * as reminders from './views/reminders.js'
import * as reports from './views/reports.js'
import * as savings from './views/savings.js'
import * as settings from './views/settings.js'
import * as shops from './views/shops.js'
import * as subscriptions from './views/subscriptions.js'
import * as tags from './views/tags.js'
import * as templates from './views/templates.js'
import * as tax from './views/tax.js'

const ROUTES = {}
for (const m of [home, calendar, reports, analysis, accounts, people, budget, mine, savings, recurring, ledgers, categories, tags, templates, checklists, settings, currencies, data, reminders, filter, shops, tax, subscriptions, holdings, guide]) {
  for (const [name, def] of Object.entries(m.routes)) {
    if (name in ROUTES) throw new Error(`route ${name} twice`)
    ROUTES[name] = def
  }
}

const NAV = [
  ['home', 'Home', '#/'],
  ['calendar', 'Calendar', '#/calendar'],
  ['reports', 'Reports', '#/reports'],
  ['analysis', 'Analysis', '#/analysis'],
  ['accounts', 'Accounts', '#/accounts'],
  ['budget', 'Budget', '#/budget'],
  ['mine', 'Mine', '#/mine']
]

const root = document.getElementById('app')

/** A bill being typed when the login ran out, kept until the owner has signed in again. */
let setBy = null

hooks.render = render
hooks.signedOut = () => {
  listener.stop()
  setBy = setAside() ?? setBy
  closeLayers()
  signInView()
}
hooks.heard = heard
hooks.reached = on => {
  const line = document.querySelector('.offline')
  if (line) line.hidden = on
}
// A lot's transfer opens its lot on the holding's page, not the bill editor (views/holdings.js).
hooks.openEditor = (id, ...rest) => (holdings.openLotOf(id) ? undefined : openEditor(id, ...rest))

// ---- start, sign-in ---------------------------------------------------------------------------

async function start() {
  theme()
  let copy
  try {
    copy = await api.state()
  } catch (e) {
    if (e instanceof SignedOut) return signInView()
    if (e instanceof LockedOut) return gate('Too many wrong passwords')
    return gate("Can't reach the server", true)
  }
  setCopy(copy)
  listener.start()
  if (!S.wallet) return gate('Nothing synced yet', true, true)
  render()
  if (setBy) {
    const bill = setBy
    setBy = null
    takeUp(bill)
  }
  // Today's exchange rates, when the phone hasn't put them in the copy for a day, and the days the
  // holdings' figures are valued at (rates.js).
  updateRates()
  ensureHoldingRates()
}

const tile = size => h('img', { class: 'tile', src: '/xrnwal/icon.svg', width: size, height: size, alt: 'xrnwal' })

function gate(text, retry = false, signOut = false) {
  root.dataset.view = 'gate'
  root.replaceChildren(h('div', { class: 'gate' }, h('div', { class: 'gate-box' }, tile(72), h('div', { class: 'line', text }),
    retry ? h('button', { class: 'solid', type: 'button', text: 'Try again', on: { click: start } }) : null,
    signOut ? h('button', { class: 'text-button', type: 'button', text: 'Sign out', on: { click: signOutNow } }) : null)))
}

function signInView() {
  root.dataset.view = 'signin'
  const name = h('input', { name: 'username', autocomplete: 'username', placeholder: 'Name', 'aria-label': 'Name', required: true })
  const pass = h('input', { name: 'password', type: 'password', autocomplete: 'current-password', placeholder: 'Password', 'aria-label': 'Password', required: true })
  const message = h('div', { class: 'message', role: 'alert' })
  const button = h('button', { class: 'solid', type: 'submit', text: 'Sign in' })
  const form = h('form', { class: 'signin', on: { submit: async e => {
    e.preventDefault()
    button.disabled = true
    message.textContent = ''
    try {
      await api.signIn(name.value.trim(), pass.value)
      pass.value = ''
      return start()
    } catch (err) {
      message.textContent = err instanceof SignedOut ? 'Wrong name or password' : err instanceof LockedOut ? 'Too many wrong passwords' : "Can't reach the server"
    }
    button.disabled = false
  } } }, tile(72), name, pass, button, message)
  root.replaceChildren(h('div', { class: 'gate' }, form))
  name.focus()
}

async function signOutNow() {
  listener.stop()
  closeEditor()
  closeLayers()
  await api.signOut()
  S.copy = null
  S.wallet = null
  signInView()
}

// ---- the frame --------------------------------------------------------------------------------

function route() {
  const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent)
  const name = parts[0] ?? ''
  if (name in ROUTES) return { name, args: parts.slice(1), def: ROUTES[name] }
  return { name: '', args: [], def: ROUTES[''] }
}

/**
 * A link to one bill, #/bill/<id> (the laptop's search opens these): Home with that bill open, as a
 * click on it opens it. The address becomes Home's, so closing the bill leaves Home showing.
 */
function billAsked() {
  const m = /^#\/bill\/(\d{1,15})$/.exec(location.hash)
  if (!m) return null
  history.replaceState(null, '', '#/')
  return Number(m[1])
}

/** The address of the page drawn, to go back to while the editor asks about its bill. */
let drawnAt = location.href

function render() {
  if (!S.wallet) return
  const asked = billAsked()
  drawnAt = location.href
  const r = route()
  // Another section: Home's, Reports' and the Filter's ledger picks go back to the default ledger.
  if (pickTimer.enter(sectionOf(r.name, r.args))) picksBack()
  const nav = ([id, label, hash]) => h('a', { class: `nav-item${r.def.nav === id ? ' on' : ''}`, href: hash, 'aria-label': label, title: label, 'aria-current': r.def.nav === id ? 'page' : null }, icon(id), h('span', { class: 'nav-label', text: label }))
  const side = h('nav', { class: 'side' },
    h('div', { class: 'side-tile' }, tile(40)),
    NAV.map(nav),
    h('button', { class: 'add-bill', type: 'button', 'aria-label': 'Add bill', title: 'Add bill (N)', disabled: !!S.readOnly, on: { click: () => openViaHook() } }, icon('plus')),
    h('div', { class: 'side-foot' },
      h('div', { class: 'offline', role: 'status', hidden: !listener.away }, icon('cloudoff', 'icon small'), 'Offline'),
      h('button', { class: 'icon-button', type: 'button', 'aria-label': 'Sign out', title: 'Sign out', on: { click: signOutNow } }, icon('signout')),
      h('div', { class: 'version', text: VERSION })))
  let page
  try {
    page = r.def.view(r.args)
  } catch (err) {
    console.error(err)
    page = h('div', { class: 'panel empty', text: 'This page could not be shown' })
  }
  const banner = S.readOnly ? h('div', { class: 'banner', role: 'status', text: READ_ONLY[S.readOnly] ?? 'Read only' }) : null
  const main = document.querySelector('.main')
  const scroll = main?.scrollTop ?? 0
  const key = r.name + '/' + r.args.join('/')
  const sameView = root.dataset.view === key
  // A field being typed in keeps the keyboard when the page is drawn again: by data-focus, or Home's search.
  const focused = document.activeElement
  const focusKey = focused?.dataset?.focus ?? (focused?.classList?.contains('search-input') ? 'search' : null)
  const caret = focusKey && typeof focused.selectionStart === 'number' ? [focused.selectionStart, focused.selectionEnd] : null
  root.dataset.view = key
  document.title = `${r.def.title} · xrnwal`
  root.replaceChildren(h('div', { class: 'shell' }, side, h('main', { class: 'main' }, banner, page)))
  if (sameView) document.querySelector('.main').scrollTop = scroll
  if (focusKey) {
    const again = focusKey === 'search' ? document.querySelector('.search-input') : document.querySelector(`[data-focus="${CSS.escape(focusKey)}"]`)
    if (again) {
      again.focus()
      if (caret && typeof again.setSelectionRange === 'function') {
        try {
          again.setSelectionRange(...caret)
        } catch {
          // Not a field with a caret.
        }
      }
    }
  }
  if (asked !== null) {
    if (S.wallet.billById.has(asked)) openEditor(asked)
    else toast('This was deleted on another device')
  }
}

// ---- keys -------------------------------------------------------------------------------------

document.addEventListener('keydown', ev => {
  if (ev.isComposing) return
  if (layerKey(ev)) return
  if (ev.ctrlKey || ev.metaKey || ev.altKey) return
  if (typingIn(ev.target)) {
    if (ev.key === 'Escape') ev.target.blur()
    return
  }
  if ((ev.key === 'n' || ev.key === 'N') && S.wallet) {
    ev.preventDefault()
    openViaHook()
  } else if (ev.key === '/' && S.wallet) {
    ev.preventDefault()
    if (!home.focusSearch()) {
      location.hash = '#/'
      requestAnimationFrame(() => home.focusSearch())
    }
  }
})

// Unsaved work: the window holding this page asks before it closes or moves on.
addEventListener('beforeunload', ev => {
  if (S.saving || editorDirty() || setBy) {
    ev.preventDefault()
    ev.returnValue = ''
  }
})

addEventListener('hashchange', () => {
  if (editorDirty()) {
    // Back, or a page opened from outside, under a bill not saved: the address goes back to the page
    // still showing, and the editor asks before it moves on.
    const to = location.hash
    history.pushState(null, '', drawnAt)
    leaveFor(to)
    return
  }
  closeEditor()
  closeLayers()
  render()
})

// A file dropped where nothing takes it would open in place of the page (the editor and Import take
// theirs and say so first): refused here, after every drop zone has had its turn.
const carriesFiles = ev => [...(ev.dataTransfer?.types ?? [])].includes('Files')
document.addEventListener('dragover', ev => {
  if (ev.defaultPrevented || !carriesFiles(ev)) return
  ev.preventDefault()
  ev.dataTransfer.dropEffect = 'none'
})
document.addEventListener('drop', ev => {
  if (!ev.defaultPrevented && carriesFiles(ev)) ev.preventDefault()
})

matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => render())

// ---- keeping up with the phone ----------------------------------------------------------------
//
// What other devices change comes to the copy as it is made (state.js's listener), and the page is
// drawn again on it, keeping what the owner is doing: the editor keeps its form (a save sends only
// the fields changed in it, so a change made elsewhere to the others stands), a scrolled page its
// place, picked bills those still there, and a field the keyboard is in its words. A bill open in
// the editor that was deleted elsewhere is closed, saying so. While a button is held (a drag), words
// are being composed, or the keyboard is in a field the page can't put back as it was, the drawing
// waits until that is over.

let heldDown = false
let composing = false
let owed = false

function heard(changes, { draw = true } = {}) {
  const e = S.editor
  if (e?.existing && !S.wallet?.billById.has(e.existing.id) && (changes === null || removesRow(changes, 'bills', e.existing.id))) {
    closeEditor()
    toast(PROBLEMS.gone)
  }
  if (draw) redraw()
}

/** A field the keyboard is in that a drawing would empty: one the views don't put back (data-focus, Home's search). */
function fieldAtRisk() {
  const el = document.activeElement
  return !!el && root.contains(el) && typingIn(el) && !el.dataset?.focus && !el.classList.contains('search-input')
}

function redraw() {
  if (heldDown || composing || fieldAtRisk()) {
    owed = true
    return
  }
  owed = false
  if (S.wallet) render()
}

// Once the button, the words or the field are let go: after the click they make has been taken.
const settle = () => setTimeout(() => {
  if (owed) redraw()
})
const letGo = () => {
  if (!heldDown) return
  heldDown = false
  settle()
}
document.addEventListener('pointerdown', () => (heldDown = true), true)
for (const type of ['pointerup', 'pointercancel']) document.addEventListener(type, letGo, true)
// A button let go outside the window sends no pointerup here: the next move with none held says so.
document.addEventListener('pointermove', ev => {
  if (heldDown && ev.buttons === 0) letGo()
}, true)
addEventListener('blur', letGo)
document.addEventListener('compositionstart', () => (composing = true), true)
document.addEventListener('compositionend', () => {
  composing = false
  settle()
}, true)
document.addEventListener('focusout', settle, true)

// Hidden, the page doesn't ask; shown or back online, it asks at once and catches up. Shown after
// more than a minute hidden, it is opened anew: the ledger picks go back to the default ledger.
document.addEventListener('visibilitychange', () => {
  listener.nudge()
  if (document.hidden) {
    pickTimer.hide()
  } else if (pickTimer.show()) {
    picksBack()
    redraw()
  }
  newDay()
})
addEventListener('online', () => listener.nudge())
addEventListener('offline', () => listener.doubt())

// A day turning over while the page is open moves Today with it, and the month and year that held it.
// Not under a bill being typed or an open dialog: once they are closed.
let shownDay = today()
function newDay() {
  const now = today()
  if (now === shownDay || document.hidden || !S.wallet || S.editor || anyLayer()) return
  dayTurned(shownDay, now)
  shownDay = now
  render()
  updateRates()
  ensureHoldingRates()
}
setInterval(newDay, 60_000)

start()
