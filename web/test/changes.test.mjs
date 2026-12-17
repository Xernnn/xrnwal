// Sync by changes on the page (lib/changes.js): what an edit changed, as POST /changes takes it, and
// the server's changes applied to the copy, by the server's own rules, so the page's copy stays the
// server's row for row.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { applyAnswer, applyChanges, compareKeys, diffCopies, idOfKey, keyOfId, keyOfRow, removesRow, same } from '../lib/changes.js'
import { applyEdit } from '../lib/doc.js'
import { registeredKinds } from '../lib/edits.js'
import { dayOf } from '../lib/periods.js'
import { BUILT_IN, caseDoc, editCases } from './edit-cases.mjs'
import { sampleDoc } from './sample.mjs'

const TODAY = dayOf(2026, 12, 16)
const AT = 1_797_000_000_000
const copyOf = v => JSON.parse(JSON.stringify(v))
const diff = (before, after) => diffCopies(before, after, AT)

/** A deep freeze, so a test sees any change made in place to what it gave. */
function frozen(v) {
  if (v && typeof v === 'object') {
    Object.freeze(v)
    for (const x of Object.values(v)) frozen(x)
  }
  return v
}

// ---- keys -------------------------------------------------------------------------------------

test("rows are named by id, by code in rates, and by both fields in the tables keyed by two", () => {
  assert.deepEqual(keyOfRow('bills', { id: 7, note: '' }), [7])
  assert.deepEqual(keyOfRow('laterList', { id: 1 }), [1], "a table the page doesn't know, by id")
  assert.deepEqual(keyOfRow('rates', { code: 'USD', rate: 1.5 }), ['USD'])
  assert.deepEqual(keyOfRow('billTags', { billId: 3, tagId: 2 }), [3, 2])
  assert.deepEqual(keyOfRow('billParts', { billId: 3, categoryId: 9, amountCents: 1 }), [3, 9])
  assert.deepEqual(keyOfRow('billShares', { billId: 3, accountId: 4, amountCents: 1 }), [3, 4])
  assert.deepEqual(keyOfRow('valuations', { holdingId: 5, epochDay: 20000, valueCents: 1 }), [5, 20000])
  assert.deepEqual(keyOfRow('prices', { symbol: 'VAS.AX', epochDay: 20000, price: 1 }), ['VAS.AX', 20000])
  assert.equal(keyOfRow('bills', { note: 'no id' }), null)
  assert.equal(keyOfRow('bills', { id: true }), null, 'true is no key')
  assert.equal(keyOfRow('bills', { id: 1.5 }), null)
  assert.equal(keyOfRow('billTags', { billId: 3 }), null)
  assert.deepEqual(idOfKey('bills', [7]), 7)
  assert.deepEqual(idOfKey('rates', ['USD']), 'USD')
  assert.deepEqual(idOfKey('billTags', [3, 2]), { billId: 3, tagId: 2 })
  assert.deepEqual(keyOfId('billTags', { tagId: 2, billId: 3 }), [3, 2])
  assert.equal(keyOfId('billTags', 3), null)
  assert.equal(keyOfId('billTags', { billId: 3 }), null)
  assert.deepEqual(keyOfId('prices', { symbol: 'BTC', epochDay: 4 }), ['BTC', 4])
})

test('keys sort as the server writes rows: numbers as numbers, before strings', () => {
  const keys = [[10], [9], ['b'], ['a'], [2, 'x'], [2, 3]]
  assert.deepEqual([...keys].sort(compareKeys), [[2, 3], [2, 'x'], [9], [10], ['a'], ['b']])
})

test('same is JSON sameness: true is not 1, objects whatever their key order', () => {
  assert.equal(same(1, 1.0), true)
  assert.equal(same(true, 1), false)
  assert.equal(same(null, 0), false)
  assert.equal(same({ a: 1, b: [1, { c: 2 }] }, { b: [1, { c: 2 }], a: 1 }), true)
  assert.equal(same({ a: 1 }, { a: 1, b: null }), false)
  assert.equal(same([1, 2], [2, 1]), false)
  assert.equal(same({}, []), false)
})

// ---- what an edit changed -----------------------------------------------------------------------

test('a row changed sends only the fields that changed', () => {
  const before = sampleDoc(TODAY)
  const after = copyOf(before)
  after.bills[4].note = 'Lunch'
  after.bills[4].amountCents = 1999
  assert.deepEqual(diff(before, after), { changes: [{ table: 'bills', id: 5, set: { note: 'Lunch', amountCents: 1999 }, at: AT }], copyVersion: null })
  // A field the row didn't have is set too.
  after.bills[4].taxId = 3
  assert.deepEqual(diff(before, after).changes[0].set, { note: 'Lunch', amountCents: 1999, taxId: 3 })
})

