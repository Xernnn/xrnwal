// Archived ledgers on the laptop page (docs/archived.md): the shared case (docs/cases/archived-ledgers.json,
// which the phone and xrnhub run too), copy version 5, Archive and Unarchive, and every place that
// leaves an archived ledger's bills and rules out while balances keep them.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { gridBills, firstBillDay } from '../lib/analysis.js'
import { cannot, duplicatePairs } from '../lib/bulk.js'
import { diffCopies } from '../lib/changes.js'
import { applyEdit, neededVersion, readOnlyReason, usesVersion5, VERSION } from '../lib/doc.js'
import { noteSuggestions } from '../lib/editor.js'
import { EditProblem } from '../lib/edits.js'
import { filterActive, NO_FILTER, reportBills } from '../lib/insights.js'
import { applyQuery, emptyQuery } from '../lib/filter.js'
import { calendarPage, hasBills, homePage } from '../lib/home.js'
import { canArchiveLedger, canDeleteLedger } from '../lib/manage.js'
import { parseIsoDay, parseMonth } from '../lib/periods.js'
import { shownLedger } from '../lib/picks.js'
import { pastDates } from '../lib/planning.js'
import { recordingRules, upcoming } from '../lib/schedule.js'
import { copyProblem } from '../lib/settings.js'
import { subscriptionsOf, TRACKED } from '../lib/subscriptions.js'
import { taxPack } from '../lib/tax.js'
import { ALL_LEDGERS, EXPENSE, Wallet } from '../lib/wallet.js'
import { at, nextDoc, richDoc, sampleDoc } from './sample.mjs'
import { ROOT } from './support.mjs'

const CASE = JSON.parse(readFileSync(join(ROOT, 'docs', 'cases', 'archived-ledgers.json'), 'utf8'))
const E = CASE.expected
const TODAY = parseIsoDay(CASE.today)
const MONTH = parseMonth(CASE.month)
const NOW = { day: TODAY, minutes: 12 * 60 }
const copy = x => JSON.parse(JSON.stringify(x))
const caseDoc = () => copy(CASE.wallet)
const caseWallet = () => new Wallet(caseDoc())
const ids = bills => bills.map(b => b.id).sort((a, b) => a - b)
const figures = bills => {
  let expenseCents = 0
  let incomeCents = 0
  for (const b of bills) {
    const base = Math.round(b.amountCents * b.rate)
    if (b.type === 0) expenseCents += base
    else if (b.type === 1) incomeCents += base
  }
  return { expenseCents, incomeCents, billIds: ids(bills) }
}
const refused = (doc, edit, code) => assert.throws(() => applyEdit(doc, edit), e => e instanceof EditProblem && e.code === code, code)

// ---- the shared case ----

test('the case: Home lists the ledgers in use, and All ledgers counts only theirs', () => {
  const w = caseWallet()
  assert.deepEqual(w.ledgersInUse.map(l => l.id), E.switcher)
  assert.deepEqual(w.archivedLedgers.map(l => l.id), [3])
  const home = homePage(w, { kind: 'month', ym: MONTH }, ALL_LEDGERS, TODAY)
  const all = E.allLedgers
  assert.deepEqual({ expenseCents: home.expense, incomeCents: home.income }, { expenseCents: all.expenseCents, incomeCents: all.incomeCents })
  assert.deepEqual(ids(home.days.flatMap(d => d.bills)), all.billIds)
  const cal = calendarPage(w, MONTH, ALL_LEDGERS, TODAY)
  assert.deepEqual({ expenseCents: cal.expense, incomeCents: cal.income }, { expenseCents: all.expenseCents, incomeCents: all.incomeCents })
  assert.deepEqual(ids([...cal.days.values()].flatMap(d => d.bills)), all.billIds)
  // Reports and the Filter with no ledger picked.
  assert.deepEqual(figures(reportBills(w, NO_FILTER, TODAY)), all)
  assert.deepEqual(figures(w.reportBills(MONTH, TODAY)), all)
  assert.deepEqual(ids(applyQuery(w, emptyQuery())), all.billIds)
  // Analysis, which never counts an archived ledger.
  assert.deepEqual(ids(gridBills(w, emptyQuery(), TODAY)), all.billIds)
})

