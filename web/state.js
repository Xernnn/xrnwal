// What every part of the page shares: the copy of the wallet as last read or written, the way to
// change it (write), the laptop's own choices kept in localStorage, and a few hooks app.js fills in
// (render, signedOut, openEditor) so a view can ask for them without importing app.js.

import { commit, makeApi, problemText, ReadOnly, SignedOut } from './lib/api.js'
import { EditProblem, PROBLEMS, readOnlyReason } from './lib/doc.js'
import { today as todayHere } from './lib/periods.js'
import { ALL_LEDGERS, argb, TRANSFER, Wallet } from './lib/wallet.js'
import { toast } from './ui.js'

export const VERSION = '0.2.0'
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
  style.setProperty('--accent', ACCENTS[settings.accent] ?? ACCENTS[0])
  style.setProperty('--expense', argb(settings.expenseColor))
  style.setProperty('--income', argb(settings.incomeColor))
  style.setProperty('--expense-arrow', argb(settings.expenseArrowColor))
  style.setProperty('--income-arrow', argb(settings.incomeArrowColor))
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
 * Does [edit] to the server's copy (lib/api.js's commit, which never writes over a newer copy) and
 * draws the page again. Returns the id the edit made or changed, or null, with the reason shown, when
 * it couldn't be done. [quiet] leaves the page as it is (for a view that draws itself).
 */
// Writes go out one at a time, each on the copy the one before it stored. Sent together, each began
// from the same copy, so all but one were refused and done again, and some ran out of tries or
// landed out of order (items typed quickly into a list).
let queue = Promise.resolve()

export function write(edit, options = {}) {
  S.saving++
  document.body.classList.add('saving')
  const run = queue.then(() => writeNow(edit, options))
  queue = run.catch(() => {})
  return run
}

async function writeNow(edit, { quiet = false } = {}) {
  if (S.readOnly) {
    S.saving--
    if (!S.saving) document.body.classList.remove('saving')
    toast(READ_ONLY[S.readOnly] ?? 'Read only')
    return null
  }
  try {
    const stored = await commit(api, S.copy, edit)
    setCopy(stored)
    if (!quiet) render()
    return stored.id ?? true
  } catch (err) {
    if (err instanceof SignedOut) {
      hooks.signedOut()
    } else if (err instanceof EditProblem) {
      toast(PROBLEMS[err.code] ?? 'Not saved')
    } else if (err instanceof ReadOnly) {
      toast(READ_ONLY[err.message] ?? 'Read only')
    } else {
      toast(problemText(err))
    }
    return null
  } finally {
    S.saving--
    if (!S.saving) document.body.classList.remove('saving')
  }
}

// ---- small shared readings --------------------------------------------------------------------

export const arrows = settings => ({ expense: settings.arrowsReversed ? '↓' : '↑', income: settings.arrowsReversed ? '↑' : '↓' })

export const ledgerCover = ledger => (ledger ? LEDGER_COVERS[ledger.cover] ?? LEDGER_COVERS[0] : '📚')

/** The ledger Home shows: the one picked on this page, else the one the phone last showed. */
export function shownLedger() {
  const w = S.wallet
  const picked = S.ui.home?.ledger ?? null
  if (picked !== null && (picked === ALL_LEDGERS || w.ledgerById.has(picked))) return picked
  return w.homeLedger()
}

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
