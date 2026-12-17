// The ledger picks (docs/default-ledger.md): Home, Reports and the Filter open on the default ledger,
// and picking another, or All ledgers, is a filter for the moment, not a setting. A pick is kept in
// the page's memory only, never in localStorage or the copy, and goes back to the default ledger when
// another of the page's sections is opened, when the page is loaded, and when it is shown again after
// more than a minute hidden. Pages opened over a section (a bill, Calendar, Budget, the Filter, a
// ledger's page, any page below a section's own) keep it, so going back finds the section as it was.
// Pure: state.js and app.js wire it to the page.

import { ALL_LEDGERS } from './wallet.js'

/** How long the page may be hidden and keep its picks: the minute the phone's app lock waits. */
export const AWAY_MS = 60_000

/**
 * The page's sections, by route (app.js's #/name): the phone's Home, Reports, Accounts and Mine tabs,
 * and Analysis, the laptop's own. Calendar and Budget, in the side bar too, are pages the phone opens
 * over Home, and keep the pick as it does.
 */
const SECTIONS = { '': 'home', reports: 'reports', analysis: 'analysis', accounts: 'accounts', mine: 'mine' }

/** The section the route [name] with [args] is the page of, or null for a page opened over one. */
export const sectionOf = (name, args = []) => (args.length ? null : SECTIONS[name] ?? null)

/**
 * Says when the picks go back: [enter] for each route drawn, [hide] and [show] as the page goes out
 * of sight and comes back. [now] is the clock, in milliseconds.
 */
export class PickTimer {
  constructor(now = () => Date.now()) {
    this.now = now
    this.section = null
    this.hiddenAt = null
  }

  /** The route's section ([sectionOf]) drawn: true when it is another than the one before. */
  enter(section) {
    if (section === null) return false
    const before = this.section
    this.section = section
    return before !== null && before !== section
  }

  hide() {
    if (this.hiddenAt === null) this.hiddenAt = this.now()
  }

  /** Shown again: true after more than [AWAY_MS] hidden, the page opened anew. */
  show() {
    const since = this.hiddenAt
    this.hiddenAt = null
    return since !== null && this.now() - since > AWAY_MS
  }
}

/**
 * The ledger Home shows for its pick [picked] (null: none): All ledgers, or the ledger picked while it
 * is in use, else the default ledger (one archived or deleted since is no longer there to show).
 */
export function shownLedger(wallet, picked) {
  if (picked === ALL_LEDGERS) return ALL_LEDGERS
  if (picked !== null && picked !== undefined && wallet.ledgerInUse(picked)) return picked
  return wallet.defaultLedger
}

/** The ledger [id] as a filter's ledgers: none, every ledger in use, for All ledgers. */
export const ledgersOf = id => (id === ALL_LEDGERS ? [] : [id])

/** The ledgers Reports opens with: the default ledger (none in a wallet with no ledger in use). */
export const defaultLedgers = wallet => ledgersOf(wallet.defaultLedger)

/** Whether two lists of ids hold the same ids. */
export const sameIds = (a = [], b = []) => a.length === b.length && a.every(id => b.includes(id))