// The default ledger (docs/default-ledger.md): the case's three wallets, as its rule makes them.
const defaultLedgerCases = () => {
  const mainArchived = caseDoc()
  mainArchived.ledgers.find(l => l.id === 1).archived = true
  const tripFirst = caseDoc()
  tripFirst.ledgers.find(l => l.id === 2).sort = -1
  return { asIs: caseWallet(), onceMainIsArchived: new Wallet(mainArchived), onceTripIsBeforeMain: new Wallet(tripFirst) }
}

test('the case: the default ledger is the first in use by sort, then id', () => {
  const wallets = defaultLedgerCases()
  assert.deepEqual(Object.keys(wallets).sort(), Object.keys(E.defaultLedger).sort())
  for (const [name, w] of Object.entries(wallets)) {
    assert.equal(w.defaultLedger, E.defaultLedger[name], name)
    // Home with nothing picked shows it, and a new bill or rule starts in it.
    assert.equal(shownLedger(w, null), E.defaultLedger[name], name)
    assert.equal(w.newBillLedger(ALL_LEDGERS), E.defaultLedger[name], name)
  }
  // Two ledgers on the same sort: the lower id first.
  const tied = caseDoc()
  tied.ledgers.find(l => l.id === 2).sort = 0
  assert.equal(new Wallet(tied).defaultLedger, 1)
})

test('the case: Home opens counting the default ledger alone, as picked [1] counts', () => {
  const w = caseWallet()
  const opens = E.picked.find(p => p.ledgers.length === 1 && p.ledgers[0] === E.defaultLedger.asIs)
  assert.ok(opens, 'the case gives picked [1]')
  const want = { expenseCents: opens.expenseCents, incomeCents: opens.incomeCents }
  const ledger = shownLedger(w, null)
  const home = homePage(w, { kind: 'month', ym: MONTH }, ledger, TODAY)
  assert.deepEqual({ expenseCents: home.expense, incomeCents: home.income }, want)
  assert.deepEqual(ids(home.days.flatMap(d => d.bills)), opens.billIds)
  const cal = calendarPage(w, MONTH, ledger, TODAY)
  assert.deepEqual({ expenseCents: cal.expense, incomeCents: cal.income }, want)
  // Its search finds the default ledger's bills alone; All ledgers', those of every ledger in use.
  assert.deepEqual(ids(w.search(E.search.query, ledger)), E.search.none.filter(id => w.billById.get(id).ledgerId === ledger))
  assert.deepEqual(ids(w.search(E.search.query, ALL_LEDGERS)), E.search.none)
  // homeLedger, which older phones wrote, is read no more: Trip or the archived Old named there changes nothing.
  for (const homeLedger of [2, 3]) {
    const doc = caseDoc()
    doc.settings = JSON.stringify({ ...JSON.parse(doc.settings), homeLedger, activeLedger: homeLedger })
    assert.equal(shownLedger(new Wallet(doc), null), E.defaultLedger.asIs, `homeLedger ${homeLedger}`)
  }
})

test('the case: Home shows its pick while it is in use, All ledgers as All, else the default ledger', () => {
  const w = caseWallet()
  assert.equal(shownLedger(w, ALL_LEDGERS), ALL_LEDGERS)
  assert.equal(shownLedger(w, 2), 2)
  assert.equal(shownLedger(w, 3), 1, 'an archived ledger')
  assert.equal(shownLedger(w, 99), 1, 'a ledger not there')
  // Trip picked, then archived or deleted on another device: the default ledger.
  assert.equal(shownLedger(new Wallet(applyEdit(caseDoc(), { kind: 'ledger.archive', id: 2, archived: true }).doc), 2), 1)
  assert.equal(shownLedger(new Wallet(applyEdit(caseDoc(), { kind: 'ledger.delete', id: 2 }).doc), 2), 1)
  // Main, the default, picked and then archived: the default it gives way to.
  assert.equal(shownLedger(defaultLedgerCases().onceMainIsArchived, 1), 2)
  // A new bill starts in the ledger Home shows, else the default ledger; never an archived one.
  assert.equal(w.newBillLedger(shownLedger(w, 2)), 2)
  assert.equal(w.newBillLedger(shownLedger(w, ALL_LEDGERS)), 1)
  assert.equal(w.newBillLedger(shownLedger(w, null)), 1)
  assert.equal(w.newBillLedger(3), 1)
  assert.equal(defaultLedgerCases().onceTripIsBeforeMain.newBillLedger(ALL_LEDGERS), 2)
})

