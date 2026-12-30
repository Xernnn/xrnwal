// Export Data and Import Data against the phone's rules (domain/Csv.kt, data/Transfer.kt's BillCsv,
// Repository.importRows): the file the phone would write, the rows it would read, and what an import
// adds, makes and skips.
//
//     node --test web/test/csv.test.mjs

// Bills read from a file land in the laptop's zone, as the phone's land in its own: one with no
// summer time, so every run reads the same.
process.env.TZ = 'Pacific/Guam'

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { accountCurrencies, alreadyIn, cellText, exportBills, exportQuery, javaDouble, javaDoubleOrNull, localText, missingRates, parseCsv, parseDate, readBills, template, writeBills, writeCsv } from '../lib/csv.js'
import { applyEdit, PROBLEMS } from '../lib/doc.js'
import { EditProblem } from '../lib/edits.js'
import { dayOf } from '../lib/periods.js'
import { EXPENSE, INCOME, TRANSFER, Wallet } from '../lib/wallet.js'
import { increasing, isNewId, richDoc, sampleDoc, withoutIds } from './sample.mjs'

const today = dayOf(2026, 12, 17)
const emptyWallet = (settings = {}) => ({ version: 3, settings: JSON.stringify({ baseCurrency: 'AUD', ...settings }), ledgers: [], accounts: [], categories: [], tags: [], bills: [], billTags: [], rates: [] })
const refusal = (fn, text) => assert.throws(fn, e => e instanceof EditProblem && PROBLEMS[e.code] === text)
const everything = w => exportBills(w, exportQuery(w, today + 400))

test('CSV cells are quoted, doubled and split as RFC 4180 has it', () => {
  const rows = [['plain', 'with, comma', 'with "quote"', 'two\nlines', ''], ['a', 'b\r\nc', '"', ' ', 'z']]
  const text = writeCsv(rows)
  assert.ok(text.startsWith('\uFEFF'))
  assert.equal(text, '\uFEFFplain,"with, comma","with ""quote""","two\nlines",\r\na,"b\r\nc","""", ,z\r\n')
  assert.deepEqual(parseCsv(text), rows)
  // Blank rows go; a last row without a line end stays; CR alone ends a row.
  assert.deepEqual(parseCsv('a,b\r\n,\r\n  \n\rc,d\re,f'), [['a', 'b'], ['c', 'd'], ['e', 'f']])
})

// The cells the phone's tests check too.
const guarded = JSON.parse(readFileSync(new URL('../../docs/cases/csv-guard.json', import.meta.url), 'utf8')).cells

test('a cell a spreadsheet would work out is written behind a guard, and a number is not', () => {
  assert.ok(guarded.length >= 25)
  for (const { text, written } of guarded) {
    assert.equal(writeCsv([['x', text, 'y']]), `\uFEFFx,${written},y\r\n`, JSON.stringify(text))
    const cell = parseCsv(writeCsv([['x', text, 'y']]))[0][1]
    assert.equal(cellText(cell), text)
    // Versions before the guard trim every cell, and that is enough to be rid of it.
    assert.equal(cell.trim(), text.trim())
    assert.ok(!/^[=+@\t\r]/.test(cell), JSON.stringify(text))
  }
})

test('bills whose notes and names look like formulas come back the same, and are known as already here', () => {
  for (const { text } of guarded.filter(c => c.text !== '')) {
    const doc = sampleDoc(today)
    const w = new Wallet({
      ...doc,
      ledgers: doc.ledgers.map(l => (l.id === 1 ? { ...l, name: text } : l)),
      categories: doc.categories.map(c => (c.name === 'Food' || c.name === 'Coffee' ? { ...c, name: text } : c)),
      bills: doc.bills.map(b => ({ ...b, note: text }))
    })
    const file = writeBills(w, everything(w))
    const { rows, skipped, source } = readBills(file, 'AUD')
    assert.deepEqual([rows.length, skipped, source], [w.bills.length, [], 'app'])
    assert.ok(rows.every(r => r.note === text), JSON.stringify(text))
    assert.ok(rows.some(r => r.category === text && r.subcategory === text))
    assert.equal(alreadyIn(w, rows), rows.length)
    const back = new Wallet(applyEdit(emptyWallet(), { kind: 'import.rows', rows }).doc)
    assert.equal(writeBills(back, everything(back)), file)
  }
})

