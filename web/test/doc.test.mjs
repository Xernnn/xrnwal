// The page's edits to the synced copy: each changes the one bill the owner edited, as the phone
// would save it, and leaves every other row and key as it came, ones the page doesn't know included.

process.env.TZ = 'Asia/Tokyo' // a zone with no summer time, so the expected moments are plain sums

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { applyEdit, changes, EditProblem, formOf, hasUnsafeNumber, readOnlyReason } from '../lib/doc.js'
import { dayOf } from '../lib/periods.js'
import { EXPENSE, INCOME, TRANSFER, Wallet } from '../lib/wallet.js'
import { at, isNewId, OFFSET, sampleDoc } from './sample.mjs'

const TODAY = dayOf(2026, 12, 16)
const KEYS = ['id', 'ledgerId', 'type', 'categoryId', 'accountId', 'toAccountId', 'amountCents', 'currency', 'rate', 'feeCents', 'toAmountCents', 'note', 'photo', 'atMillis', 'inBudget', 'recurringId', 'offsetSeconds']
const TOKYO = 9 * 3600

const fresh = () => JSON.parse(JSON.stringify(sampleDoc(TODAY)))
const billIn = (doc, id) => doc.bills.find(b => b.id === id)

/** [after] equals [before] but for the bills named and the bill tags. */
function onlyBillsChanged(before, after, ids, { tags = false } = {}) {
  for (const key of Object.keys(before)) {
    if (key === 'bills' || (tags && key === 'billTags')) continue
    assert.deepEqual(after[key], before[key], `${key} kept`)
  }
  assert.deepEqual(Object.keys(after), Object.keys(before), 'no key added or lost')
  const others = doc => doc.bills.filter(b => !ids.includes(b.id))
  assert.deepEqual(others(after), others(before), 'every other bill kept')
}

const update = (doc, id, changed) => applyEdit(doc, { kind: 'update', id, changed }).doc

test('a copy read and not edited is the copy that came, and reading it changes nothing', () => {
  const doc = fresh()
  const text = JSON.stringify(doc)
  const read = JSON.parse(text)
  const w = new Wallet(read)
  w.home(TODAY - 30, 0, TODAY)
  w.netAssets()
  assert.deepEqual(read, JSON.parse(text))
  assert.equal(JSON.stringify(read), text)
  // The edits work on a copy of their own, too.
  applyEdit(read, { kind: 'update', id: 5, changed: { note: 'x' } })
  assert.equal(JSON.stringify(read), text)
})

test("an edit changes that bill's field and nothing else", () => {
  const before = fresh()
  const after = update(before, 5, { amountCents: 1550 })
  onlyBillsChanged(before, after, [5])
  assert.deepEqual(billIn(after, 5), { ...billIn(before, 5), amountCents: 1550 })
  // The settings string is the very one that came, keys from a newer phone and all.
  assert.equal(after.settings, before.settings)
  assert.deepEqual(after.laterList, [{ id: 1, what: 'kept' }])
})

test('a note is saved trimmed, as the phone saves it', () => {
  assert.equal(billIn(update(fresh(), 5, { note: '  Team lunch ' }), 5).note, 'Team lunch')
})

test('a bill keeps its moment unless its date or time were changed, then is in this zone', () => {
  const before = fresh()
  const kept = update(before, 6, { amountCents: 100 })
  assert.equal(billIn(kept, 6).atMillis, billIn(before, 6).atMillis)
  assert.equal(billIn(kept, 6).offsetSeconds, OFFSET)
  const moved = update(before, 6, { when: { day: TODAY - 2, minutes: 8 * 60 } })
  assert.equal(billIn(moved, 6).atMillis, at(TODAY - 2, 8 * 60, TOKYO))
  assert.equal(billIn(moved, 6).offsetSeconds, TOKYO)
  onlyBillsChanged(before, moved, [6])
})

