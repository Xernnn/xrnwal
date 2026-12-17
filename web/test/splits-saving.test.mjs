// Split bills and people on the laptop page (docs/next.md part 3), as they are saved: the editor's
// parts, shares and Paid by (lib/doc.js's add and update edits, lib/splits.js), Split evenly and
// Settle, Add again today and Undo, and people added, renamed, archived and deleted
// (lib/edits/people.js). On the made-up version-4 wallet (sample.mjs nextDoc); splits.test.mjs has
// the figures, with the hand-worked numbers of the five bills between you and Sam and Riley.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { applyEdit, changes, formOf } from '../lib/doc.js'
import { EditProblem } from '../lib/edits.js'
import { dayOf } from '../lib/periods.js'
import { canShare, cleanParts, evenShares, leftToPlace, mainCategory, owesLabel, settleFill } from '../lib/splits.js'
import { byCategoryOf, EXPENSE, INCOME, ownCents, PERSON, TRANSFER, Wallet } from '../lib/wallet.js'
import { at, nextDoc, OFFSET } from './sample.mjs'

const TODAY = dayOf(2026, 11, 20)
const NOW = Date.UTC(2026, 10, 20, 3, 0)
const run = (doc, edit) => applyEdit(doc, edit, NOW)
const NOTES = ['Supermarket', 'Dinner', 'Groceries', 'Present for Mum', 'Settle up']

function fiveDoc() {
  const doc = nextDoc(TODAY)
  doc.bills = doc.bills.filter(b => NOTES.includes(b.note))
  return doc
}

const named = (doc, note) => doc.bills.find(b => b.note === note)
const person = (doc, name) => doc.accounts.find(a => a.kind === PERSON && a.name === name)
const household = doc => doc.categories.find(c => c.name === 'Household')

// ---- the editor's rules ----

test('parts: what is left to place, the same category together, and the largest kept as the bill\'s own', () => {
  assert.equal(leftToPlace(10000, [[1, 6000], [5, 2500]]), 1500)
  assert.equal(leftToPlace(10000, [[1, 6000], [5, 4000]]), 0)
  assert.deepEqual(cleanParts([[1, 600], [5, 0], [1, 400], [3, 200]]), [[1, 1000], [3, 200]])
  assert.equal(mainCategory([[1, 400], [5, 600]]), 5)
  assert.equal(mainCategory([[5, 500], [1, 500]]), 5, 'the first of equals')
  assert.equal(mainCategory([]), null)
})

test('Split evenly gives each person an equal share and you the cents left over', () => {
  assert.deepEqual(evenShares(10000, [101, 102]), [[101, 3333], [102, 3333]])
  assert.deepEqual(evenShares(9000, [101, 102]), [[101, 3000], [102, 3000]])
  assert.deepEqual(evenShares(999, [101]), [[101, 499]])
  assert.deepEqual(evenShares(0, [101]), [[101, 0]])
})

test("a person's balance in words", () => {
  assert.equal(owesLabel(2000), 'Owes you')
  assert.equal(owesLabel(-1500), 'You owe')
  assert.equal(owesLabel(0), 'Settled')
})

test('Settle fills a transfer of what is owed, in the direction it goes', () => {
  const doc = fiveDoc()
  const w = new Wallet(doc)
  const sam = w.personById.get(person(doc, 'Sam').id)
  const riley = w.personById.get(person(doc, 'Riley').id)
  assert.deepEqual(settleFill(w, sam, 2), { type: TRANSFER, accountId: sam.id, toAccountId: 2, amountCents: 2000, currency: 'AUD', note: '' })
  assert.deepEqual(settleFill(w, riley, 2), { type: TRANSFER, accountId: 2, toAccountId: riley.id, amountCents: 1500, currency: 'AUD', note: '' })
  // Once the transfer is saved, there is nothing left to settle.
  const { doc: settled } = run(doc, { kind: 'add', form: { ...settleFill(w, sam, 2), categoryId: null, feeCents: 0, ledgerId: 1, inBudget: true, photo: null, when: null, tagIds: [] }, at: NOW })
  const after = new Wallet(settled)
  assert.equal(after.balance(after.personById.get(sam.id)), 0)
  assert.equal(settleFill(after, after.personById.get(sam.id), 2), null)
})

test('shares only on an expense paid from your own account', () => {
  const w = new Wallet(nextDoc(TODAY))
  const riley = w.people.find(p => p.name === 'Riley')
  assert.equal(canShare(w, EXPENSE, 2), true)
  assert.equal(canShare(w, EXPENSE, null), true)
  assert.equal(canShare(w, EXPENSE, riley.id), false)
  assert.equal(canShare(w, INCOME, 2), false)
  assert.equal(canShare(w, TRANSFER, 2), false)
})

// ---- saving ----

