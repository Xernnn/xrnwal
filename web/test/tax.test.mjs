// Tax labels and the tax pack on the laptop page (docs/next.md part 4), on made-up wallets: the
// shared tax pack case (docs/cases/taxpack.json), the zip the receipts go in, Filter by tax label,
// and the edits that keep the labels.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { crc32 as zlibCrc } from 'node:zlib'
import { test } from 'node:test'
import { applyEdit, EditProblem, formOf } from '../lib/doc.js'
import { categoryTax, ruleFrom } from '../lib/edits/tax.js'
import { applyQuery, emptyQuery, filterHash, filtersSet, isEmptyQuery, queryOfArgs } from '../lib/filter.js'
import { dayOf, fyOf, parseIsoDay } from '../lib/periods.js'
import { extensionOf, fileWords, packCsv, packName, packYears, receiptNames, taxKindOf, taxKindsOf, taxPack } from '../lib/tax.js'
import { crc32, dosDate, zipStored } from '../lib/zip.js'
import { EXPENSE, INCOME, Wallet } from '../lib/wallet.js'
import { at, nextDoc } from './sample.mjs'
import { ROOT } from './support.mjs'

const D = (y, m, d) => dayOf(y, m, d)
const TODAY = D(2026, 11, 20)
const copy = x => JSON.parse(JSON.stringify(x))

// ---- the shared tax pack case ----

const CASE = JSON.parse(readFileSync(join(ROOT, 'docs', 'cases', 'taxpack.json'), 'utf8'))

/** The case's wallet as a copy: one ledger, its bills at noon on their own day. */
function caseDoc(input) {
  return {
    version: 4,
    settings: JSON.stringify(input.settings),
    ledgers: [{ id: 1, name: 'General', cover: 0, currency: input.settings.baseCurrency, sort: 0 }],
    accounts: input.accounts,
    categories: input.categories,
    taxKinds: input.taxKinds,
    billShares: input.billShares,
    tags: [],
    billTags: [],
    bills: input.bills.map(({ day, ...b }) => ({ ...b, ledgerId: 1, atMillis: parseIsoDay(day) * 86400000 + 12 * 3600000, offsetSeconds: 0 }))
  }
}

test('the shared tax pack case gives the labels, totals, receipts, income and CSV it names', () => {
  const doc = caseDoc(CASE.input)
  const w = new Wallet(doc)
  const pack = taxPack(w, doc, CASE.input.year)
  const e = CASE.expected
  assert.equal(pack.name, e.label)
  assert.equal(packName(CASE.input.year, w.rules), e.name)
  assert.deepEqual(pack.labels.map(l => ({ name: l.kind.name, billIds: l.bills.map(x => x.bill.id), counted: l.bills.map(x => x.counted), total: l.total })), e.labels)
  assert.equal(pack.missing, e.missing)
  assert.deepEqual(pack.income.map(i => [i.name, i.cents]), e.income)
  const names = receiptNames(pack, w, p => !CASE.input.unreadable.includes(p))
  assert.deepEqual([...names], e.receipts)
  assert.equal(packCsv(pack, w, names), e.csv)
})

test('the pack counts each label in its order, leaves out transfers, other years and deleted labels', () => {
  const doc = caseDoc(CASE.input)
  const w = new Wallet(doc)
  const pack = taxPack(w, doc, CASE.input.year)
  const ids = pack.labels.flatMap(l => l.bills.map(x => x.bill.id))
  // 1 is the day before the year, 14 the day after; 13 is a transfer; 15's label is gone.
  for (const id of [1, 13, 14, 15]) assert.ok(!ids.includes(id), `bill ${id}`)
  // Study (sort 0) before Work (1) before Donations (2); Unused has no bills and isn't shown.
  assert.deepEqual(pack.labels.map(l => l.kind.name), ['Study', 'Work', 'Donations'])
  assert.equal(pack.count, ids.length)
  // The year before has only bill 1.
  const before = taxPack(w, doc, CASE.input.year - 1)
  assert.deepEqual(before.labels.map(l => l.bills.map(x => x.bill.id)), [[1]])
  assert.equal(before.name, 'FY 2024–25')
  // A shared bill counts whole: the pack is the bills as recorded.
  const shared = CASE.input.billShares.map(x => x.billId).filter(id => ids.includes(id))
  assert.ok(shared.length > 0)
  for (const id of shared) {
    const line = pack.labels.flatMap(l => l.bills).find(x => x.bill.id === id)
    assert.equal(line.counted, Math.round(line.bill.amountCents * line.bill.rate))
  }
})