test('a row made goes with every field and new; a row gone, deleted', () => {
  const before = sampleDoc(TODAY)
  const after = copyOf(before)
  const made = { ...after.bills[0], id: 99, note: 'New' }
  after.bills.push(made)
  after.bills = after.bills.filter(b => b.id !== 2)
  assert.deepEqual(diff(before, after).changes, [
    { table: 'bills', id: 99, set: made, new: true, at: AT },
    { table: 'bills', id: 2, delete: true, at: AT }
  ])
})

test('the tables keyed by two fields, and rates by code, name their rows by them', () => {
  const before = copyOf(caseDoc(TODAY))
  const after = copyOf(before)
  after.billTags.push({ billId: 13, tagId: 1 })
  after.billTags.sort((a, b) => a.billId - b.billId || a.tagId - b.tagId)
  after.billTags = after.billTags.filter(t => !(t.billId === 5 && t.tagId === 1))
  const part = after.billParts[0]
  part.amountCents += 1
  const share = after.billShares.at(-1)
  after.billShares = after.billShares.slice(0, -1)
  const value = after.valuations[0]
  value.valueCents = 1
  after.prices.at(-1).price = 2
  after.rates.find(r => r.code === 'USD').rate = 1.6
  const changes = diff(before, after).changes
  const find = table => changes.filter(c => c.table === table)
  assert.deepEqual(find('billTags'), [
    { table: 'billTags', id: { billId: 13, tagId: 1 }, set: { billId: 13, tagId: 1 }, new: true, at: AT },
    { table: 'billTags', id: { billId: 5, tagId: 1 }, delete: true, at: AT }
  ])
  assert.deepEqual(find('billParts'), [{ table: 'billParts', id: { billId: part.billId, categoryId: part.categoryId }, set: { amountCents: part.amountCents }, at: AT }])
  assert.deepEqual(find('billShares'), [{ table: 'billShares', id: { billId: share.billId, accountId: share.accountId }, delete: true, at: AT }])
  assert.deepEqual(find('valuations'), [{ table: 'valuations', id: { holdingId: value.holdingId, epochDay: value.epochDay }, set: { valueCents: 1 }, at: AT }])
  const price = after.prices.at(-1)
  assert.deepEqual(find('prices'), [{ table: 'prices', id: { symbol: price.symbol, epochDay: price.epochDay }, set: { price: 2 }, at: AT }])
  assert.deepEqual(find('rates'), [{ table: 'rates', id: 'USD', set: { rate: 1.6 }, at: AT }])
})

test('a list the page knows nothing of is still sent by id; a list made empty says nothing', () => {
  const before = sampleDoc(TODAY)
  const after = copyOf(before)
  after.laterList[0].what = 'changed'
  after.views = []
  assert.deepEqual(diff(before, after).changes, [{ table: 'laterList', id: 1, set: { what: 'changed' }, at: AT }])
})

test('settings go key by key, a key taken out as null', () => {
  const before = sampleDoc(TODAY)
  const after = copyOf(before)
  const s = JSON.parse(after.settings)
  s.cardStyle = 3
  s.rolloverFrom = '2026-11'
  s.laterSetting = { kept: false }
  delete s.carryover
  after.settings = JSON.stringify(s)
  assert.deepEqual(diff(before, after).changes, [{ settings: { cardStyle: 3, laterSetting: { kept: false }, rolloverFrom: '2026-11', carryover: null }, at: AT }])
  // The same settings written in another key order are no change.
  const reordered = copyOf(before)
  reordered.settings = JSON.stringify(Object.fromEntries(Object.entries(JSON.parse(before.settings)).reverse()))
  assert.deepEqual(diff(before, reordered).changes, [])
})

test("the copy's version raised goes as copyVersion; nothing changed is no change", () => {
  const before = sampleDoc(TODAY)
  assert.deepEqual(diff(before, copyOf(before)), { changes: [], copyVersion: null })
  const after = copyOf(before)
  after.version = 4
  assert.deepEqual(diff(before, after), { changes: [], copyVersion: 4 })
})

