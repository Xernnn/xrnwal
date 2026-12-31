// What every part of the page shares: the copy of the wallet as last read or written, the way to
// change it (write), the laptop's own choices kept in localStorage, and a few hooks app.js fills in
// (render, signedOut, openEditor) so a view can ask for them without importing app.js.

import { commit, makeApi, problemText, ReadOnly, SignedOut, unreachable } from './lib/api.js'
import { applyChanges } from './lib/changes.js'
import { EditProblem, hasUnsafeNumber, PROBLEMS, readOnlyReason } from './lib/doc.js'
import { words } from './lib/colour.js'
import { Listener } from './lib/live.js'
import { today as todayHere } from './lib/periods.js'
import { PickTimer, shownLedger as shownFor } from './lib/picks.js'
import { argb, TRANSFER, Wallet } from './lib/wallet.js'
import { toast } from './ui.js'

export const VERSION = '1.0.0'
export const ACCENTS = ['#FFD633', '#4F9DFF', '#4CD08A', '#FF7EB6', '#FF9F45']
export const ACCENT_NAMES = ['Yellow', 'Blue', 'Green', 'Pink', 'Orange']
export const LEDGER_COVERS = ['📒', '⛄', '🌿', '🌸', '🌊', '🌙']

export const api = makeApi()

export const S = {
  copy: null, // {doc, text, version, tag} as last read or written
  wallet: null,
  readOnly: null,
  saving: 0,
  editor: null,
  photos: new Map(), // photo name -> blob: address
  ui: {} // each view's own state, by view: kept while the page is open
}

/** A view's own state, made from [init] the first time it is asked for. */
export function uiOf(name, init = () => ({})) {
  if (!(name in S.ui)) S.ui[name] = init()
  return S.ui[name]
}

export const hooks = {
  render: () => {},
  signedOut: () => {},
  /**
   * heard(changes, {draw}): the copy took other devices' [changes] (null: it was read whole). app.js
   * closes a bill open in the editor that went with them, and with [draw] draws the page again.
   */
  heard: () => {},
  /** reached(true or false): the server is there again, or away. */
  reached: () => {},
  /** openEditor(billId = null, options = {day, fill, template, again}) */
  openEditor: () => {}
}

export const render = () => hooks.render()
export const openEditor = (...a) => hooks.openEditor(...a)
export const today = () => todayHere()
export const go = hash => {
  if (location.hash === hash) render()
  else location.hash = hash
}

// ---- the laptop's own choices -----------------------------------------------------------------

/** A choice kept on this laptop only, never in the wallet: [fallback] until one is made. */
export function local(key, fallback) {
  try {
    const v = localStorage.getItem(`xrnwal.${key}`)
    return v === null ? fallback : JSON.parse(v)
  } catch {
    return fallback
  }
}

export function setLocal(key, value) {
  try {
    if (value === undefined || value === null) localStorage.removeItem(`xrnwal.${key}`)
    else localStorage.setItem(`xrnwal.${key}`, JSON.stringify(value))
  } catch {
    // No storage (a private window): kept until the page reloads.
  }
}

// The eye on Accounts was kept as a bare "true" before 0.2.0, which JSON reads the same.
export const hidden = () => local('hideAmounts', false) === true

/** [text], or **** while the eye hides amounts. */
export const shown = text => (hidden() ? '****' : text)

/** The pages the eye on Accounts covers too, with every amount on them: Home, Calendar and Reports, a category's page included. */
const EYE_PAGES = new Set(['', 'calendar', 'reports'])