test('a labelled income is listed with its label but not in the total, which never goes below 0', () => {
  const doc = caseDoc(CASE.input)
  const w = new Wallet(doc)
  const pack = taxPack(w, doc, CASE.input.year)
  const incomes = pack.labels.flatMap(l => l.bills).filter(x => x.bill.type === INCOME)
  assert.ok(incomes.length > 0)
  for (const x of incomes) assert.equal(x.counted, null)
  for (const l of pack.labels) {
    assert.ok(l.total >= 0, l.kind.name)
    assert.equal(l.total, l.bills.filter(x => x.bill.type === EXPENSE).reduce((sum, x) => sum + x.counted, 0))
  }
  // A label with only an income totals 0.
  const only = incomes[0].bill
  doc.bills.find(b => b.id === only.id).taxId = 77
  doc.taxKinds = [...doc.taxKinds, { id: 77, name: 'Side work', sort: 9 }]
  const again = taxPack(new Wallet(doc), doc, CASE.input.year)
  assert.deepEqual(again.labels.find(l => l.kind.id === 77).total, 0)
  // Its CSV row leaves Counted empty.
  const row = packCsv(pack, w).split('\r\n').find(r => r.startsWith('Bill,') && r.includes(`,${only.currency},,`))
  assert.ok(row, 'an income row with Counted empty')
})

test('a calendar financial year names its files by the year alone', () => {
  const doc = caseDoc({ ...CASE.input, settings: { ...CASE.input.settings, fyStartMonth: 1 } })
  const w = new Wallet(doc)
  assert.equal(packName(2026, w.rules), 'xrnwal-tax-2026')
  assert.equal(taxPack(w, doc, 2026).name, 'FY 2026')
})

test('receipt names keep to what a file name can hold, and take a number when taken', () => {
  assert.equal(fileWords('  a/b\\c:d*e?f"g<h>i|j\tk\u0001l  '), 'a b c d e f g h i j k l')
  assert.equal(fileWords('x'.repeat(59) + ' yz'), 'x'.repeat(59))
  assert.equal(fileWords(null), '')
  assert.equal(extensionOf('a.JPEG'), 'jpeg')
  assert.equal(extensionOf('photo'), 'jpg')
  assert.equal(extensionOf('a.toolong'), 'jpg')
  assert.equal(extensionOf('a.b-c'), 'jpg')
  assert.equal(extensionOf('x.'), 'jpg')
  // Three bills of one day, amount and note: the second and third get (2) and (3), in any case.
  const doc = caseDoc(CASE.input)
  for (const b of doc.bills) if (b.id === 5) b.note = 'TRAIN to conference'
  doc.bills.push({ ...doc.bills.find(b => b.id === 4), id: 50 })
  const w = new Wallet(doc)
  const names = receiptNames(taxPack(w, doc, 2025), w)
  assert.equal(names.get(4), '2025-09-15 12.50 Train to conference.jpg')
  assert.equal(names.get(5), '2025-09-15 12.50 TRAIN to conference (2).jpg')
  assert.equal(names.get(50), '2025-09-15 12.50 Train to conference (3).jpg')
  // A bill with no note and no category is a Bill.
  doc.bills.find(b => b.id === 6).categoryId = null
  const w2 = new Wallet(doc)
  assert.equal(receiptNames(taxPack(w2, doc, 2025), w2).get(6), '2026-02-01 349.00 Bill.webp')
})