test('a file from before the guard, and one from another app, are read as they were', () => {
  const header = 'Date,Time,Type,Category,Subcategory,Amount,Currency,Rate,Account,To Account,Fee,Ledger,Tags,Note,In Budget'
  const old = readBills(`${header}\r\n2026-11-01,12:30:00,Expense,+Food,,18.95,AUD,1.0,@home,,0.00,Daily,-a;b,=1+1,Yes\r\n`, 'AUD').rows[0]
  assert.deepEqual([old.category, old.account, old.tags, old.note], ['+Food', '@home', ['-a', 'b'], '=1+1'])
  const other = readBills('Date,Amount,Category,Note\n2026-11-01,\u00A0-5.00,\u00A0\u00A0Food,\u00A0- milk\n', 'AUD').rows[0]
  assert.deepEqual([other.cents, other.type, other.category, other.note], [500, EXPENSE, 'Food', '- milk'])
})

test('a rate is written as Kotlin writes a Double, and read as it reads one', () => {
  for (const [x, text] of [[1, '1.0'], [1.52, '1.52'], [0.0000588, '5.88E-5'], [1e7, '1.0E7'], [0.001, '0.001'], [0.000999, '9.99E-4'],
    [1234567, '1234567.0'], [12345678.9, '1.23456789E7'], [0.1 + 0.2, '0.30000000000000004'], [1 / 1.52, '0.6578947368421053']]) {
    assert.equal(javaDouble(x), text, String(x))
    assert.equal(javaDoubleOrNull(text), x, text)
  }
  assert.equal(javaDoubleOrNull('2d'), 2)
  assert.equal(javaDoubleOrNull(''), null)
  assert.equal(javaDoubleOrNull('1.2.3'), null)
  assert.ok(Number.isNaN(javaDoubleOrNull('NaN')))
})

test('dates are read in the formats the phone reads, as java.time resolves them', () => {
  const t = (date, time = '') => {
    const r = parseDate(date, time)
    return r && localText(r)
  }
  assert.equal(t('2026-11-01', '12:30:05'), '2026-11-01T12:30:05')
  assert.equal(t('2026-11-01 12:30'), '2026-11-01T12:30')
  assert.equal(t('2026/11/01 12:30:00'), '2026-11-01T12:30')
  assert.equal(t('2026/11/01'), '2026-11-01T00:00')
  assert.equal(t('01/11/2026', '07:45'), '2026-11-01T07:45')
  assert.equal(t('01/11/2026'), '2026-11-01T00:00')
  assert.equal(t('20261101'), '2026-11-01T00:00')
  // SMART: a day past the month's end is its last; 24:00 is the next midnight.
  assert.equal(t('2026-02-30'), '2026-02-28T00:00')
  assert.equal(t('2028-02-31'), '2028-02-29T00:00')
  assert.equal(t('2026-12-31 24:00'), '2027-01-01T00:00')
  for (const bad of ['2026-13-01', '2026-11-32', '2026-1-5', '2026-11-01 12:60', '2026-11-01T12:30', '11/01/26', 'yesterday', '']) assert.equal(t(bad), null, bad)
})