/** Whether the page open is one the eye covers, and it hides amounts. */
export const covered = () => hidden() && EYE_PAGES.has(location.hash.replace(/^#\/?/, '').split(/[/?]/)[0])

let cover = { wallet: null, seen: null }

/** The wallet as a page writes amounts with it: its own words for them, or **** on a page the eye covers. */
export function amounts() {
  const w = S.wallet
  if (!w || !covered()) return w
  if (cover.wallet !== w) {
    const stars = () => '****'
    cover = { wallet: w, seen: Object.assign(Object.create(w), { money: stars, signed: stars, plain: stars, signedPlain: stars }) }
  }
  return cover.seen
}

/** Light, Dark, or the system's (null), on this laptop. */
export const themeChoice = () => local('theme', null)

export const dark = () => {
  const t = themeChoice()
  return t === 'dark' || (t !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches)
}

/** The owner's accent and colours from the synced settings, and this laptop's light or dark. */
export function theme(settings = S.wallet?.settings) {
  const root = document.documentElement
  const t = themeChoice()
  if (t === 'dark' || t === 'light') root.dataset.theme = t
  else delete root.dataset.theme
  if (!settings) return
  const style = root.style
  const accent = ACCENTS[settings.accent] ?? ACCENTS[0]
  style.setProperty('--accent', accent)
  style.setProperty('--accent-text', words(accent))
  style.setProperty('--expense', argb(settings.expenseColor))
  style.setProperty('--income', argb(settings.incomeColor))
  style.setProperty('--expense-arrow', argb(settings.expenseArrowColor))
  style.setProperty('--income-arrow', argb(settings.incomeArrowColor))
  // The same as words, which have to read on the page (lib/colour.js).
  style.setProperty('--expense-text', words(settings.expenseColor))
  style.setProperty('--income-text', words(settings.incomeColor))
  style.setProperty('--expense-arrow-text', words(settings.expenseArrowColor))
  style.setProperty('--income-arrow-text', words(settings.incomeArrowColor))
}

// ---- the copy ---------------------------------------------------------------------------------

export function setCopy(copy) {
  S.copy = copy
  S.wallet = copy.doc ? new Wallet(copy.doc) : null
  S.readOnly = copy.doc ? readOnlyReason(copy.doc, copy.text) : 'empty'
  theme()
}

export const READ_ONLY = {
  newer: 'Read only: made by a newer app',
  numbers: 'Read only: numbers too large for this page',
  settings: "Read only: settings this page can't read"
}

/**
 * Does [edit] to the server's copy (lib/api.js's commit, which sends what it changed and takes what
 * other devices changed meanwhile) and draws the page again. Returns the id the edit made or changed,
 * or null, with the reason shown, when it couldn't be done. [quiet] leaves the page as it is (for a
 * view that draws itself).
 */
// Writes go out one at a time, each on the copy the one before it stored. Sent together, each began
// from the same copy, so all but one were refused and done again, and some ran out of tries or
// landed out of order (items typed quickly into a list). What the page hears from other devices
// waits its turn in the same line, so it never lands on a copy a write is still changing.
let queue = Promise.resolve()

function inTurn(job) {
  const run = queue.then(job)
  queue = run.catch(() => {})
  return run
}

export function write(edit, options = {}) {
  S.saving++
  document.body.classList.add('saving')
  // When the owner made it: a change waiting behind others, or done again, keeps its moment.
  const at = Date.now()
  return inTurn(() => writeNow(edit, at, options))
}

async function writeNow(edit, at, { quiet = false } = {}) {
  if (S.readOnly) {
    S.saving--
    if (!S.saving) document.body.classList.remove('saving')
    toast(READ_ONLY[S.readOnly] ?? 'Read only')
    return null
  }
  try {
    const stored = await commit(api, S.copy, edit, { at })
    setCopy(stored)
    if (listener.away) listener.nudge()
    if (stored.others?.length) hooks.heard(stored.others, { draw: false })
    if (stored.gone?.length) toast(PROBLEMS.gone)
    if (!quiet) render()
    return stored.id ?? true
  } catch (err) {
    if (err instanceof SignedOut) {
      hooks.signedOut()
    } else if (err instanceof EditProblem) {
      toast(PROBLEMS[err.code] ?? 'Not saved')
    } else if (err instanceof ReadOnly) {
      toast(READ_ONLY[err.message] ?? 'Read only')
    } else if (unreachable(err)) {
      toast('Not saved. Check the connection.')
      listener.doubt()
    } else {
      toast(`Not saved: ${problemText(err)}`)
    }
    return null
  } finally {
    S.saving--
    if (!S.saving) document.body.classList.remove('saving')
  }
}

// ---- hearing other devices --------------------------------------------------------------------

/**
 * [answer] ({version, tag, changes}), heard from the server after the copy at [version] and [tag]:
 * applied to the copy, in its turn after any write. A copy that has moved on meanwhile (a write
 * stored it, with these changes in it) leaves it unheard; the listener asks again from there. A
 * read-only copy, or changes holding a number this page can't keep exactly, read the copy whole.
 */
export function hear(answer, version, tag, text = '') {
  return inTurn(async () => {
    if (!S.copy || S.copy.version !== String(version) || S.copy.tag !== tag) return
    if (S.readOnly || hasUnsafeNumber(text) || !Array.isArray(answer?.changes)) return rereadNow()
    const doc = applyChanges(S.copy.doc, answer.changes)
    setCopy({ ...S.copy, doc, text: null, version: String(answer.version), tag: answer.tag ?? '', updated: new Date().toISOString() })
    hooks.heard(answer.changes, { draw: true })
  })
}

/** Reads the whole copy again, in its turn: after a 410, or when changes couldn't be applied. */
export const reread = () => inTurn(rereadNow)

async function rereadNow() {
  const copy = await api.state()
  if (S.copy && copy.version === S.copy.version && copy.tag === S.copy.tag) return
  setCopy(copy)
  hooks.heard(null, { draw: true })
}

/** The page's listener (lib/live.js): started once a copy is read, stopped when signed out. */
export const listener = new Listener({
  api,
  position: () => (S.copy ? { version: S.copy.version, tag: S.copy.tag } : null),
  hear,
  reread,
  signedOut: () => hooks.signedOut(),
  reached: on => hooks.reached(on),
  visible: () => !document.hidden
})

// ---- small shared readings --------------------------------------------------------------------

export const arrows = settings => ({ expense: settings.arrowsReversed ? '↓' : '↑', income: settings.arrowsReversed ? '↑' : '↓' })

export const ledgerCover = ledger => (ledger ? LEDGER_COVERS[ledger.cover] ?? LEDGER_COVERS[0] : '📚')

/**
 * The ledger Home shows: the one picked on this page for the moment, else the default ledger, as also
 * when the one picked was archived or deleted since (docs/default-ledger.md).
 */
export function shownLedger() {
  return shownFor(S.wallet, S.ui.home?.ledger ?? null)
}

// ---- the ledger picks going back --------------------------------------------------------------

// Home's, Reports' and the Filter's ledger picks (lib/picks.js): each view says how its own goes back.
const backs = []

/** [back] puts a view's ledger pick back to the default ledger, when the picks go back. */
export const onPicksBack = back => backs.push(back)

/** Every ledger pick back to the default ledger: another section opened, or the page opened anew. */
export function picksBack() {
  for (const back of backs) back()
}

const turns = []

/** [turn](before, now) moves what a view shows for the day along with it, when a day turns over with the page open. */
export const onNewDay = turn => turns.push(turn)

/** The day went from [before] to [now]: the months and years that held it follow (periods.js following). */
export function dayTurned(before, now) {
  for (const turn of turns) turn(before, now)
}

/** When the picks go back: app.js tells it each section drawn, and the page hidden and shown. */
export const pickTimer = new PickTimer()

/** Whether the page can't be written, with the reason shown when it can't. */
export function readOnlyNow() {
  if (!S.readOnly) return false
  toast(READ_ONLY[S.readOnly] ?? 'Read only')
  return true
}

/**
 * After a new expense or income on an account, that account starts the next new bill
 * (Settings.recorded). Kept on this laptop, as the phone keeps its own: the copy carries none.
 */
export function recorded(bill) {
  if (bill.type !== TRANSFER && bill.accountId !== null && bill.accountId !== undefined) setLocal('lastAccountId', bill.accountId)
}

/** The account and currency a new bill starts on: this laptop's last, else as the phone works it out. */
export function billStart() {
  const w = S.wallet
  const last = local('lastAccountId', null)
  const a = last === null ? null : w.accountById.get(last)
  if (a && !a.archived) return { accountId: a.id, currency: a.currency }
  return w.billStart()
}
