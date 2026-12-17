// Copy version 4 (docs/next.md, "New data") on the laptop page: the page reads and writes such a copy,
// refuses one newer, checks its new rows as the phone's BackupReader does, keeps people out of the
// accounts, and keeps a bill's parts and shares with it. nextDoc is the made-up wallet the pages that
// read the new tables test against.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readBills, writeCsv } from '../lib/csv.js'
import { applyEdit, readOnlyReason, usesVersion4, VERSION, VERSION_4_LISTS } from '../lib/doc.js'
import { EditProblem } from '../lib/edits.js'
import { dayOf } from '../lib/periods.js'
import { copyProblem } from '../lib/settings.js'
import { DEFAULT_SETTINGS, PERSON, Wallet } from '../lib/wallet.js'
import { at, isNewId, nextDoc, richDoc, sampleDoc } from './sample.mjs'

const TODAY = dayOf(2026, 12, 17)
const NOW = Date.UTC(2026, 11, 17, 3, 0)
const run = (doc, edit) => applyEdit(doc, edit, NOW)

test('the page reads and writes a version 4 copy, and refuses one newer than version 5', () => {
  assert.equal(VERSION, 5)
  const doc = nextDoc(TODAY)
  assert.equal(readOnlyReason(doc, JSON.stringify(doc)), null)
  assert.equal(copyProblem(doc), null)
  assert.equal(readOnlyReason({ ...doc, version: 6 }, ''), 'newer')
  assert.equal(copyProblem({ ...doc, version: 6 }), 'This copy was made by a newer version of the app')
  // An edit keeps every new table as it came.
  const { doc: out } = run(doc, { kind: 'update', id: 5, changed: { note: 'Lunch' } })
  for (const key of VERSION_4_LISTS) assert.deepEqual(out[key], doc[key], key)
  assert.equal(out.version, 4)
})

test('a version 4 copy with rows the phone could not work with is refused, as its BackupReader refuses it', () => {
  const bad = (change, text) => {
    const doc = nextDoc(TODAY)
    change(doc)
    assert.equal(copyProblem(doc), text)
  }
  bad(d => (d.holdings[0].kind = 6), 'This copy has a holding of a kind this app does not have')
  bad(d => (d.holdings[0].kind = -1), 'This copy has a holding of a kind this app does not have')
  for (const units of ['1e5', '', '2.', 'ten', 12]) bad(d => (d.lots[0].units = units), 'This copy has a holding bought in units or on a day this app cannot read')
  bad(d => (d.lots[0].epochDay = 1e12), 'This copy has a holding bought in units or on a day this app cannot read')
  bad(d => (d.valuations[0].epochDay = -1e12), 'This copy has a holding valued on no date the calendar has')
  bad(d => (d.prices[0].price = 0), 'This copy has a price that is not a positive number')
  bad(d => (d.prices[0].price = -3), 'This copy has a price that is not a positive number')
  bad(d => (d.subscriptions[0].cadence = 'DAILY'), 'This copy has a subscription this app cannot read')
  bad(d => (d.subscriptions[0].status = 2), 'This copy has a subscription this app cannot read')
  const setting = (s, text) => bad(d => (d.settings = JSON.stringify({ ...JSON.parse(d.settings), ...s })), text)
  setting({ fyStartMonth: 0 }, "This copy's settings are out of range")
  setting({ fyStartMonth: 13 }, "This copy's settings are out of range")
  setting({ ratesManual: 'usd' }, "This copy's settings are out of range")
  setting({ ratesManual: 'USD,,VND' }, "This copy's settings are out of range")
  // Sold units, a part or share whose bill isn't there, and a copy from before version 4 all read.
  bad(d => (d.lots[0].units = '-0.5'), null)
  bad(d => (d.billParts[0].billId = 999), null)
  bad(d => (d.billShares[0].billId = 999), null)
  assert.equal(copyProblem(richDoc(TODAY)), null)
})

test('the new settings start as the phone has them, and the page may change them in their ranges', () => {
  assert.equal(DEFAULT_SETTINGS.fyStartMonth, 7)
  assert.equal(DEFAULT_SETTINGS.ratesAuto, true)
  assert.equal(DEFAULT_SETTINGS.ratesManual, '')
  const w = new Wallet(sampleDoc(TODAY))
  assert.deepEqual([w.settings.fyStartMonth, w.settings.ratesAuto, w.settings.ratesManual], [7, true, ''])
  const doc = nextDoc(TODAY)
  const out = run(doc, { kind: 'settings', changed: { fyStartMonth: 1, ratesAuto: false, ratesManual: 'USD,VND' } }).doc
  const s = JSON.parse(out.settings)
  assert.deepEqual([s.fyStartMonth, s.ratesAuto, s.ratesManual], [1, false, 'USD,VND'])
  assert.equal(JSON.parse(run(doc, { kind: 'settings', changed: { ratesManual: '' } }).doc.settings).ratesManual, '')
  for (const changed of [{ fyStartMonth: 0 }, { fyStartMonth: 13 }, { fyStartMonth: 7.5 }, { ratesAuto: 'yes' }, { ratesManual: 'usd' }, { ratesManual: 'USD,' }, { ratesManual: 3 }]) {
    assert.throws(() => run(doc, { kind: 'settings', changed }), e => e instanceof EditProblem && e.code === 'setting', JSON.stringify(changed))
  }
})

