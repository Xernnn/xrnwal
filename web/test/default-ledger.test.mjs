// The default ledger on the laptop page (docs/default-ledger.md): which of the page's routes are its
// sections, when the ledger picks go back (another section, or the page hidden more than a minute),
// what Home, the Filter and Reports open on, and when Reports counts as filtered. Figures come from the
// shared case (docs/cases/archived-ledgers.json); the page's views are run in web/e2e/home.e2e.mjs.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { applyQuery, emptyQuery } from '../lib/filter.js'
import { filterChanged, NO_FILTER, openingFilter, reportBills, withBudget } from '../lib/insights.js'
import { parseIsoDay } from '../lib/periods.js'
import { AWAY_MS, defaultLedgers, ledgersOf, PickTimer, sameIds, sectionOf, shownLedger } from '../lib/picks.js'
import { ALL_LEDGERS, Wallet } from '../lib/wallet.js'
import { ROOT } from './support.mjs'

const CASE = JSON.parse(readFileSync(join(ROOT, 'docs', 'cases', 'archived-ledgers.json'), 'utf8'))
const E = CASE.expected
const TODAY = parseIsoDay(CASE.today)
const caseDoc = () => JSON.parse(JSON.stringify(CASE.wallet))
const caseWallet = () => new Wallet(caseDoc())
const ids = bills => bills.map(b => b.id).sort((a, b) => a - b)