test('an expense made a transfer loses its category, a transfer made an expense its second account and fee', () => {
  const doc = fresh()
  const t = billIn(update(doc, 6, { type: TRANSFER, toAccountId: 2 }), 6)
  assert.deepEqual([t.type, t.categoryId, t.accountId, t.toAccountId], [TRANSFER, null, 1, 2])
  const e = billIn(update(doc, 9, { type: EXPENSE, categoryId: 1 }), 9)
  assert.deepEqual([e.type, e.categoryId, e.toAccountId, e.feeCents], [EXPENSE, 1, null, 0])
})

test('another currency takes its rate now; an amount into a foreign account is fixed again only when it changed', () => {
  const doc = fresh()
  // The pho, ₫2.500.000 from the dong wallet: within the account's own currency nothing is fixed.
  assert.equal(billIn(update(doc, 11, { note: 'Bun cha' }), 11).toAmountCents, null)
  // A$20 paid from the dong wallet lands as dong, at today's rate.
  const aud = billIn(update(doc, 11, { currency: 'AUD', amountCents: 2000 }), 11)
  assert.deepEqual([aud.currency, aud.rate, aud.toAmountCents], ['AUD', 1, Math.round(2000 / 0.0000588)])
  // Rates move; a later edit of its note keeps what it put there.
  const moved = update(doc, 11, { currency: 'AUD', amountCents: 2000 })
  moved.rates = moved.rates.map(r => (r.code === 'VND' ? { ...r, rate: 0.00005 } : r))
  assert.equal(billIn(update(moved, 11, { note: 'Bun cha' }), 11).toAmountCents, aud.toAmountCents)
  // Its amount doubled, what landed doubles at the rate it was saved at.
  assert.equal(billIn(update(moved, 11, { amountCents: 4000 }), 11).toAmountCents, aud.toAmountCents * 2)
  const usd = billIn(update(doc, 5, { currency: 'USD' }), 5)
  assert.deepEqual([usd.currency, usd.rate, usd.toAmountCents], ['USD', 1.52, Math.round(Math.round(1450 * 1.52) / 1)])
})

test("a foreign bill that never had what it put into the account gets it on any save, as on the phone", () => {
  // An A$20 bill from the dong wallet with nothing fixed (imported, or from before the field): the
  // phone's Save works it out whatever was changed, so a note edit fixes it at today's rate.
  const doc = update(fresh(), 11, { currency: 'AUD', amountCents: 2000 })
  billIn(doc, 11).toAmountCents = null
  assert.equal(billIn(update(doc, 11, { note: 'Bun cha' }), 11).toAmountCents, Math.round(2000 / 0.0000588))
})

test('a new bill gets a new id and every field the phone writes, in the phone order', () => {
  const before = fresh()
  const form = { type: EXPENSE, categoryId: 2, accountId: 1, toAccountId: null, amountCents: 650, currency: 'AUD', feeCents: 0, note: ' Tea ', ledgerId: 1, inBudget: true, when: null, tagIds: [2, 1, 99] }
  const opened = at(TODAY, 10 * 60, TOKYO)
  const { doc, id } = applyEdit(before, { kind: 'add', form, at: opened })
  assert.ok(isNewId(id))
  const row = billIn(doc, id)
  assert.deepEqual(Object.keys(row), KEYS)
  assert.deepEqual(row, { id, ledgerId: 1, type: EXPENSE, categoryId: 2, accountId: 1, toAccountId: null, amountCents: 650, currency: 'AUD', rate: 1, feeCents: 0, toAmountCents: null, note: 'Tea', photo: null, atMillis: opened, inBudget: true, recurringId: null, offsetSeconds: TOKYO })
  assert.deepEqual(doc.bills.map(b => b.id), [...before.bills.map(b => b.id), id])
  // Its tags, the ones that are there, in the phone's order; tag 99 is no tag.
  assert.deepEqual(doc.billTags.filter(t => t.billId === id), [{ billId: id, tagId: 1 }, { billId: id, tagId: 2 }])
  onlyBillsChanged(before, doc, [id], { tags: true })
  assert.deepEqual(doc.billTags.filter(t => t.billId !== id), before.billTags)
  // The next one made is past it.
  assert.ok(applyEdit(doc, { kind: 'add', form, at: opened }).id > id)
})