test('what changes cannot say goes as the whole copy', () => {
  const before = frozen(sampleDoc(TODAY))
  const whole = change => {
    const after = copyOf(before)
    change(after)
    return diff(before, after)
  }
  assert.equal(whole(d => (d.version = 2)), null, 'the version lowered')
  assert.equal(whole(d => delete d.version), null, 'the version taken out')
  assert.equal(whole(d => delete d.bills[0].photo), null, 'a field taken out of a row')
  assert.equal(whole(d => delete d.checklists), null, 'a table taken away')
  assert.equal(whole(d => (d.photos = { a: 1 })), null, 'a key that holds no rows')
  assert.equal(whole(d => (d.exportedAt = 'now')), null, 'a key that is no list')
  assert.equal(whole(d => (d.settings = 'not JSON')), null, 'settings that are no object')
  assert.equal(whole(d => d.bills.push({ note: 'no id' })), null, 'a row with no key')
  assert.equal(whole(d => d.checklists.push({ ...d.checklists[0], name: 'Twin' })), null, 'two rows with one key')
  assert.equal(whole(d => d.tags.reverse().push({ id: 3, name: 'Third', color: 1, sort: 2 })), null, 'a table changed and left out of key order')
  assert.deepEqual(whole(d => d.tags.reverse()), { changes: [], copyVersion: null }, 'rows only put in another order: no change a device would see')
  assert.equal(whole(d => (d.bills = {})), null, 'a list made something else')
  // A list whose rows can't be keyed is fine as long as it is left as it was.
  const odd = frozen({ ...copyOf(before), notes: ['free text'] })
  const after = copyOf(odd)
  after.bills[0].note = 'x'
  assert.deepEqual(diff(odd, after).changes.map(c => c.table), ['bills'])
})

// ---- the server's changes applied -----------------------------------------------------------------

test('changes are applied as the server applied them, and the copy given is left as it was', () => {
  const before = frozen(sampleDoc(TODAY))
  const out = applyChanges(before, [
    { version: 9, by: 'Phone', table: 'bills', id: 5, set: { note: 'From the phone', id: 77 }, at: 1 },
    { table: 'bills', id: 0, set: { ...before.bills[0], id: 0, note: 'First' }, new: true },
    { table: 'bills', id: 2, delete: true },
    { table: 'billTags', id: { billId: 1, tagId: 2 }, set: {}, new: true },
    { table: 'rates', id: 'EUR', set: { rate: 1.65, sort: 2 }, new: true },
    { table: 'prices', id: { symbol: 'BTC', epochDay: 3 }, set: { price: 9, currency: 'AUD' }, new: true },
    { settings: { cardStyle: 3, carryover: null, laterSetting: { kept: 2 } } }
  ])
  assert.deepEqual(out.bills.map(b => b.id), [0, 1, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13], 'in id order, 2 gone')
  assert.equal(out.bills.find(b => b.id === 5).note, 'From the phone')
  assert.equal(out.bills.find(b => b.id === 0).note, 'First')
  assert.deepEqual(out.billTags, [{ billId: 1, tagId: 2 }, { billId: 5, tagId: 1 }, { billId: 12, tagId: 2 }])
  assert.deepEqual(out.rates.map(r => r.code), ['EUR', 'USD', 'VND'])
  assert.deepEqual(out.prices, [{ symbol: 'BTC', epochDay: 3, price: 9, currency: 'AUD' }], 'a table made by its first row')
  const s = JSON.parse(out.settings)
  assert.equal(s.cardStyle, 3)
  assert.equal('carryover' in s, false)
  assert.deepEqual(s.laterSetting, { kept: 2 })
  // Lists nothing touched are the very same ones.
  assert.equal(out.tags, before.tags)
  assert.equal(out.bills[1], before.bills[0], 'rows nothing changed are kept as they were')
})

test('a set for a row that is not here changes nothing; a row made that is here takes the fields', () => {
  const before = frozen(sampleDoc(TODAY))
  assert.deepEqual(applyChanges(before, [{ table: 'bills', id: 99, set: { note: 'x' } }]), before)
  const out = applyChanges(before, [{ table: 'tags', id: 1, set: { name: 'Again', id: 1, color: 1, sort: 0 }, new: true }])
  assert.deepEqual(out.tags[0], { id: 1, name: 'Again', color: 1, sort: 0 })
  // Setting what is there already changes nothing, and leaves the list as it came.
  assert.equal(applyChanges(before, [{ table: 'tags', id: 1, set: { name: 'Work' } }]).tags, before.tags)
})

test("a key of the copy replaced whole (top) takes the new value, null taking it out", () => {
  const before = frozen(sampleDoc(TODAY))
  const out = applyChanges(before, [
    { table: 'tags', id: 1, set: { name: 'Lost' } },
    { top: { tags: [{ id: 5, name: 'Whole', color: 1, sort: 0 }], laterList: null, version: 4 } },
    { table: 'tags', id: 5, set: { name: 'Then' } },
    { top: { settings: '{"cardStyle":2}' } },
    { settings: { accent: 1 } }
  ])
  assert.deepEqual(out.tags, [{ id: 5, name: 'Then', color: 1, sort: 0 }])
  assert.equal('laterList' in out, false)
  assert.equal(out.version, 4)
  assert.deepEqual(JSON.parse(out.settings), { cardStyle: 2, accent: 1 })
})