test('the case: Reports and Search with ledgers picked count exactly those, archived or not', () => {
  const w = caseWallet()
  for (const p of E.picked) {
    const filter = { ...NO_FILTER, ledgers: p.ledgers }
    assert.ok(filterActive(filter))
    const want = { expenseCents: p.expenseCents, incomeCents: p.incomeCents, billIds: p.billIds }
    assert.deepEqual(figures(reportBills(w, filter, TODAY)), want, `Reports, ${p.ledgers}`)
    assert.deepEqual(figures(w.reportBills(MONTH, TODAY, p.ledgers)), want, `Reports by month, ${p.ledgers}`)
    assert.deepEqual(ids(applyQuery(w, { ...emptyQuery(), ledgers: p.ledgers })), p.billIds, `Filter, ${p.ledgers}`)
  }
  // Analysis leaves the archived ledger out even when a saved view still has it chosen.
  assert.deepEqual(ids(gridBills(w, { ...emptyQuery(), ledgers: [1, 3] }, TODAY)), [101, 105])
})

test('the case: search', () => {
  const w = caseWallet()
  const s = E.search
  assert.deepEqual(ids(w.search(s.query)), s.none)
  assert.deepEqual(ids(applyQuery(w, { ...emptyQuery(), text: s.query })), s.none)
  assert.deepEqual(ids(applyQuery(w, { ...emptyQuery(), text: s.query, ledgers: s.picked.ledgers })), s.picked.billIds)
})

test('the case: budgets count the ledgers in use, in the budget or not', () => {
  const w = caseWallet()
  const total = w.budgets.find(b => b.categoryId === null).amountCents
  assert.equal(w.budget(MONTH, TODAY, total).spentCents, E.budget.totalSpentCents)
  assert.deepEqual(w.categoryBudgets(MONTH, TODAY).map(c => [c.budget.categoryId, c.status.spentCents]), E.budget.byCategory)
  // The archived ledger's bill counted in the budget, were it in use.
  const unarchived = new Wallet(applyEdit(caseDoc(), { kind: 'ledger.archive', id: 3, archived: false }).doc)
  assert.equal(unarchived.budget(MONTH, TODAY, total).spentCents, E.budget.totalSpentCents + 1200)
})

test('the case: only rules in ledgers in use record, and Upcoming lists theirs', () => {
  const w = caseWallet()
  assert.deepEqual(recordingRules(w).map(r => r.id), E.recording)
  const up = upcoming(w, { day: TODAY, minutes: 0 }, ALL_LEDGERS)
  assert.deepEqual(up.bills.map(u => ({ recurringId: u.rule.id, day: u.day })), E.upcoming.map(u => ({ recurringId: u.recurringId, day: parseIsoDay(u.day) })))
  assert.deepEqual(upcoming(w, { day: TODAY, minutes: 0 }, 3).bills, [])
  // Saved with dates gone by, an archived ledger's rule records none of them.
  const old = w.ruleById.get(202)
  assert.equal(pastDates(w, { ...old, startEpochDay: TODAY - 70 }, old, NOW), null)
  assert.notEqual(pastDates(w, { ...w.ruleById.get(201), startEpochDay: TODAY - 70 }, w.ruleById.get(201), NOW), null)
})

test('the case: balances count every bill, whatever its ledger', () => {
  const w = caseWallet()
  assert.deepEqual(w.accounts.map(a => [a.id, w.balance(a)]), E.balances)
  const unarchived = new Wallet(applyEdit(caseDoc(), { kind: 'ledger.archive', id: 3, archived: false }).doc)
  assert.deepEqual(unarchived.accounts.map(a => [a.id, unarchived.balance(a)]), E.balances)
})