test('a new transfer into the dong wallet fixes what lands there', () => {
  const form = { type: TRANSFER, categoryId: 1, accountId: 2, toAccountId: 4, amountCents: 10_000, currency: 'AUD', feeCents: 250, note: '', ledgerId: 1, inBudget: true, when: { day: TODAY - 1, minutes: 7 * 60 }, tagIds: [] }
  const { doc, id } = applyEdit(fresh(), { kind: 'add', form, at: 0 })
  const row = billIn(doc, id)
  assert.deepEqual([row.categoryId, row.feeCents, row.toAmountCents, row.atMillis], [null, 250, Math.round(10_000 / 0.0000588), at(TODAY - 1, 7 * 60, TOKYO)])
  const w = new Wallet(doc)
  assert.equal(w.balance(w.accountById.get(4)), 100000000 - 2500000 + row.toAmountCents)
})

test("a new income keeps no second account nor fee, whatever the form held", () => {
  const form = { type: INCOME, categoryId: 30, accountId: 2, toAccountId: 3, amountCents: 100, currency: 'AUD', feeCents: 50, note: '', ledgerId: 2, inBudget: true, when: null, tagIds: [] }
  const { doc, id } = applyEdit(fresh(), { kind: 'add', form, at: 1 })
  const row = billIn(doc, id)
  assert.deepEqual([row.toAccountId, row.feeCents, row.ledgerId], [null, 0, 2])
})

test('a delete takes the bill and its tags, and Undo puts back the very same copy', () => {
  const before = fresh()
  const { doc } = applyEdit(before, { kind: 'delete', id: 5 })
  assert.equal(billIn(doc, 5), undefined)
  assert.deepEqual(doc.billTags, [{ billId: 12, tagId: 2 }])
  onlyBillsChanged(before, doc, [5], { tags: true })
  const back = applyEdit(doc, { kind: 'restore', row: billIn(before, 5), tagIds: [1] }).doc
  assert.deepEqual(back, before)
  assert.throws(() => applyEdit(doc, { kind: 'delete', id: 5 }), e => e instanceof EditProblem && e.code === 'gone')
  assert.throws(() => applyEdit(before, { kind: 'restore', row: billIn(before, 5) }), e => e.code === 'taken')
  assert.throws(() => applyEdit(doc, { kind: 'update', id: 5, changed: { note: 'x' } }), e => e.code === 'gone')
})

test("what the phone's Save refuses, the page refuses", () => {
  const base = { type: EXPENSE, categoryId: 1, accountId: 1, toAccountId: null, amountCents: 100, currency: 'AUD', feeCents: 0, note: '', ledgerId: 1, inBudget: true, when: null, tagIds: [] }
  const code = form => {
    try {
      applyEdit(fresh(), { kind: 'add', form: { ...base, ...form }, at: 0 })
      return null
    } catch (e) {
      return e.code
    }
  }
  assert.equal(code({ amountCents: 0 }), 'amount')
  assert.equal(code({ amountCents: 2 ** 53 }), 'large')
  assert.equal(code({ type: TRANSFER, toAccountId: null }), 'accounts')
  assert.equal(code({ type: TRANSFER, toAccountId: 1 }), 'same')
  assert.equal(code({ ledgerId: 9 }), 'ledger')
  assert.equal(code({}), null)
})

test('an edit is the fields changed: tags in any order, a date only when moved', () => {
  const w = new Wallet(fresh())
  const form = formOf(w, w.billById.get(5))
  assert.deepEqual(changes(form, { ...form }), {})
  assert.deepEqual(changes(form, { ...form, tagIds: [1] }), {})
  assert.deepEqual(changes(form, { ...form, tagIds: [2, 1] }), { tagIds: [1, 2] })
  assert.deepEqual(changes(form, { ...form, note: 'x', when: { day: 1, minutes: 2 } }), { note: 'x', when: { day: 1, minutes: 2 } })
})