test('Export writes every bill as the phone does: columns, quoting, dates and numbers', () => {
  const w = new Wallet(sampleDoc(today))
  const text = writeBills(w, everything(w))
  const lines = text.slice(1).split('\r\n')
  assert.equal(lines[0], 'Date,Time,Type,Category,Subcategory,Amount,Currency,Rate,Account,To Account,Fee,Ledger,Tags,Note,In Budget')
  assert.equal(lines.length, 13 + 2, 'every bill and the last line end')
  // Oldest first; a subcategory under its parent with its tag; a transfer with its fee; the dong's rate.
  assert.equal(lines[1], '2026-11-03,09:00:00,Income,Salary,,4200.00,AUD,1.0,Everyday,,0.00,Daily,,Pay,Yes')
  assert.equal(lines[5], '2026-12-02,12:15:00,Expense,Food,Coffee,14.50,AUD,1.0,Everyday,,0.00,Daily,Work,Lunch with team,Yes')
  assert.ok(lines.includes('2026-12-04,20:10:00,Transfer,,,200.00,AUD,1.0,Everyday,Cash,1.50,Daily,,,Yes'))
  assert.ok(lines.includes('2026-12-05,13:00:00,Expense,Gaming,,69.99,AUD,1.0,Everyday,,0.00,Daily,,Game,No'))
  assert.ok(lines.includes('2026-12-06,10:30:00,Expense,Food,Noodles,25000.00,VND,5.88E-5,Dong wallet,,0.00,Daily,,Pho,Yes'))
  // A note with a comma or a quote is quoted as the phone quotes it.
  const doc = sampleDoc(today)
  doc.bills[0].note = 'Pay, "December"'
  assert.ok(writeBills(new Wallet(doc), everything(new Wallet(doc))).includes(',"Pay, ""December""",Yes\r\n'))
})

test("Export's choices narrow the bills as the phone's do, oldest first", () => {
  const w = new Wallet(sampleDoc(today))
  const q = exportQuery(w, today)
  assert.equal(q.start, dayOf(2026, 11, 3), 'from the oldest bill')
  assert.equal(q.end, today)
  const notes = query => exportBills(w, { ...q, ...query }).map(b => b.id)
  assert.deepEqual(notes({}), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13])
  assert.deepEqual(notes({ categories: [1] }), [2, 5, 6, 11, 13], 'Food takes Coffee and Noodles with it')
  assert.deepEqual(notes({ accounts: [1] }), [6, 9, 12, 13], 'either side of a transfer')
  assert.deepEqual(notes({ tags: [2] }), [12])
  assert.deepEqual(notes({ types: [INCOME, TRANSFER] }), [1, 4, 9, 12])
  assert.deepEqual(notes({ start: dayOf(2026, 12, 6), end: dayOf(2026, 12, 7) }), [11, 12])
  assert.deepEqual(notes({ ledgers: [2] }), [])
})

test('a file the page wrote reads back as the same bills, and imports as them', () => {
  const w = new Wallet(richDoc(today))
  const text = writeBills(w, everything(w))
  const read = readBills(text, 'AUD')
  assert.equal(read.source, 'app')
  assert.deepEqual(read.skipped, [])
  assert.equal(read.rows.length, w.bills.length)
  const { doc, id } = applyEdit(emptyWallet(), { kind: 'import.rows', rows: read.rows })
  assert.equal(id, w.bills.length, 'every bill added')
  const back = new Wallet(doc)
  // Written again, the imported wallet gives the same file: dates, amounts, rates, names, tags and all.
  assert.equal(writeBills(back, everything(back)), text)
  assert.deepEqual(withoutIds(doc.ledgers), [{ name: 'Daily', cover: 0, currency: 'AUD', sort: 0, archived: false }])
  assert.ok(isNewId(doc.ledgers[0].id))
  assert.equal(doc.accounts.find(a => a.name === 'Dong wallet').currency, 'VND', 'every bill of it in dong')
  assert.equal(doc.accounts.find(a => a.name === 'Everyday').currency, 'AUD')
  assert.deepEqual(doc.rates, [{ code: 'VND', rate: 0.0000588, sort: 0 }])
  const coffee = doc.categories.find(c => c.name === 'Coffee')
  assert.equal(doc.categories.find(c => c.id === coffee.parentId).name, 'Food')
  assert.equal(coffee.icon, '⭐', 'no seed category of that name')
  assert.equal(doc.categories.find(c => c.name === 'Salary').icon, '👛', "the seed's icon for a name it has")
  // New ids, in order, bill tags by bill then tag, as the phone writes them.
  assert.ok(doc.bills.every(b => isNewId(b.id)) && increasing(doc.bills.map(b => b.id)))
  assert.deepEqual(doc.billTags, [...doc.billTags].sort((a, b) => a.billId - b.billId || a.tagId - b.tagId))
  // Nothing fixed into an account in another currency, a photo or a rule: the phone's import sets none.
  assert.ok(doc.bills.every(b => b.toAmountCents === null && b.photo === null && b.recurringId === null && b.offsetSeconds === 36000))
  // Twice adds nothing.
  assert.equal(applyEdit(doc, { kind: 'import.rows', rows: read.rows }).id, 0)
  assert.equal(alreadyIn(back, read.rows), read.rows.length)
})