test('people are kept out of the accounts you pay from, and count in net assets as what they owe', () => {
  const doc = nextDoc(TODAY)
  const w = new Wallet(doc)
  assert.deepEqual(w.people.map(p => p.name), ['Sam', 'Riley'])
  assert.ok(w.accounts.every(a => a.kind !== PERSON))
  assert.ok(w.people.every(p => !w.accountById.has(p.id)))
  // Net assets are the accounts' and the people's: Sam owes $20 (an asset), you owe Riley $15 (a debt).
  const without = structuredClone(doc)
  without.accounts = without.accounts.filter(a => a.kind !== PERSON)
  const alone = new Wallet(without).netAssets()
  assert.deepEqual(w.netAssets(), { assets: alone.assets + 2000, debts: alone.debts - 1500, net: alone.net + 500 })
  // The people have their own group on Accounts.
  assert.deepEqual(w.accountGroups().find(([title]) => title === 'People')[1].map(p => p.name), ['Sam', 'Riley'])
  // A file's row naming a person is that person, as Export writes a bill a person paid; never a new account.
  const file = writeCsv([
    ['Date', 'Time', 'Type', 'Category', 'Subcategory', 'Amount', 'Currency', 'Rate', 'Account', 'To Account', 'Fee', 'Ledger', 'Tags', 'Note', 'In Budget'],
    ['2026-12-10', '10:00:00', 'Expense', 'Food', '', '7.20', 'AUD', '', 'Sam', '', '', 'Daily', '', 'Bun', 'Yes']
  ])
  const { doc: imported } = run(doc, { kind: 'import.rows', rows: readBills(file, 'AUD').rows })
  const added = imported.bills.at(-1)
  assert.equal(added.accountId, w.people[0].id)
  assert.equal(imported.accounts.length, doc.accounts.length)
})

test("deleting a bill takes its parts and shares, and Undo puts them back", () => {
  const doc = nextDoc(TODAY)
  const groceries = doc.bills.find(b => b.note === 'Groceries')
  const parts = doc.billParts.filter(p => p.billId === groceries.id)
  const shares = doc.billShares.filter(s => s.billId === groceries.id)
  assert.ok(parts.length === 2 && shares.length === 1)
  const { doc: gone } = run(doc, { kind: 'delete', id: groceries.id })
  assert.ok(!gone.billParts.some(p => p.billId === groceries.id))
  assert.ok(!gone.billShares.some(s => s.billId === groceries.id))
  assert.equal(gone.billParts.length, doc.billParts.length - 2)
  const back = run(gone, { kind: 'restore', row: groceries, tagIds: [], parts, shares }).doc
  assert.deepEqual(back, doc)
  // A copy from before version 4 gets no lists it didn't have.
  const older = sampleDoc(TODAY)
  const { doc: plain } = run(older, { kind: 'delete', id: 5 })
  assert.ok(!('billParts' in plain) && !('billShares' in plain))
})

test("a deleted ledger takes its bills' parts and shares", () => {
  const doc = nextDoc(TODAY)
  const groceries = doc.bills.find(b => b.note === 'Groceries')
  groceries.ledgerId = 2
  const { doc: out } = run(doc, { kind: 'ledger.delete', id: 2 })
  assert.ok(!out.bills.some(b => b.id === groceries.id))
  assert.ok(!out.billParts.some(p => p.billId === groceries.id))
  assert.ok(!out.billShares.some(s => s.billId === groceries.id))
  assert.equal(out.billParts.length, 2, "the supermarket's stay")
})