test('a pack can be for any year from the oldest bill\'s to next year\'s, two at least', () => {
  const doc = caseDoc(CASE.input)
  const w = new Wallet(doc)
  const fy = d => fyOf(d, w.rules)
  assert.deepEqual(packYears(w, D(2026, 11, 20), fy), [2027, 2026, 2025, 2024])
  const empty = new Wallet({ ...doc, bills: [] })
  assert.deepEqual(packYears(empty, D(2026, 11, 20), fy), [2027, 2026, 2025])
})

test('the made-up wallet\'s pack: its labels, receipts and the one with none', () => {
  const doc = nextDoc(TODAY)
  const w = new Wallet(doc)
  const pack = taxPack(w, doc, fyOf(TODAY, w.rules))
  const by = Object.fromEntries(pack.labels.map(l => [l.kind.name, l]))
  assert.deepEqual(Object.keys(by), ['Work', 'Study', 'Donations'])
  assert.equal(by.Study.total, 34900)
  assert.equal(by.Donations.total, 5000)
  // The food bank gift has no photo.
  assert.equal(pack.missing, pack.labels.flatMap(l => l.bills).filter(x => !x.bill.photo).length)
  assert.ok(pack.missing >= 1)
  assert.deepEqual(taxKindsOf(doc).map(t => t.name), ['Work', 'Study', 'Donations'])
  assert.equal(taxKindOf(doc, doc.taxKinds[1].id).name, 'Study')
  assert.equal(taxKindOf(doc, null), null)
})

// ---- the zip ----

/** The entries of a zip as a reader finds them through its central directory. */
function readZip(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const end = bytes.length - 22
  assert.equal(view.getUint32(end, true), 0x06054b50)
  const count = view.getUint16(end + 10, true)
  let at = view.getUint32(end + 16, true)
  assert.equal(at + view.getUint32(end + 12, true), end)
  const out = []
  for (let i = 0; i < count; i++) {
    assert.equal(view.getUint32(at, true), 0x02014b50)
    const flags = view.getUint16(at + 8, true)
    const method = view.getUint16(at + 10, true)
    const time = view.getUint16(at + 12, true)
    const date = view.getUint16(at + 14, true)
    const crc = view.getUint32(at + 16, true)
    const size = view.getUint32(at + 20, true)
    const nameLength = view.getUint16(at + 28, true)
    const local = view.getUint32(at + 42, true)
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength))
    assert.equal(view.getUint32(local, true), 0x04034b50)
    assert.equal(view.getUint32(local + 14, true), crc)
    const localName = view.getUint16(local + 26, true)
    const data = bytes.subarray(local + 30 + localName + view.getUint16(local + 28, true), local + 30 + localName + size)
    out.push({ name, flags, method, time, date, crc, data })
    at += 46 + nameLength
  }
  return out
}

test('CRC-32 is the one zip uses', () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926)
  assert.equal(crc32(new Uint8Array()), 0)
  const bytes = new Uint8Array(5000).map((_, i) => (i * 7919) % 251)
  assert.equal(crc32(bytes), zlibCrc(bytes))
})

test('the zip keeps each file as it is, with its name in UTF-8, its CRC and its day', () => {
  const a = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3])
  const b = new TextEncoder().encode('receipt')
  const zip = zipStored([{ name: '2026-07-03 189.00 Tàu.png', bytes: a, day: D(2026, 7, 3) }, { name: 'b.jpg', bytes: b, day: D(1979, 1, 1) }])
  const entries = readZip(zip)
  assert.deepEqual(entries.map(e => e.name), ['2026-07-03 189.00 Tàu.png', 'b.jpg'])
  assert.deepEqual([...entries[0].data], [...a])
  assert.deepEqual([...entries[1].data], [...b])
  for (const e of entries) {
    assert.equal(e.method, 0)
    assert.equal(e.flags, 0x0800)
    assert.equal(e.time, 0)
    assert.equal(e.crc, crc32(e.data))
  }
  assert.equal(entries[0].date, ((2026 - 1980) << 9) | (7 << 5) | 3)
  assert.equal(dosDate(D(1979, 1, 1)), (1 << 5) | 1)
  // The same entries give the same bytes.
  assert.deepEqual([...zipStored([{ name: 'b.jpg', bytes: b, day: D(2026, 1, 2) }])], [...zipStored([{ name: 'b.jpg', bytes: b, day: D(2026, 1, 2) }])])
  // An empty zip is only its end.
  assert.equal(zipStored([]).length, 22)
})