test('the case: the last ledger in use can not be archived', () => {
  const doc = caseDoc()
  const w = new Wallet(doc)
  assert.deepEqual(E.canArchive.asIs.map(([id]) => [id, canArchiveLedger(w, id)]), E.canArchive.asIs)
  const { doc: tripGone } = applyEdit(doc, { kind: 'ledger.archive', id: 2, archived: true })
  const after = new Wallet(tripGone)
  assert.deepEqual(E.canArchive.onceTripIsArchived.map(([id]) => [id, canArchiveLedger(after, id)]), E.canArchive.onceTripIsArchived)
  refused(tripGone, { kind: 'ledger.archive', id: 1, archived: true }, 'lastLedgerArchived')
  // Nor deleted while archived ones stay, which would leave a new bill nowhere to start; an archived one can go.
  assert.equal(canDeleteLedger(after, 1), false)
  assert.equal(canDeleteLedger(after, 2), true)
  refused(tripGone, { kind: 'ledger.delete', id: 1 }, 'lastLedger')
})

// ---- copy version 5 ----

test('the page reads version 5 and archiving a ledger makes a copy version 5', () => {
  assert.equal(VERSION, 5)
  const doc = caseDoc()
  assert.equal(readOnlyReason(doc, JSON.stringify(doc)), null)
  assert.equal(copyProblem(doc), null)
  for (const [name, start] of [['version 4', nextDoc(TODAY)], ['version 3', richDoc(TODAY)]]) {
    const before = start.version
    assert.equal(usesVersion5(start), false, name)
    // Opens, takes an edit and keeps its version while nothing needs a newer one.
    const named = applyEdit(start, { kind: 'ledger.save', id: start.ledgers[0].id, name: 'Renamed', cover: 0, currency: 'AUD' }).doc
    assert.equal(named.version, before, name)
    const archived = applyEdit(start, { kind: 'ledger.archive', id: start.ledgers[1].id, archived: true }).doc
    assert.equal(archived.version, 5, name)
    assert.equal(archived.ledgers[1].archived, true)
    assert.equal(neededVersion(archived), 5)
    // The change says so, as the change that made a copy version 4 did.
    assert.equal(diffCopies(start, archived, 1).copyVersion, 5, name)
    // Unarchived again, the copy stays version 5, with the field false: never lowered.
    const back = applyEdit(archived, { kind: 'ledger.archive', id: start.ledgers[1].id, archived: false }).doc
    assert.equal(back.version, 5)
    assert.equal(back.ledgers[1].archived, false)
    assert.equal(diffCopies(archived, back, 1).copyVersion, null)
  }
  // A version 3 copy with version 4's data only becomes version 4.
  const v3 = richDoc(TODAY)
  const tagged = applyEdit(v3, { kind: 'taxKind.save', name: 'Work' })
  assert.equal(tagged.doc.version, 4)
})

test('an edit to a ledger keeps its archived field, and a new one is in use', () => {
  const doc = caseDoc()
  const { doc: renamed } = applyEdit(doc, { kind: 'ledger.save', id: 3, name: 'Older', cover: 1, currency: 'VND' })
  assert.equal(renamed.ledgers.find(l => l.id === 3).archived, true)
  const { doc: made, id } = applyEdit(doc, { kind: 'ledger.save', name: 'New', cover: 0, currency: 'AUD' })
  assert.equal(made.ledgers.find(l => l.id === id).archived, false)
  // Archiving one already archived, or unarchiving one in use, changes nothing.
  assert.deepEqual(applyEdit(doc, { kind: 'ledger.archive', id: 3, archived: true }).doc.ledgers, doc.ledgers)
  assert.deepEqual(applyEdit(doc, { kind: 'ledger.archive', id: 1, archived: false }).doc.ledgers, doc.ledgers)
  // Settings, an older phone's homeLedger among them, are left as they are; Home picked on it shows the default ledger.
  doc.settings = JSON.stringify({ baseCurrency: 'AUD', homeLedger: 2 })
  const { doc: archived } = applyEdit(doc, { kind: 'ledger.archive', id: 2, archived: true })
  assert.equal(archived.settings, doc.settings)
  assert.equal(shownLedger(new Wallet(archived), 2), 1)
})

// ---- bills and rules in an archived ledger ----