const form = (extra = {}) => ({ type: EXPENSE, categoryId: 1, accountId: 2, toAccountId: null, amountCents: 10000, currency: 'AUD', feeCents: 0, note: 'Market', ledgerId: 1, inBudget: true, photo: null, when: null, tagIds: [], ...extra })
const partsOf = (doc, id) => doc.billParts.filter(p => p.billId === id).map(p => [p.categoryId, p.amountCents])
const sharesOf = (doc, id) => doc.billShares.filter(s => s.billId === id).map(s => [s.accountId, s.amountCents])

test('a new bill is saved with its parts and shares, and its own category the largest part', () => {
  const doc = nextDoc(TODAY)
  const h = household(doc).id
  const sam = person(doc, 'Sam').id
  const { doc: out, id } = run(doc, { kind: 'add', form: form({ categoryId: 1, parts: [[1, 4000], [h, 6000]], shares: [[sam, 2500]] }), at: NOW })
  const row = out.bills.find(b => b.id === id)
  assert.equal(row.categoryId, h)
  assert.deepEqual(partsOf(out, id), [[1, 4000], [h, 6000]].sort((a, b) => a[0] - b[0]))
  assert.deepEqual(sharesOf(out, id), [[sam, 2500]])
  assert.deepEqual(out.billParts.find(p => p.billId === id), { billId: id, categoryId: 1, amountCents: 4000, note: '' })
  // Rows stay in bill then category order, as the phone writes them.
  const keys = out.billParts.map(p => [p.billId, p.categoryId])
  assert.deepEqual(keys, [...keys].sort((a, b) => a[0] - b[0] || a[1] - b[1]))
  // And it counts: your own 7500 shared out over 4000 and 6000.
  const w = new Wallet(out)
  assert.deepEqual(byCategoryOf(w.billById.get(id)), [[1, 3000], [h, 4500]])
  assert.equal(w.balance(w.personById.get(sam)), 2000 + 2500)
})

test('parts that do not add up, or shares beyond the bill, are refused', () => {
  const doc = nextDoc(TODAY)
  const sam = person(doc, 'Sam').id
  assert.throws(() => run(doc, { kind: 'add', form: form({ parts: [[1, 4000], [3, 5000]] }), at: NOW }), e => e instanceof EditProblem && e.code === 'split')
  assert.throws(() => run(doc, { kind: 'add', form: form({ parts: [[1, 11000], [3, -1000]] }), at: NOW }), e => e instanceof EditProblem && e.code === 'split')
  assert.throws(() => run(doc, { kind: 'add', form: form({ shares: [[sam, 10001]] }), at: NOW }), e => e instanceof EditProblem && e.code === 'shares')
  // An amount changed under a split bill's parts must be placed again.
  const groceries = named(doc, 'Groceries')
  assert.throws(() => run(doc, { kind: 'update', id: groceries.id, changed: { amountCents: 7000 } }), e => e.code === 'split')
  const { doc: placed } = run(doc, { kind: 'update', id: groceries.id, changed: { amountCents: 7000, parts: [[1, 5000], [household(doc).id, 2000]] } })
  assert.deepEqual(partsOf(placed, groceries.id), [[1, 5000], [household(doc).id, 2000]])
})

test('a part of 0 is left out, and one part left is a plain bill of its category', () => {
  const doc = nextDoc(TODAY)
  const sup = named(doc, 'Supermarket')
  const h = household(doc).id
  const { doc: out } = run(doc, { kind: 'update', id: sup.id, changed: { parts: [[1, 0], [h, 12480]] } })
  assert.deepEqual(partsOf(out, sup.id), [])
  assert.equal(out.bills.find(b => b.id === sup.id).categoryId, h)
  // A part's note stays with its category.
  const noted = structuredClone(doc)
  const { doc: again } = run(noted, { kind: 'update', id: sup.id, changed: { parts: [[1, 8000], [h, 4480]] } })
  assert.equal(again.billParts.find(p => p.billId === sup.id && p.categoryId === h).note, 'Cleaning')
})

test('a transfer has no parts or shares, and a bill paid by a person no shares', () => {
  const doc = nextDoc(TODAY)
  const groceries = named(doc, 'Groceries')
  const riley = person(doc, 'Riley').id
  const { doc: turned } = run(doc, { kind: 'update', id: groceries.id, changed: { type: TRANSFER, toAccountId: 1 } })
  assert.deepEqual([partsOf(turned, groceries.id), sharesOf(turned, groceries.id)], [[], []])
  const { doc: paid } = run(doc, { kind: 'update', id: groceries.id, changed: { accountId: riley } })
  assert.deepEqual(sharesOf(paid, groceries.id), [])
  assert.equal(partsOf(paid, groceries.id).length, 2, 'its parts stay')
  // Riley paid all 60.00 of it now.
  const w = new Wallet(paid)
  assert.equal(w.balance(w.personById.get(riley)), 3000 - 4500 - 6000)
})