test('import skips a bill already in by date, amount, note and type, each stored bill answering for one row', () => {
  const doc = sampleDoc(today)
  const w = new Wallet(doc)
  const coffee = w.billById.get(13) // today 09:20, 4.80, Flat white
  const text = writeBills(w, [coffee, coffee, coffee])
  const { rows } = readBills(text, 'AUD')
  assert.equal(rows.length, 3)
  assert.equal(alreadyIn(w, rows), 1)
  const out = applyEdit(doc, { kind: 'import.rows', rows })
  assert.equal(out.id, 2, 'the stored one answers for one row; the file had two more')
  assert.equal(out.doc.bills.filter(b => b.note === 'Flat white').length, 3)
  // A second minute, another note or type, or a written zone of another place: each a bill of its own.
  const moved = readBills(text.replace(/09:20:00/g, '09:20:01'), 'AUD').rows
  assert.equal(alreadyIn(w, moved), 0)
  assert.equal(alreadyIn(w, readBills(text.replace(/Flat white/g, 'Latte'), 'AUD').rows), 0)
  assert.equal(alreadyIn(w, readBills(text.replace(/Expense/g, 'Income'), 'AUD').rows), 0)
})

test('import makes the ledgers, accounts, categories, tags and rates it has not seen, and reuses the rest', () => {
  const doc = sampleDoc(today)
  const file = writeCsv([
    ['Date', 'Time', 'Type', 'Category', 'Subcategory', 'Amount', 'Currency', 'Rate', 'Account', 'To Account', 'Fee', 'Ledger', 'Tags', 'Note', 'In Budget'],
    ['2026-12-10', '10:00:00', 'Expense', 'food', 'Bakery', '7.20', 'AUD', '', 'cash ', '', '', 'daily', 'work;Holiday', 'Bun', 'Yes'],
    ['2026-12-11', '11:00:00', 'Expense', 'Travel', '', '30', 'USD', '', 'Card US', '', '', 'Trip', 'holiday', 'Taxi', 'no'],
    ['2026-12-12', '12:00:00', 'Expense', 'Travel', '', '1000', 'JPY', '0.0102', 'Card US', '', '', '', 'Holiday|Work', 'Ramen', ''],
    ['2026-12-13', '13:00:00', 'Transfer', 'Ignored', '', '50', 'AUD', '', 'Everyday', 'New saver', '0.5', '', '', '', '']
  ])
  const { rows, skipped } = readBills(file, 'AUD')
  assert.deepEqual(skipped, [])
  assert.deepEqual(missingRates(rows, 'AUD', new Set(['USD', 'VND'])), [])
  const before = { ledgers: doc.ledgers.length, accounts: doc.accounts.length, categories: doc.categories.length, tags: doc.tags.length }
  const { doc: out, id } = applyEdit(doc, { kind: 'import.rows', rows })
  assert.equal(id, 4)
  const added = out.bills.slice(-4)
  // Names are matched whatever their case (an account's spaces trimmed); a blank ledger is General.
  assert.equal(added[0].ledgerId, 1)
  assert.equal(added[0].accountId, 1)
  assert.equal(out.categories.find(c => c.id === added[0].categoryId).name, 'Bakery')
  assert.equal(out.categories.find(c => c.id === added[0].categoryId).parentId, 1, 'under the Food it had')
  assert.deepEqual(withoutIds(out.ledgers.slice(before.ledgers)), [{ name: 'General', cover: 0, currency: 'AUD', sort: 0, archived: false }], 'daily and Trip were there')
  assert.equal(added[1].ledgerId, 2)
  // Card US's bills are in dollars and yen: not one currency, so the base.
  assert.deepEqual(withoutIds(out.accounts.slice(before.accounts)), [
    { name: 'Card US', kind: 0, icon: '💳', color: 0xff3a3a3f, currency: 'AUD', openingCents: 0, note: '', includeInTotal: true, archived: false, sort: 0 },
    { name: 'New saver', kind: 0, icon: '💳', color: 0xff3a3a3f, currency: 'AUD', openingCents: 0, note: '', includeInTotal: true, archived: false, sort: 0 }
  ])
  assert.ok(out.accounts.slice(before.accounts).every(a => isNewId(a.id)))
  assert.ok(added.every(b => isNewId(b.id)) && increasing(added.map(b => b.id)))
  assert.deepEqual(out.categories.slice(before.categories).map(c => [c.name, c.type, c.parentId, c.icon, c.sort]), [
    ['Bakery', EXPENSE, 1, '⭐', before.categories],
    ['Travel', EXPENSE, null, '⭐', before.categories + 1]
  ])
  assert.deepEqual(out.tags.slice(before.tags).map(t => [t.name, t.color, t.sort]), [['Holiday', 0xffffb300, 0]])
  // A rate from the file for a currency the wallet lacks goes in after the others.
  assert.deepEqual(out.rates, [{ code: 'JPY', rate: 0.0102, sort: 2 }, { code: 'USD', rate: 1.52, sort: 0 }, { code: 'VND', rate: 0.0000588, sort: 1 }])
  assert.equal(added[1].rate, 1.52, "a row with no rate takes the wallet's")
  assert.equal(added[1].inBudget, false)
  assert.equal(added[2].rate, 0.0102)
  assert.equal(added[2].inBudget, true, 'an empty cell counts')
  // A transfer has no category, keeps its fee, and makes its receiving account.
  assert.deepEqual([added[3].type, added[3].categoryId, added[3].accountId, added[3].feeCents], [TRANSFER, null, 2, 50])
  assert.equal(out.accounts.find(a => a.id === added[3].toAccountId).name, 'New saver')
  // Tags: each named once on a bill, matched whatever the case.
  const tagsOf = billId => out.billTags.filter(t => t.billId === billId).map(t => out.tags.find(x => x.id === t.tagId).name)
  assert.deepEqual(tagsOf(added[0].id), ['Work', 'Holiday'])
  assert.deepEqual(tagsOf(added[2].id), ['Work', 'Holiday'])
})