const form = fields => ({ type: EXPENSE, categoryId: 1, accountId: 1, toAccountId: null, amountCents: 500, currency: 'AUD', feeCents: 0, note: 'Tea', ledgerId: 1, inBudget: true, photo: null, when: null, tagIds: [], ...fields })

test('a bill never starts in an archived ledger or moves into one, but moves out of one', () => {
  const doc = caseDoc()
  refused(doc, { kind: 'add', form: form({ ledgerId: 3 }) }, 'ledger')
  assert.ok(applyEdit(doc, { kind: 'add', form: form({ ledgerId: 2 }) }).id)
  refused(doc, { kind: 'update', id: 101, changed: { ledgerId: 3 } }, 'ledger')
  // One already in it is changed in place, and moved out.
  const noted = applyEdit(doc, { kind: 'update', id: 103, changed: { note: 'Bun' } }).doc
  assert.equal(noted.bills.find(b => b.id === 103).ledgerId, 3)
  const out = applyEdit(doc, { kind: 'update', id: 103, changed: { ledgerId: 1 } }).doc
  assert.equal(out.bills.find(b => b.id === 103).ledgerId, 1)
  // Bulk: moved out, never in.
  const w = new Wallet(doc)
  assert.equal(cannot(w, null, w.billById.get(101), { ledgerId: 3 }, TODAY), 'ledger')
  assert.equal(cannot(w, null, w.billById.get(103), { ledgerId: 2 }, TODAY), null)
  refused(doc, { kind: 'bills.bulk', ids: [101], change: { ledgerId: 3 } }, 'nothing')
  // Add again today from an archived ledger: the new bill goes where a new bill starts, the ledger
  // Home shows, else the default ledger.
  const againIn = shown => {
    const again = applyEdit(doc, { kind: 'bill.again', id: 103, at: at(TODAY, 600), ...(shown === undefined ? {} : { shown }) })
    return again.doc.bills.find(b => b.id === again.id).ledgerId
  }
  assert.equal(againIn(undefined), 1)
  assert.equal(againIn(ALL_LEDGERS), 1)
  assert.equal(againIn(2), 2)
  assert.equal(againIn(3), 1)
  const same = applyEdit(doc, { kind: 'bill.again', id: 102, at: at(TODAY, 600), shown: 1 })
  assert.equal(same.doc.bills.find(b => b.id === same.id).ledgerId, 2)
})

test('a recurring rule is never made in or moved into an archived ledger, but one there is kept', () => {
  const doc = caseDoc()
  const { id: _, ...rule } = doc.recurring.find(r => r.id === 201)
  refused(doc, { kind: 'recurring.save', rule: { ...rule, ledgerId: 3 }, at: at(TODAY, 600) }, 'ledger')
  refused(doc, { kind: 'recurring.save', id: 201, rule: { ...rule, ledgerId: 3 }, at: at(TODAY, 600) }, 'ledger')
  const { id: __, ...old } = doc.recurring.find(r => r.id === 202)
  const kept = applyEdit(doc, { kind: 'recurring.save', id: 202, rule: { ...old, note: 'Phone' }, at: at(TODAY, 600) }).doc
  assert.equal(kept.recurring.find(r => r.id === 202).ledgerId, 3)
  assert.equal(kept.bills.length, doc.bills.length, 'recording nothing')
  const moved = applyEdit(doc, { kind: 'recurring.save', id: 202, rule: { ...old, ledgerId: 2 }, at: at(TODAY, 600) }).doc
  assert.equal(moved.recurring.find(r => r.id === 202).ledgerId, 2)
})

// ---- the other places ----

/**
 * The case with, in the archived ledger, a Phone plan bill each month for three months, a snack
 * entered twice and both Pho bills given a tax label.
 */
function placesDoc() {
  const doc = caseDoc()
  const bill = (id, day, fields = {}) => ({ ...doc.bills[0], id, ledgerId: 3, atMillis: at(day, 12 * 60, 39600), note: 'Phone plan', amountCents: 2500, taxId: null, ...fields })
  doc.bills.push(bill(301, TODAY - 75), bill(302, TODAY - 45), bill(303, TODAY - 15), bill(304, TODAY - 5, { note: 'Snack', amountCents: 700 }), bill(305, TODAY - 5, { note: 'Snack', amountCents: 700 }))
  doc.subscriptions = [{ id: 1, key: 'phone plan', name: 'Phone plan', categoryId: 1, cadence: 'MONTHLY', status: TRACKED, recurringId: null }]
  doc.taxKinds = [{ id: 1, name: 'Work', sort: 0 }]
  doc.bills.find(b => b.id === 103).taxId = 1
  doc.bills.find(b => b.id === 101).taxId = 1
  return doc
}