/** A route as app.js reads it from the address: #/name/args. */
const sectionAt = hash => {
  const [name = '', ...args] = hash.replace(/^#\/?/, '').split('/').filter(Boolean)
  return sectionOf(name, args)
}

test("the page's sections are the phone's tabs and Analysis; pages over them are none", () => {
  assert.deepEqual(['#/', '#/reports', '#/analysis', '#/accounts', '#/mine'].map(sectionAt), ['home', 'reports', 'analysis', 'accounts', 'mine'])
  // Calendar and Budget, in the side bar too, open over Home on the phone; the Filter and every page
  // below a section's own (a ledger's, an account's, a rule, a checklist, a saved Analysis) open over one.
  for (const hash of ['#/calendar', '#/budget', '#/filter', '#/filter/q=pho', '#/ledgers', '#/ledgers/2', '#/ledgers/new', '#/accounts/1', '#/recurring/201',
    '#/checklists/1', '#/analysis/3', '#/reports/category/0/1', '#/appearance']) {
    assert.equal(sectionAt(hash), null, hash)
  }
})

test('the picks go back when another section is drawn, not for a page over one', () => {
  const timer = new PickTimer(() => 0)
  const walk = hashes => hashes.map(hash => timer.enter(sectionAt(hash)))
  // Loaded on Home: nothing to go back from.
  assert.deepEqual(walk(['#/']), [false])
  // Home drawn again, and pages over it, and back: the pick stays.
  assert.deepEqual(walk(['#/', '#/calendar', '#/budget', '#/filter/q=pho', '#/ledgers/new', '#/recurring/201', '#/']), [false, false, false, false, false, false, false])
  // Reports: it goes back; Reports' own pages and back keep Reports' pick.
  assert.deepEqual(walk(['#/reports', '#/reports/category/0/1', '#/reports']), [true, false, false])
  // From a page over Reports straight to another section, and back to Home.
  assert.deepEqual(walk(['#/filter', '#/accounts', '#/accounts/1', '#/']), [false, true, false, true])
  // Loaded on a page over a section: the first section drawn has nothing to go back from.
  const fresh = new PickTimer(() => 0)
  assert.equal(fresh.enter(sectionAt('#/calendar')), false)
  assert.equal(fresh.enter(sectionAt('#/')), false)
  assert.equal(fresh.enter(sectionAt('#/mine')), true)
})

test('the picks go back when the page is shown after more than a minute hidden', () => {
  let now = 1_000_000
  const timer = new PickTimer(() => now)
  // Shown with no hide before it (the page loaded in the background): nothing.
  assert.equal(timer.show(), false)
  timer.hide()
  now += 5_000
  assert.equal(timer.show(), false, 'a short hide')
  timer.hide()
  now += AWAY_MS
  assert.equal(timer.show(), false, 'a minute exactly')
  timer.hide()
  now += AWAY_MS + 1
  assert.equal(timer.show(), true, 'more than a minute')
  // Hidden twice before it is shown: the first moment counts.
  timer.hide()
  now += 40_000
  timer.hide()
  now += 40_000
  assert.equal(timer.show(), true)
  assert.equal(AWAY_MS, 60_000)
})

test('the Filter starts on the ledger Home shows: the default one, the one picked, or every ledger in use', () => {
  const w = caseWallet()
  const start = pick => ledgersOf(shownLedger(w, pick))
  assert.deepEqual(start(null), [E.defaultLedger.asIs])
  assert.deepEqual(start(2), [2])
  assert.deepEqual(start(ALL_LEDGERS), [])
  assert.deepEqual(start(3), [E.defaultLedger.asIs], 'an archived pick')
  // Its words over that ledger, or over every ledger in use.
  const q = E.search.query
  assert.deepEqual(ids(applyQuery(w, { ...emptyQuery(), text: q, ledgers: start(null) })), [101])
  assert.deepEqual(ids(applyQuery(w, { ...emptyQuery(), text: q, ledgers: start(2) })), [])
  assert.deepEqual(ids(applyQuery(w, { ...emptyQuery(), text: q, ledgers: start(ALL_LEDGERS) })), E.search.none)
  // Home's own search the same.
  assert.deepEqual(ids(w.search(q, shownLedger(w, null))), [101])
  assert.deepEqual(ids(w.search(q, shownLedger(w, 2))), [])
  assert.deepEqual(ids(w.search(q, shownLedger(w, ALL_LEDGERS))), E.search.none)
})

test('Reports opens on the default ledger, counting what picked [1] counts', () => {
  const w = caseWallet()
  const opening = openingFilter(w)
  assert.deepEqual(opening, { tags: [], ledgers: [E.defaultLedger.asIs], accounts: [] })
  const want = E.picked.find(p => sameIds(p.ledgers, [E.defaultLedger.asIs]))
  const bills = reportBills(w, opening, TODAY)
  assert.deepEqual(ids(bills), want.billIds)
  // Clearing every ledger counts every ledger in use, as before.
  assert.deepEqual(ids(reportBills(w, { ...opening, ledgers: [] }, TODAY)), E.allLedgers.billIds)
  // Once Main is archived, Reports opens on Trip.
  const doc = caseDoc()
  doc.ledgers.find(l => l.id === 1).archived = true
  assert.deepEqual(openingFilter(new Wallet(doc)).ledgers, [E.defaultLedger.onceMainIsArchived])
  assert.deepEqual(defaultLedgers(new Wallet({ ...doc, ledgers: [] })), [])
})

test('Reports: Reset has something to undo once the filter is other than it opened; the budget line and Net Assets show for the default ledger or every one', () => {
  const w = caseWallet()
  const f = fields => ({ ...openingFilter(w), ...fields })
  const cases = [
    // [filter, changed (Reset, Filter lit), with the budget line and Net Assets]
    [f({}), false, true],
    [f({ ledgers: [] }), true, true],
    [f({ ledgers: [2] }), true, false],
    [f({ ledgers: [1, 2] }), true, false],
    [f({ ledgers: [2, 1] }), true, false],
    [f({ ledgers: [3] }), true, false],
    [f({ tags: [1] }), true, false],
    [f({ accounts: [1] }), true, false],
    [f({ ledgers: [], accounts: [1] }), true, false],
    [NO_FILTER, true, true]
  ]
  for (const [filter, changed, plain] of cases) {
    assert.equal(filterChanged(filter, w), changed, JSON.stringify(filter))
    assert.equal(withBudget(filter, w), plain, JSON.stringify(filter))
  }
  // With Main archived, Main alone is a pick like any other.
  const doc = caseDoc()
  doc.ledgers.find(l => l.id === 1).archived = true
  const later = new Wallet(doc)
  assert.equal(filterChanged({ ...NO_FILTER, ledgers: [2] }, later), false)
  assert.equal(filterChanged({ ...NO_FILTER, ledgers: [1] }, later), true)
  assert.equal(withBudget({ ...NO_FILTER, ledgers: [1] }, later), false)
})