// ---- Filter by tax label ----

test('Filter by tax label finds bills with any label chosen, and its address keeps them', () => {
  const doc = nextDoc(TODAY)
  const w = new Wallet(doc)
  const [work, study] = doc.taxKinds
  const q = { ...emptyQuery(), taxKinds: [work.id, study.id] }
  const found = applyQuery(w, q)
  assert.ok(found.length > 0)
  assert.ok(found.every(b => b.taxId === work.id || b.taxId === study.id))
  assert.equal(found.length, doc.bills.filter(b => b.taxId === work.id || b.taxId === study.id).length)
  assert.equal(filtersSet(q), 1)
  assert.ok(!isEmptyQuery(q))
  const hash = filterHash(q)
  assert.match(hash, new RegExp(`tax=${work.id}/tax=${study.id}`))
  assert.deepEqual(queryOfArgs(hash.replace(/^#\/filter\//, '').split('/')).taxKinds, [work.id, study.id])
  // A query kept from before the labels (a saved view's) still reads, as none chosen.
  const old = emptyQuery()
  delete old.taxKinds
  assert.ok(isEmptyQuery(old))
  assert.equal(filtersSet(old), 0)
  assert.equal(applyQuery(w, old).length, applyQuery(w, emptyQuery()).length)
  assert.equal(filterHash(old), filterHash(emptyQuery()))
})

// ---- the edits ----

const run = (doc, edit, now = at(TODAY, 9 * 60)) => applyEdit(doc, edit, now)

test('labels are made, renamed, put in order and deleted, two of one name refused', () => {
  let doc = nextDoc(TODAY)
  const r = run(doc, { kind: 'taxKind.save', name: '  Rental  ' })
  doc = r.doc
  const rental = doc.taxKinds.find(t => t.id === r.id)
  assert.deepEqual({ name: rental.name, sort: rental.sort }, { name: 'Rental', sort: 3 })
  assert.throws(() => run(doc, { kind: 'taxKind.save', name: 'work' }), e => e instanceof EditProblem && e.code === 'taxName')
  doc = run(doc, { kind: 'taxKind.save', id: rental.id, name: 'Rental property' }).doc
  assert.equal(taxKindOf(doc, rental.id).name, 'Rental property')
  // Renaming to its own name in other letters is no clash.
  doc = run(doc, { kind: 'taxKind.save', id: rental.id, name: 'RENTAL property' }).doc
  const ids = taxKindsOf(doc).map(t => t.id)
  doc = run(doc, { kind: 'taxKind.reorder', ids: [...ids].reverse() }).doc
  assert.deepEqual(taxKindsOf(doc).map(t => t.id), [...ids].reverse())
  // Deleting Donations takes it off its bills and Charity.
  const donations = doc.taxKinds.find(t => t.name === 'Donations')
  const had = doc.bills.filter(b => b.taxId === donations.id).map(b => b.id)
  assert.ok(had.length)
  doc = run(doc, { kind: 'taxKind.delete', id: donations.id }).doc
  assert.ok(!doc.taxKinds.some(t => t.id === donations.id))
  // Taken off as null, which reads as none: a change can't take a field out of a row.
  for (const id of had) assert.equal(doc.bills.find(b => b.id === id).taxId, null)
  assert.equal(doc.categories.find(c => c.name === 'Charity').taxId, null)
  assert.ok(!doc.bills.some(b => b.taxId === donations.id) && !doc.categories.some(c => c.taxId === donations.id))
})

test('a category gives its label to its new bills, and to its subcategories\' new bills', () => {
  let doc = nextDoc(TODAY)
  const [work, , donations] = doc.taxKinds
  const charity = doc.categories.find(c => c.name === 'Charity')
  assert.equal(categoryTax(doc, charity.id), donations.id)
  const w = new Wallet(doc)
  const form = { type: EXPENSE, categoryId: charity.id, accountId: 2, amountCents: 2000, currency: 'AUD', note: 'Shelter', ledgerId: 1, inBudget: true, tagIds: [] }
  const added = run(doc, { kind: 'add', form })
  assert.equal(added.doc.bills.find(b => b.id === added.id).taxId, donations.id)
  // Picked by hand: none, or another.
  const none = run(doc, { kind: 'add', form: { ...form, taxId: null } })
  assert.ok(!('taxId' in none.doc.bills.find(b => b.id === none.id)))
  const other = run(doc, { kind: 'add', form: { ...form, taxId: work.id } })
  assert.equal(other.doc.bills.find(b => b.id === other.id).taxId, work.id)
  // A subcategory without its own takes its parent's.
  doc = copy(doc)
  doc.categories.push({ id: 900, type: 0, name: 'Gifts', icon: '🎁', parentId: charity.id, active: true, sort: 0 })
  assert.equal(categoryTax(doc, 900), donations.id)
  // Category edits: on, off; a label that isn't there refused.
  doc = run(doc, { kind: 'category.tax', id: 900, taxId: work.id }).doc
  assert.equal(categoryTax(doc, 900), work.id)
  doc = run(doc, { kind: 'category.tax', id: charity.id, taxId: null }).doc
  assert.equal(doc.categories.find(c => c.id === charity.id).taxId, null)
  assert.equal(categoryTax(doc, charity.id), null)
  assert.throws(() => run(doc, { kind: 'category.tax', id: 900, taxId: 123 }), EditProblem)
  // A transfer never takes one.
  const t = run(doc, { kind: 'add', form: { type: 2, accountId: 2, toAccountId: 3, amountCents: 100, currency: 'AUD', note: '', ledgerId: 1, taxId: work.id, tagIds: [] } })
  assert.ok(!('taxId' in t.doc.bills.find(b => b.id === t.id)))
  assert.equal(new Wallet(added.doc).billById.get(added.id).taxId, donations.id)
  assert.equal(formOf(new Wallet(added.doc), new Wallet(added.doc).billById.get(added.id)).taxId, donations.id)
})

test('a bill\'s label is changed and taken off by an update; one deleted meanwhile is dropped', () => {
  let doc = nextDoc(TODAY)
  const [work, study] = doc.taxKinds
  const bill = doc.bills.find(b => b.taxId === work.id)
  doc = run(doc, { kind: 'update', id: bill.id, changed: { taxId: study.id } }).doc
  assert.equal(doc.bills.find(b => b.id === bill.id).taxId, study.id)
  doc = run(doc, { kind: 'update', id: bill.id, changed: { taxId: null } }).doc
  assert.equal(doc.bills.find(b => b.id === bill.id).taxId, null)
  assert.equal(new Wallet(doc).billById.get(bill.id).taxId, null)
  // Changing the note leaves the label alone; changing the category too (only new bills follow one).
  const charity = doc.categories.find(c => c.name === 'Charity')
  doc = run(doc, { kind: 'update', id: bill.id, changed: { taxId: work.id } }).doc
  doc = run(doc, { kind: 'update', id: bill.id, changed: { note: 'Other', categoryId: charity.id } }).doc
  assert.equal(doc.bills.find(b => b.id === bill.id).taxId, work.id)
  // A label deleted after the editor opened isn't put back.
  const gone = run(doc, { kind: 'taxKind.delete', id: study.id }).doc
  const r = run(gone, { kind: 'update', id: bill.id, changed: { taxId: study.id } }).doc
  assert.equal(r.bills.find(b => b.id === bill.id).taxId, null)
  // Made a transfer, it has none.
  const moved = run(doc, { kind: 'update', id: bill.id, changed: { type: 2, toAccountId: 3 } }).doc
  assert.equal(moved.bills.find(b => b.id === bill.id).taxId, null)
})