test('an account made by an import takes the one currency its bills share, else the base', () => {
  const rows = [{ account: ' Card ', currency: 'USD' }, { account: 'card', currency: 'USD' }, { account: 'Mixed', currency: 'USD' }, { account: 'mixed', currency: 'EUR' }, { account: '  ', currency: 'JPY' }]
  assert.deepEqual([...accountCurrencies(rows, 'AUD')], [['card', 'USD'], ['mixed', 'AUD']])
})

test('a foreign currency with no rate blocks the import until one is added', () => {
  const doc = sampleDoc(today)
  const file = 'Date,Amount,Currency,Note\r\n2026-12-01,10,EUR,a\r\n2026-12-02,5,GBP,b\r\n2026-12-03,5,USD,c\r\n2026-12-04,5,CHF,d\r\n'
  const { rows } = readBills(file, 'AUD')
  const withRate = rows.map(r => (r.currency === 'CHF' ? { ...r, rate: 1.7 } : r))
  assert.deepEqual(missingRates(withRate, 'AUD', new Set(['USD', 'VND'])), ['EUR', 'GBP'])
  refusal(() => applyEdit(doc, { kind: 'import.rows', rows: withRate }), 'No exchange rate: EUR, GBP')
  const rated = applyEdit(applyEdit(doc, { kind: 'rate.save', code: 'EUR', rate: 1.65 }).doc, { kind: 'rate.save', code: 'GBP', rate: 1.92 }).doc
  const out = applyEdit(rated, { kind: 'import.rows', rows: withRate })
  assert.equal(out.id, 4)
  assert.deepEqual(out.doc.bills.slice(-4).map(b => [b.currency, b.rate]), [['EUR', 1.65], ['GBP', 1.92], ['USD', 1.52], ['CHF', 1.7]])
})