test("an answer is others, then what was applied, then the rows gone", () => {
  const before = frozen(sampleDoc(TODAY))
  const out = applyAnswer(before, {
    version: 12,
    tag: 'b',
    others: [{ version: 11, by: 'Phone', table: 'bills', id: 5, set: { note: 'Phone', amountCents: 1 } }],
    applied: [{ table: 'bills', id: 5, set: { amountCents: 2 } }, { table: 'tags', id: 9, set: { id: 9, name: 'New', color: 1, sort: 2 }, new: true }, { top: { version: 4 } }],
    gone: [{ table: 'bills', id: 6 }]
  })
  const b = out.bills.find(x => x.id === 5)
  assert.deepEqual([b.note, b.amountCents], ['Phone', 2])
  assert.equal(out.bills.some(x => x.id === 6), false)
  assert.deepEqual(out.tags.map(t => t.id), [1, 2, 9])
  assert.equal(out.version, 4)
})

test('removesRow says whether changes took a row away or replaced its table', () => {
  assert.equal(removesRow([{ table: 'bills', id: 5, delete: true }], 'bills', 5), true)
  assert.equal(removesRow([{ table: 'bills', id: 5, set: {} }], 'bills', 5), false)
  assert.equal(removesRow([{ table: 'bills', id: 6, delete: true }], 'bills', 5), false)
  assert.equal(removesRow([{ top: { bills: [] } }], 'bills', 5), true)
  assert.equal(removesRow(null, 'bills', 5), false)
})

// ---- every edit the page makes --------------------------------------------------------------------

test('a tax label taken off goes as changes, null on its rows, not as the whole copy', () => {
  const before = frozen(caseDoc(TODAY))
  const donations = before.taxKinds.find(t => t.name === 'Donations').id
  const labelled = ['bills', 'categories'].flatMap(table => before[table].filter(r => r.taxId === donations).map(r => [table, r.id]))
  assert.ok(labelled.some(([t]) => t === 'bills') && labelled.some(([t]) => t === 'categories'))
  const gone = diff(before, applyEdit(before, { kind: 'taxKind.delete', id: donations }, AT).doc)
  assert.ok(gone, 'Delete goes as changes')
  for (const [table, id] of labelled) assert.deepEqual(gone.changes.find(c => c.table === table && c.id === id)?.set, { taxId: null }, `${table} ${id}`)
  assert.ok(gone.changes.some(c => c.table === 'taxKinds' && c.id === donations && c.delete))
  const charity = before.categories.find(c => c.taxId === donations).id
  const none = diff(before, applyEdit(before, { kind: 'category.tax', id: charity, taxId: null }, AT).doc)
  assert.deepEqual(none?.changes.map(c => [c.table, c.id, c.set]), [['categories', charity, { taxId: null }]])
  // A row that never had one keeps it left out: None there changes nothing.
  const plain = before.categories.find(c => !('taxId' in c)).id
  assert.equal(applyEdit(before, { kind: 'category.tax', id: plain, taxId: null }, AT).doc.categories.find(c => c.id === plain).taxId, undefined)
  const course = before.bills.find(b => b.note === 'Online course')
  const bill = diff(before, applyEdit(before, { kind: 'update', id: course.id, changed: { taxId: null } }, AT).doc)
  assert.deepEqual(bill?.changes.map(c => [c.table, c.id, c.set]), [['bills', course.id, { taxId: null }]])
})

test('every kind of edit the page makes is in the cases', () => {
  const covered = new Set(editCases(TODAY).flatMap(c => c.kinds))
  assert.deepEqual([...BUILT_IN, ...registeredKinds()].filter(k => !covered.has(k)), [])
})

for (const c of editCases(TODAY)) {
  test(`${c.name}: its changes, applied to the copy it was made on, give the copy it made`, () => {
    const before = frozen(caseDoc(TODAY))
    const { doc: after } = applyEdit(before, c.edit, AT)
    assert.ok(!same(after, before), 'the edit changes the copy')
    const d = diff(before, after)
    if (c.whole) {
      assert.equal(d, null, 'only the whole copy can say it')
      return
    }
    assert.ok(d, 'changes can say it')
    assert.ok(d.changes.length > 0)
    for (const change of d.changes) {
      assert.equal(change.at, AT)
      if (change.table) assert.ok(keyOfId(change.table, change.id), `${change.table} ${JSON.stringify(change.id)} is a key`)
    }
    const top = d.copyVersion === null ? [] : [{ top: { version: d.copyVersion } }]
    const back = applyChanges(before, [...d.changes, ...top])
    // A list the edit made empty, where the copy had none, isn't sent: the server makes it with a row.
    const expected = Object.fromEntries(Object.entries(after).filter(([k, v]) => k in before || !Array.isArray(v) || v.length))
    assert.deepEqual(back, expected)
  })
}