test('the editor reads a bill\'s parts and shares, and only a change to them is an edit', () => {
  const doc = nextDoc(TODAY)
  const w = new Wallet(doc)
  const groceries = w.bills.find(b => b.note === 'Groceries')
  const f = formOf(w, groceries)
  assert.deepEqual(f.parts, [[1, 4000], [household(w).id, 2000]])
  assert.deepEqual(f.shares, [[person(doc, 'Sam').id, 2000]])
  assert.deepEqual(changes(f, { ...f, parts: [...f.parts].reverse() }), {})
  assert.deepEqual(changes(f, { ...f, shares: [] }), { shares: [] })
  assert.deepEqual(changes(f, { ...f, parts: [[1, 6000]] }), { parts: [[1, 6000]] })
})

test('Add again today copies the parts and shares; Delete and Undo keep them', () => {
  const doc = nextDoc(TODAY)
  const groceries = named(doc, 'Groceries')
  const { doc: out, id } = run(doc, { kind: 'bill.again', id: groceries.id, at: NOW })
  assert.notEqual(id, groceries.id)
  assert.deepEqual(partsOf(out, id), partsOf(doc, groceries.id))
  assert.deepEqual(sharesOf(out, id), sharesOf(doc, groceries.id))
  const parts = doc.billParts.filter(p => p.billId === groceries.id)
  const shares = doc.billShares.filter(s => s.billId === groceries.id)
  const { doc: gone } = run(doc, { kind: 'delete', id: groceries.id })
  const { doc: back } = run(gone, { kind: 'restore', row: groceries, tagIds: [], parts, shares })
  assert.deepEqual(back.billParts, doc.billParts)
  assert.deepEqual(back.billShares, doc.billShares)
})

test('an older copy without parts or shares stays without them when a bill is changed', () => {
  const doc = nextDoc(TODAY)
  delete doc.billParts
  delete doc.billShares
  doc.version = 3
  doc.bills = doc.bills.filter(b => !NOTES.includes(b.note))
  doc.accounts = doc.accounts.filter(a => a.kind !== PERSON)
  const { doc: out } = run(doc, { kind: 'update', id: 5, changed: { note: 'Lunch' } })
  assert.equal('billParts' in out, false)
  assert.equal('billShares' in out, false)
})

// ---- people ----

test('a person is added in the base currency, renamed, archived and deleted', () => {
  const doc = nextDoc(TODAY)
  const { doc: added, id } = run(doc, { kind: 'person.save', name: '  Alex  ' })
  const row = added.accounts.find(a => a.id === id)
  assert.deepEqual(Object.keys(row), ['id', 'name', 'kind', 'icon', 'color', 'currency', 'openingCents', 'note', 'includeInTotal', 'archived', 'sort'])
  assert.deepEqual({ ...row, id: 0 }, { id: 0, name: 'Alex', kind: PERSON, icon: '👤', color: 0xffff8a65, currency: 'AUD', openingCents: 0, note: '', includeInTotal: true, archived: false, sort: doc.accounts.length })
  assert.ok(id > Math.max(...doc.accounts.map(a => a.id)))
  assert.throws(() => run(doc, { kind: 'person.save', name: '  ' }), e => e.code === 'name')
  const { doc: renamed } = run(added, { kind: 'person.save', id, name: 'Alexis' })
  assert.equal(renamed.accounts.find(a => a.id === id).name, 'Alexis')
  const { doc: archived } = run(renamed, { kind: 'person.archive', id, archived: true })
  assert.equal(archived.accounts.find(a => a.id === id).archived, true)
  assert.deepEqual(new Wallet(archived).accountGroups().find(([t]) => t === 'Archived')[1].map(a => a.name).at(-1), 'Alexis')
  // An account of yours isn't a person.
  assert.throws(() => run(doc, { kind: 'person.save', id: 2, name: 'Sam' }), e => e.code === 'gone')
  assert.throws(() => run(doc, { kind: 'person.delete', id: 2 }), e => e.code === 'gone')
})

test('deleting a person leaves their bills, unlinked, and takes their shares and corrections', () => {
  const doc = fiveDoc()
  const riley = person(doc, 'Riley').id
  doc.adjustments.push({ id: 9, accountId: riley, atMillis: at(TODAY - 30, 8 * 60), beforeCents: 0, afterCents: 0, offsetSeconds: OFFSET })
  const { doc: out } = run(doc, { kind: 'person.delete', id: riley })
  assert.ok(!out.accounts.some(a => a.id === riley))
  assert.equal(out.bills.find(b => b.note === 'Present for Mum').accountId, null)
  assert.ok(!out.billShares.some(s => s.accountId === riley))
  assert.ok(!out.adjustments.some(a => a.accountId === riley))
  // Dinner is now 60.00 yours: only Sam's 30.00 comes off.
  const w = new Wallet(out)
  assert.equal(ownCents(w.bills.find(b => b.note === 'Dinner')), 6000)
  assert.equal(w.bills.length, doc.bills.length)
})