test('the general template reads as three bills of each kind and imports into any wallet', () => {
  const text = template()
  assert.equal(text, '\uFEFFDate,Time,Type,Category,Subcategory,Amount,Currency,Rate,Account,To Account,Fee,Ledger,Tags,Note,In Budget\r\n' +
    '2026-11-01,12:30:00,Expense,Food,,18.95,AUD,1,Cash,,0,General,,Lunch,Yes\r\n' +
    '2026-11-02,09:00:00,Income,Salary,,650,AUD,1,Cash,,0,General,,Pay,Yes\r\n' +
    '2026-11-03,10:00:00,Transfer,,,100,AUD,1,Cash,Savings,0,General,,,Yes\r\n')
  const { rows, source } = readBills(text, 'AUD')
  assert.equal(source, 'app')
  assert.deepEqual(rows.map(r => [r.type, r.cents, r.category, r.account, r.toAccount, r.ledger]), [
    [EXPENSE, 1895, 'Food', 'Cash', '', 'General'], [INCOME, 65000, 'Salary', 'Cash', '', 'General'], [TRANSFER, 10000, '', 'Cash', 'Savings', 'General']
  ])
  const out = applyEdit(sampleDoc(today), { kind: 'import.rows', rows })
  assert.equal(out.id, 3)
  assert.deepEqual(out.doc.ledgers.map(l => l.name), ['Daily', 'Trip', 'General'])
  assert.equal(out.doc.bills.at(-3).categoryId, 1, 'its Food')
  assert.equal(out.doc.bills.at(-2).categoryId, 30, 'its Salary')
  assert.deepEqual(out.doc.accounts.slice(5).map(a => a.name), ['Savings'])
})

test("another app's columns are found by name, its type by sign, a transfer's ends from its category", () => {
  const file = [
    'Exported by another app',
    '"Bill time","Primary category","Secondary category","Money","Remark","Payment account","Labels"',
    '2026/11/05 08:15,Food,Breakfast,-12.50,Toast,Card,a|b',
    '2026/11/06 18:00,Salary,,3000,,Card,',
    'not a date,Food,,5,,Card,',
    '2026/11/07 09:00,,,abc,,Card,'
  ].join('\n')
  const { rows, skipped, source } = readBills(file, 'AUD')
  assert.equal(source, 'other')
  assert.deepEqual(rows.map(r => [r.local, r.type, r.category, r.subcategory, r.cents, r.note, r.account, r.tags]), [
    ['2026-11-05T08:15', EXPENSE, 'Food', 'Breakfast', 1250, 'Toast', 'Card', ['a', 'b']],
    ['2026-11-06T18:00', INCOME, 'Salary', '', 300000, '', 'Card', []]
  ])
  assert.deepEqual(skipped, ['Line 5: unreadable date or amount', 'Line 6: unreadable date or amount'], 'counted as the file counts its lines')
  const transfer = readBills('Date,Type,Category,Amount\n2026-11-08,Transfer,"Cash\nSaver",40\n', 'AUD').rows[0]
  assert.deepEqual([transfer.type, transfer.category, transfer.account, transfer.toAccount], [TRANSFER, '', 'Cash', 'Saver'])
  // A dong amount's one mark is thousands; a dollar amount's is the decimal point.
  assert.equal(readBills('Date,Amount,Currency\n2026-11-08,"500.000",VND\n', 'AUD').rows[0].cents, 50000000)
  assert.equal(readBills('Date,Amount,Currency\n2026-11-08,"500,000",USD\n', 'AUD').rows[0].cents, 50000)
  assert.deepEqual(readBills('Name,Value\nx,1\n', 'AUD'), { rows: [], skipped: ['No date and amount columns found'], source: null })
})