test('a copy marked 3 that comes to hold what only version 4 has is marked 4, so an older phone refuses it', () => {
  const older = richDoc(TODAY)
  assert.equal(older.version, 3)
  assert.equal(usesVersion4(older), false)
  // An edit of version 3's kind leaves it 3, which every phone reads.
  assert.equal(run(older, { kind: 'update', id: 5, changed: { note: 'x' } }).doc.version, 3)
  // A version 4 setting, a person, a tax label, a row of a new list: each makes it 4.
  assert.equal(run(older, { kind: 'settings', changed: { fyStartMonth: 1 } }).doc.version, 4)
  const person = structuredClone(older)
  person.accounts.push({ id: 2 ** 40, name: 'Sam', kind: PERSON, currency: 'AUD', openingCents: 0 })
  assert.equal(run(person, { kind: 'update', id: 5, changed: { note: 'x' } }).doc.version, 4)
  const labelled = structuredClone(older)
  labelled.bills[0].taxId = 2 ** 40
  assert.equal(run(labelled, { kind: 'update', id: 5, changed: { note: 'x' } }).doc.version, 4)
  const listed = structuredClone(older)
  listed.views = [{ id: 2 ** 40, name: 'v', spec: '{}', sort: 0 }]
  assert.equal(run(listed, { kind: 'update', id: 5, changed: { note: 'x' } }).doc.version, 4)
  // Empty lists alone are nothing a phone would drop.
  const empty = structuredClone(older)
  for (const key of VERSION_4_LISTS) empty[key] = []
  assert.equal(usesVersion4(empty), false)
})

test('nextDoc fills every new table sensibly, with ids by the new rule', () => {
  const doc = nextDoc(TODAY)
  assert.equal(doc.version, 4)
  for (const key of VERSION_4_LISTS) assert.ok(doc[key].length > 0, key)
  assert.deepEqual(nextDoc(TODAY), doc, 'the same every time for a day')
  const byId = new Map(doc.bills.map(b => [b.id, b]))
  const people = new Set(doc.accounts.filter(a => a.kind === PERSON).map(a => a.id))
  assert.equal(people.size, 2)
  // Each split bill's parts add up to it, and its category is its largest part.
  const split = Map.groupBy(doc.billParts, p => p.billId)
  for (const [billId, parts] of split) {
    const b = byId.get(billId)
    assert.equal(parts.reduce((s, p) => s + p.amountCents, 0), b.amountCents)
    assert.equal(b.categoryId, parts.reduce((m, p) => (p.amountCents > m.amountCents ? p : m)).categoryId)
  }
  // Shares go to people, on expenses paid from your own accounts, and leave you a part.
  for (const [billId, shares] of Map.groupBy(doc.billShares, s => s.billId)) {
    const b = byId.get(billId)
    assert.ok(shares.every(s => people.has(s.accountId)))
    assert.ok(b.type === 0 && !people.has(b.accountId))
    assert.ok(shares.reduce((s, x) => s + x.amountCents, 0) < b.amountCents)
  }
  assert.ok(doc.bills.some(b => people.has(b.accountId)), 'a bill paid by someone else')
  assert.ok(doc.bills.some(b => b.type === 2 && people.has(b.accountId)), 'a settle-up')
  // Holdings of every kind, priced ones with lots and a year of prices, valued ones with values.
  assert.deepEqual(doc.holdings.map(h => h.kind), [0, 1, 2, 3, 4, 5])
  for (const h of doc.holdings) {
    if (h.symbol) {
      assert.ok(doc.lots.some(l => l.holdingId === h.id), h.name)
      const days = doc.prices.filter(p => p.symbol === h.symbol).map(p => p.epochDay)
      assert.ok(days.length >= 250 && Math.min(...days) <= TODAY - 360 && Math.max(...days) >= TODAY - 3, h.symbol)
    } else {
      assert.ok(doc.valuations.some(v => v.holdingId === h.id), h.name)
    }
  }
  assert.ok(doc.lots.some(l => l.units.startsWith('-')), 'a sale')
  assert.ok(doc.bills.filter(b => b.taxId != null).length >= 3 && doc.categories.some(c => c.taxId != null))
  assert.ok(doc.bills.some(b => b.taxId != null && !b.photo) && doc.bills.some(b => b.taxId != null && b.photo), 'labelled bills with and without a receipt')
  assert.deepEqual(doc.subscriptions.map(s => s.status).sort(), [0, 1])
  assert.ok(JSON.parse(doc.views[0].spec))
  // Every new row's id is by the new rule; ids stay in order and the bills in id order.
  const ids = [...doc.taxKinds, ...doc.holdings, ...doc.lots, ...doc.subscriptions, ...doc.views, ...doc.accounts.filter(a => a.kind === PERSON)].map(r => r.id)
  assert.ok(ids.every(isNewId) && ids.every(id => id < 2 ** 49))
  assert.equal(new Set(ids).size, ids.length)
  assert.deepEqual(doc.bills.map(b => b.id), [...doc.bills.map(b => b.id)].sort((a, b) => a - b))
  // The made-up phone's clock: the bills sit on their days.
  assert.equal(doc.bills.find(b => b.note === 'Settle up').atMillis, at(TODAY - 2, 9 * 60))
})