test('subscriptions, tax, suggestions, duplicates and Analysis leave an archived ledger out', () => {
  const doc = placesDoc()
  const w = new Wallet(doc)
  // Its bills are all in the archived ledger: still tracked, counted at nothing, as one with no bill is.
  const subs = subscriptionsOf(w, doc, TODAY)
  assert.deepEqual(subs.list.map(s => s.key), [])
  assert.equal(subs.perYear, 0)
  const unarchived = applyEdit(doc, { kind: 'ledger.archive', id: 3, archived: false }).doc
  const inUse = subscriptionsOf(new Wallet(unarchived), unarchived, TODAY)
  assert.deepEqual(inUse.list.map(s => s.key), ['phone plan'])
  assert.equal(inUse.perYear, 2500 * 12)
  // The tax pack.
  const year = TODAY >= parseIsoDay('2026-07-01') ? 2026 : 2025
  const pack = taxPack(w, doc, year)
  assert.deepEqual(pack.labels.flatMap(l => l.bills.map(x => x.bill.id)), [101])
  assert.deepEqual(taxPack(new Wallet(unarchived), unarchived, year).labels.flatMap(l => l.bills.map(x => x.bill.id)).sort(), [101, 103])
  // Notes offered for a category.
  assert.deepEqual(noteSuggestions(w, 1, 'pho'), ['Pho'])
  assert.deepEqual(noteSuggestions(new Wallet(unarchived), 1, 'pho'), ['Pho', 'Phone plan'])
  // Possible duplicates.
  assert.deepEqual(duplicatePairs(w), [])
  assert.equal(duplicatePairs(new Wallet(unarchived)).length, 1)
  // Analysis starts at the first bill in use.
  assert.equal(firstBillDay(w), parseIsoDay('2026-11-01'))
  assert.equal(firstBillDay(new Wallet(unarchived)), TODAY - 75)
  // The months with bills, for the period picker.
  assert.equal(hasBills(w, { kind: 'month', ym: MONTH - 1 }), false)
  assert.equal(hasBills(new Wallet(unarchived), { kind: 'month', ym: MONTH - 1 }), true)
})

test('a lot\'s new bill goes in the ledger Home shows, else the default ledger; one in use', () => {
  const start = nextDoc(TODAY)
  // The phone's own activeLedger is read no more (docs/default-ledger.md).
  start.settings = JSON.stringify({ ...JSON.parse(start.settings), activeLedger: 2, homeLedger: 2 })
  const fund = start.holdings.find(x => x.name === 'Index fund').id
  const lot = { kind: 'lot.save', holdingId: fund, sale: false, epochDay: TODAY - 1, units: '2', cents: 20000, accountId: 2, at: at(TODAY, 600) }
  const ledgerOf = made => made.doc.bills.find(b => b.id === made.doc.lots.find(l => l.id === made.id).billId).ledgerId
  assert.equal(ledgerOf(applyEdit(start, lot)), 1)
  assert.equal(ledgerOf(applyEdit(start, { ...lot, shown: ALL_LEDGERS })), 1)
  assert.equal(ledgerOf(applyEdit(start, { ...lot, shown: 2 })), 2)
  const doc = applyEdit(start, { kind: 'ledger.archive', id: 2, archived: true }).doc
  assert.equal(ledgerOf(applyEdit(doc, { ...lot, shown: 2 })), 1)
})

test('a version 3 or 4 copy with no archived field reads every ledger as in use', () => {
  for (const doc of [sampleDoc(TODAY), nextDoc(TODAY)]) {
    const w = new Wallet(doc)
    assert.equal(w.ledgersInUse.length, w.ledgers.length)
    assert.equal(w.billsInUse.length, w.bills.length)
    assert.equal(w.rulesInUse.length, w.recurring.length)
  }
})