test('an edit done again on a newer copy changes only what the owner changed', () => {
  // The phone added a bill and renamed another after the page read the copy: the page's edit, done
  // on that copy, keeps both.
  const read = fresh()
  const newer = fresh()
  newer.bills.push({ ...billIn(newer, 7), id: 14, note: 'From the phone' })
  billIn(newer, 6).note = 'Renamed on the phone'
  const after = update(newer, 5, { amountCents: 999 })
  assert.equal(billIn(after, 14).note, 'From the phone')
  assert.equal(billIn(after, 6).note, 'Renamed on the phone')
  assert.equal(billIn(after, 5).amountCents, 999)
  assert.notDeepEqual(read, after)
})

test('a copy the page could spoil is read only', () => {
  const doc = fresh()
  assert.equal(readOnlyReason(doc, JSON.stringify(doc)), null)
  assert.equal(readOnlyReason({ ...doc, version: 4 }, ''), null)
  assert.equal(readOnlyReason({ ...doc, version: 5 }, ''), null)
  assert.equal(readOnlyReason({ ...doc, version: 6 }, ''), 'newer')
  assert.equal(readOnlyReason({ ...doc, settings: '{' }, ''), 'settings')
  assert.equal(readOnlyReason({ ...doc, settings: { a: 1 } }, ''), 'settings')
  assert.equal(readOnlyReason({ version: 3 }, ''), 'empty')
  const big = JSON.stringify(doc).replace('"amountCents":1450', '"amountCents":9007199254740993')
  assert.equal(readOnlyReason(JSON.parse(big), big), 'numbers')
})

test('only a whole number past 2^53 outside a string counts as one the page cannot keep', () => {
  assert.equal(hasUnsafeNumber('{"a":9007199254740991,"b":-9007199254740991}'), false)
  assert.equal(hasUnsafeNumber('{"a":9007199254740992}'), true)
  assert.equal(hasUnsafeNumber('{"a":-9007199254740993}'), true)
  assert.equal(hasUnsafeNumber('{"a":"9007199254740993","b":"say \\"99999999999999999999\\""}'), false)
  assert.equal(hasUnsafeNumber('{"rate":0.00005569,"e":1.5e3}'), false)
  assert.equal(hasUnsafeNumber('{"e":1e300}'), true)
})

test('every bill the page writes reads back as the phone checks a copy', () => {
  let doc = fresh()
  const form = { type: TRANSFER, categoryId: null, accountId: 4, toAccountId: 1, amountCents: 3_000_000, currency: 'VND', feeCents: 10_000, note: '', ledgerId: 2, inBudget: true, when: { day: TODAY, minutes: 23 * 60 + 59 }, tagIds: [1] }
  doc = applyEdit(doc, { kind: 'add', form, at: 0 }).doc
  doc = update(doc, 5, { type: INCOME, categoryId: 31, currency: 'USD', when: { day: TODAY - 3, minutes: 0 } })
  for (const b of doc.bills) {
    assert.deepEqual(Object.keys(b), KEYS, `bill ${b.id}'s keys`)
    for (const k of ['id', 'ledgerId', 'type', 'amountCents', 'feeCents', 'atMillis', 'offsetSeconds']) assert.ok(Number.isSafeInteger(b[k]), `bill ${b.id}'s ${k}`)
    assert.ok(Math.abs(b.offsetSeconds) <= 18 * 3600)
    assert.ok(b.rate > 0 && Number.isFinite(b.rate))
    assert.ok(b.toAmountCents === null || Number.isSafeInteger(b.toAmountCents))
    assert.equal(typeof b.inBudget, 'boolean')
    assert.equal(typeof b.note, 'string')
  }
  assert.deepEqual(doc.billTags, [...doc.billTags].sort((a, b) => a.billId - b.billId || a.tagId - b.tagId))
})
