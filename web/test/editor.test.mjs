// The bill editor's rules against the phone's own tests (TemplatesTest, BillTimeTest, BaseEstimateTest,
// DomainTest's swap, LookTest's fittingSize and hourOf), and the edits around bills: templates kept
// once at the end of the row, deleted and put back, and a swapped transfer saved at its exchange.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { photoName } from '../lib/api.js'
import { applyEdit, PROBLEMS } from '../lib/doc.js'
import { baseEstimate, billLabel, fill, fittingSize, hourOf, minuteStops, named, newTagColour, noteSuggestions, photoFileName, photoSize, roundedToUnits, sameTemplate, sameTimeFor, stepMinute, swapped, templateIcon, templateLabel, templateOf, templateTags, timesOn, typedMinutes, uuid4, SAME_TIME_WINDOW_MILLIS } from '../lib/editor.js'
import { EditProblem } from '../lib/edits.js'
import { dayOf } from '../lib/periods.js'
import { TAG_COLORS } from '../lib/seed.js'
import { baseCents, Wallet } from '../lib/wallet.js'
import { isNewId, richDoc } from './sample.mjs'

/** A wallet of just these rows, in AUD, as a phone's Snapshot(...) in its tests. */
function walletOf({ accounts = [], categories = [], tags = [], bills = [], rates = [], templates = [] } = {}) {
  return new Wallet(docOf({ accounts, categories, tags, bills, rates, templates }))
}

function docOf({ accounts = [], categories = [], tags = [], bills = [], rates = [], templates = [] } = {}) {
  return {
    version: 3,
    settings: JSON.stringify({ baseCurrency: 'AUD' }),
    ledgers: [{ id: 1, name: 'General', cover: 0, currency: 'AUD', sort: 0 }, { id: 2, name: 'Trip', cover: 1, currency: 'AUD', sort: 1 }],
    accounts: accounts.map((a, i) => ({ kind: 0, icon: '💳', color: 0xff7c83fd, currency: 'AUD', openingCents: 0, includeInTotal: true, archived: false, sort: i, ...a })),
    categories: categories.map(c => ({ parentId: null, active: true, sort: 0, ...c })),
    tags,
    bills: bills.map(b => bill(b)),
    billTags: [],
    budgets: [],
    recurring: [],
    plans: [],
    deposits: [],
    rates,
    adjustments: [],
    templates
  }
}

function bill(fields) {
  return { id: 1, ledgerId: 1, type: 0, categoryId: null, accountId: null, toAccountId: null, amountCents: 1000, currency: 'AUD', rate: 1, feeCents: 0, toAmountCents: null, note: '', photo: null, atMillis: 0, inBudget: true, recurringId: null, offsetSeconds: 0, ...fields }
}

// ---- templates (TemplatesTest) ----

const food = { id: 1, type: 0, name: 'Food', icon: '🍔' }
const pay = { id: 2, type: 1, name: 'Salary', icon: '💰' }
const card = { id: 1, name: 'Card', currency: 'AUD' }
const dongWallet = { id: 2, name: 'Dong wallet', currency: 'VND' }
const oldCard = { id: 3, name: 'Old card', archived: true }
const work = { id: 4, name: 'Work', color: 0xff42a5f5, sort: 0 }
const shelf = walletOf({ accounts: [card, dongWallet, oldCard], categories: [food, pay], tags: [work] })
const coffee = bill({ id: 9, categoryId: food.id, accountId: card.id, amountCents: 550, note: ' Coffee ', photo: 'receipt.jpg', atMillis: 1_700_000_000_000, inBudget: false, recurringId: 3 })

test('a template keeps what the page holds but the date, the photo and the ledger', () => {
  assert.deepEqual(templateOf(coffee, [work.id, work.id], 2), {
    type: 0, categoryId: food.id, accountId: card.id, toAccountId: null, amountCents: 550, currency: 'AUD', feeCents: 0, note: 'Coffee', inBudget: false, tagIds: '4', sort: 2
  })
  // A transfer keeps its receiving account and fee, and has no category; an expense neither.
  const kept = templateOf({ ...coffee, type: 2, toAccountId: dongWallet.id, feeCents: 120 }, [])
  assert.deepEqual([kept.toAccountId, kept.feeCents, kept.categoryId], [dongWallet.id, 120, null])
  assert.equal(templateOf({ ...coffee, toAccountId: dongWallet.id, feeCents: 120 }).toAccountId, null)
  assert.equal(templateOf({ ...coffee, feeCents: 120 }).feeCents, 0)
  assert.equal(templateOf(coffee, [4, 1, 4]).tagIds, '4,1', 'in the order picked, each once')
})

test('a template fills the page with what the wallet still has', () => {
  const template = templateOf(coffee, [work.id, 77])
  const filled = fill(shelf, template)
  assert.deepEqual(filled, { type: 0, categoryId: food.id, accountId: card.id, toAccountId: null, amount: '5.5', currency: 'AUD', feeCents: 0, note: 'Coffee', inBudget: false, tagIds: [work.id] })
  // A category deleted, or of the other type, and an account archived or deleted are left to the page.
  const gone = fill(shelf, { ...template, categoryId: pay.id, accountId: oldCard.id })
  assert.deepEqual([gone.categoryId, gone.accountId], [null, null])
  assert.equal(fill(shelf, { ...template, categoryId: 99, accountId: 99 }).accountId, null)
  // A category put away is left out as well.
  const away = walletOf({ categories: [{ ...food, active: false }] })
  assert.equal(fill(away, template).categoryId, null)
  // A transfer's receiving account is checked the same way.
  const transfer = { type: 2, accountId: card.id, toAccountId: dongWallet.id, amountCents: 100_000, currency: 'AUD', feeCents: 50 }
  assert.equal(fill(shelf, transfer).toAccountId, dongWallet.id)
  assert.equal(fill(shelf, transfer).feeCents, 50)
  assert.equal(fill(shelf, { ...transfer, toAccountId: oldCard.id }).toAccountId, null)
  // Whole dong amounts come back as typed; a row from an older phone without its optional keys still reads.
  assert.equal(fill(shelf, { ...transfer, amountCents: 170_000_000, currency: 'VND' }).amount, '1700000')
  assert.deepEqual(fill(shelf, { type: 0, amountCents: 100, currency: 'AUD' }).tagIds, [])
  assert.deepEqual(templateTags({ tagIds: '4, 9,,x' }), [4, 9])
})

test('a template is named by its note, else its category, else its accounts', () => {
  const template = templateOf(coffee)
  assert.equal(templateLabel(shelf, template), 'Coffee')
  assert.equal(templateLabel(shelf, { ...template, note: '  ' }), 'Food')
  assert.equal(templateLabel(shelf, { ...template, note: '', categoryId: 99 }), 'Uncategorised')
  const transfer = { type: 2, accountId: card.id, toAccountId: dongWallet.id, amountCents: 1, currency: 'AUD', note: '' }
  assert.equal(templateLabel(shelf, transfer), 'Card » Dong wallet')
  assert.equal(templateLabel(shelf, { ...transfer, toAccountId: 99, accountId: null }), '? » Deleted')
})

test("a name and icon given to a template come first", () => {
  const template = { ...templateOf(coffee), id: 7 }
  const given = named(shelf, template, ' Morning cup ', '☕', 0)
  assert.deepEqual([templateLabel(shelf, given), templateIcon(shelf, given), fill(shelf, given).amount], ['Morning cup', '☕', '0'])
  // What it shows anyway isn't kept as its name, nor is an empty one.
  assert.deepEqual(named(shelf, given, 'Coffee', templateIcon(shelf, template), 550), { ...template, name: '', icon: '' })
  assert.equal(named(shelf, given, '  ', '☕', 550).name, '')
  assert.ok(sameTemplate({ ...given, amountCents: 550 }, template), 'the same bill under another name')
})

test('a template is changed in its place, and the templates put in order', () => {
  const doc = richDoc(today)
  const [first, second] = doc.templates
  const { doc: out } = applyEdit(doc, { kind: 'template.save', template: { ...first, name: 'Morning cup', sort: 9 } })
  assert.deepEqual([out.templates.length, out.templates[0].name, out.templates[0].sort], [doc.templates.length, 'Morning cup', first.sort ?? 0])
  const same = { ...second, id: first.id }
  assert.throws(() => applyEdit(doc, { kind: 'template.save', template: same }), e => e.code === 'templateKept')
  const { doc: moved } = applyEdit(doc, { kind: 'template.reorder', ids: [second.id, first.id] })
  assert.deepEqual(new Wallet(moved).templates.map(t => t.id), [second.id, first.id])
})

test('the same bill saved twice is one template', () => {
  const template = templateOf(coffee)
  assert.ok(sameTemplate({ ...template, id: 5, sort: 3 }, template))
  assert.ok(!sameTemplate({ ...template, amountCents: 600 }, template))
  assert.ok(!sameTemplate({ ...template, note: 'Tea' }, template))
  // A row stored without its defaults is the same as one written out in full.
  assert.ok(sameTemplate({ type: 0, amountCents: 550, currency: 'AUD' }, { type: 0, categoryId: null, accountId: null, toAccountId: null, amountCents: 550, currency: 'AUD', feeCents: 0, note: '', inBudget: true, tagIds: '' }))
})

// ---- times (BillTimeTest) ----

const day = dayOf(2026, 12, 8)
const at = (d, h, m, s = 0) => (d * 86400 + h * 3600 + m * 60 + s) * 1000
const groceries = { id: 1, name: 'Groceries', icon: '🛒', type: 0 }
const home = { id: 2, name: 'Household', icon: '🧻', type: 0 }
const everyday = { id: 1, name: 'Everyday' }
const saver = { id: 2, name: 'Saver' }
const timed = (id, atMillis, { note = '', category = groceries.id, ledger = 1, rule = null, type = 0 } = {}) => ({
  id, ledgerId: ledger, type, categoryId: type === 2 ? null : category, accountId: everyday.id, toAccountId: type === 2 ? saver.id : null, amountCents: 1000, currency: 'AUD', note, atMillis, recurringId: rule
})
const timesWallet = (...bills) => walletOf({ accounts: [everyday, saver], categories: [groceries, home], bills })

test("the day's other bills offer their times, entered last first", () => {
  const s = timesWallet(
    timed(1, at(day, 8, 5, 30), { note: 'Coffee' }),
    timed(2, at(day, 12, 41, 12), { note: 'Coles' }),
    // The same receipt's second part: its time is offered once, named after the one entered last.
    timed(3, at(day, 12, 41, 50), { category: home.id }),
    timed(4, at(day, 18, 20), { type: 2 }),
    // The day before and the day after, another ledger and a recurring rule's are not offered.
    timed(5, at(day - 1, 9, 0), { note: 'Bakery' }),
    timed(6, at(day + 1, 0, 0), { note: 'Train' }),
    timed(7, at(day, 10, 0), { note: 'Trip', ledger: 2 }),
    timed(8, at(day, 0, 0), { note: 'Rent', rule: 1 }))
  assert.deepEqual(timesOn(s, day, 1), [
    { minutes: 18 * 60 + 20, label: 'Everyday » Saver' },
    { minutes: 12 * 60 + 41, label: 'Household' },
    { minutes: 8 * 60 + 5, label: 'Coffee' }
  ])
  assert.equal(billLabel(s, s.billById.get(2)), 'Coles')
})

test('the bill being edited is not offered its own time, and at most four are', () => {
  const s = timesWallet(timed(1, at(day, 12, 41), { note: 'Coles' }), timed(2, at(day, 12, 50), { note: 'Chemist' }))
  assert.deepEqual(timesOn(s, day, 1, 2), [{ minutes: 12 * 60 + 41, label: 'Coles' }])
  const six = timesWallet(...[1, 2, 3, 4, 5, 6].map(i => timed(i, at(day, 9 + i, 0), { note: `Shop ${i}` })))
  assert.deepEqual(timesOn(six, day, 1).map(t => t.label), ['Shop 6', 'Shop 5', 'Shop 4', 'Shop 3'])
  assert.deepEqual(timesOn(timesWallet(), day, 1), [])
})

test('a bill saved a moment ago offers its time to the next', () => {
  // Groceries saved at 19:02 for a receipt of 12:41; household opens at 19:03.
  const saved = 1_000_000_000
  const last = { day, minutes: 12 * 60 + 41, savedMillis: saved }
  const page = { day, minutes: 19 * 60 + 3 }
  assert.deepEqual(sameTimeFor(last, page, saved + 60_000), { day, minutes: 12 * 60 + 41 })
  assert.deepEqual(sameTimeFor(last, page, saved + SAME_TIME_WINDOW_MILLIS), { day, minutes: 12 * 60 + 41 })
  // Not after five minutes, nor before the save (the clock was put back), nor with nothing saved yet.
  assert.equal(sameTimeFor(last, page, saved + 5 * 60_000 + 1), null)
  assert.equal(sameTimeFor(last, page, saved - 1), null)
  assert.equal(sameTimeFor(null, page, saved), null)
  // A page already at that minute is offered nothing.
  assert.equal(sameTimeFor(last, { day, minutes: 12 * 60 + 41 }, saved + 60_000), null)
  // From another day, the day comes with it.
  assert.deepEqual(sameTimeFor({ day: day - 2, minutes: 570, savedMillis: saved }, page, saved + 60_000), { day: day - 2, minutes: 570 })
})

test('the minutes step by quarters, keeping a time off them in its place', () => {
  assert.deepEqual(minuteStops(0), [0, 15, 30, 45])
  assert.deepEqual(minuteStops(45), [0, 15, 30, 45])
  assert.deepEqual(minuteStops(41), [0, 15, 30, 41, 45])
  assert.deepEqual(minuteStops(3), [0, 3, 15, 30, 45])
  assert.deepEqual(minuteStops(59), [0, 15, 30, 45, 59])
  const stops = minuteStops(41)
  assert.deepEqual([stepMinute(41, stops, 1), stepMinute(45, stops, 1), stepMinute(0, stops, -1), stepMinute(41, stops, -1)], [45, 0, 45, 30])
  // A minute typed off the stops goes to the next one either way.
  assert.deepEqual([stepMinute(20, stops, 1), stepMinute(20, stops, -1)], [30, 15])
})

test('twelve-hour times give the hour of the day, and a typed time is read or refused', () => {
  assert.deepEqual([hourOf(12, false), hourOf(1, false), hourOf(11, false), hourOf(12, true), hourOf(1, true), hourOf(11, true)], [0, 1, 11, 12, 13, 23])
  assert.equal(typedMinutes('9', '05'), 545)
  assert.equal(typedMinutes('23', '59'), 1439)
  assert.equal(typedMinutes('24', '00'), null)
  assert.equal(typedMinutes('12', '60'), null)
  assert.equal(typedMinutes('', '5'), null)
  assert.equal(typedMinutes('12', '30', { h24: false, pm: false }), 30)
  assert.equal(typedMinutes('12', '30', { h24: false, pm: true }), 750)
  assert.equal(typedMinutes('0', '30', { h24: false }), null)
})

// ---- the amount (BaseEstimateTest, LookTest) ----

test('a foreign amount shows what it is in the base at the bill\'s rate', () => {
  // ₫1.700.000 at 0.0000574739 dollars a dong: A$97.71.
  assert.equal(baseEstimate('1700000', 'VND', 'AUD', 0.0000574739), 9771)
  // A sum is worked out, and one half typed counts as far as it goes.
  assert.equal(baseEstimate('1700000+50000', 'VND', 'AUD', 0.0000574739), 10058)
  assert.equal(baseEstimate('1700000+', 'VND', 'AUD', 0.0000574739), 9771)
  // Nothing in the base, before an amount, or with no rate to go by.
  assert.equal(baseEstimate('1700000', 'AUD', 'AUD', 1), null)
  assert.equal(baseEstimate('0', 'VND', 'AUD', 0.00006), null)
  assert.equal(baseEstimate('1700000', 'VND', 'AUD', null), null)
  const w = walletOf({ rates: [{ code: 'VND', rate: 0.00006, sort: 0 }] })
  assert.deepEqual([w.knownRate('VND'), w.knownRate('JPY'), w.knownRate('AUD')], [0.00006, null, 1])
})

test('a long amount gets smaller down to its smallest size', () => {
  assert.equal(fittingSize(25, 12, () => true), 25)
  assert.equal(fittingSize(25, 12, s => s <= 18), 18)
  // Past the smallest size it stays there and grows wider instead.
  assert.equal(fittingSize(25, 12, () => false), 12)
})

test('notes are recommended from the category, newest first, each once, and narrowed by typing', () => {
  const s = walletOf({
    categories: [groceries, home],
    bills: [
      { id: 1, categoryId: 1, note: 'Coles', atMillis: at(day, 9, 0) },
      { id: 2, categoryId: 1, note: 'Aldi', atMillis: at(day, 10, 0) },
      { id: 3, categoryId: 1, note: 'Coles', atMillis: at(day, 11, 0) },
      { id: 4, categoryId: 1, note: '', atMillis: at(day, 12, 0) },
      { id: 5, categoryId: 2, note: 'Bunnings', atMillis: at(day, 13, 0) },
      { id: 6, categoryId: 1, note: 'Woolworths', atMillis: at(day, 8, 0) },
      { id: 7, categoryId: 1, note: 'Farmers market', atMillis: at(day, 7, 0) }
    ]
  })
  assert.deepEqual(noteSuggestions(s, 1), ['Coles', 'Aldi', 'Woolworths'])
  assert.deepEqual(noteSuggestions(s, 2), ['Bunnings'])
  assert.deepEqual(noteSuggestions(s, 3), [])
  assert.deepEqual(noteSuggestions(s, 1, 'ma'), ['Farmers market'])
  assert.deepEqual(noteSuggestions(s, 1, 'Coles'), [], 'not the note already typed')
  assert.deepEqual(noteSuggestions(s, 1, 'o'), ['Coles', 'Woolworths'])
})

test('typing a note finds the ones it is in with or without their accents', () => {
  const notes = ['Phở bò', 'Đi chợ', 'Pho mai', 'Coles']
  const s = walletOf({ categories: [groceries], bills: notes.map((note, i) => ({ id: i + 1, categoryId: 1, note, atMillis: at(day, 20 - i, 0) })) })
  assert.deepEqual(noteSuggestions(s, 1, 'pho'), ['Phở bò', 'Pho mai'])
  assert.deepEqual(noteSuggestions(s, 1, 'PHỞ'), ['Phở bò', 'Pho mai'])
  assert.deepEqual(noteSuggestions(s, 1, 'di cho'), ['Đi chợ'])
  // Letters and their accents typed as separate characters, as some keyboards do.
  assert.deepEqual(noteSuggestions(s, 1, 'cho\u031B\u0323'), ['Đi chợ'])
  // One that differs only in its capitals or accents is still worth a click.
  assert.deepEqual(noteSuggestions(s, 1, 'coles'), ['Coles'])
})

// ---- a transfer swapped (DomainTest) ----

test("swapping a transfer's accounts takes its currency and fixed amount across", () => {
  const cash = { id: 1, name: 'Cash', currency: 'AUD' }
  const dong = { id: 2, name: 'Vietcombank', currency: 'VND' }
  const usCard = { id: 3, name: 'US card', currency: 'USD' }
  const rates = (vnd, usd) => [{ code: 'VND', rate: vnd, sort: 0 }, { code: 'USD', rate: usd, sort: 1 }]
  const then = walletOf({ accounts: [cash, dong, usCard], rates: rates(0.00006, 1.5) })
  // A$100 and a A$2 fee typed from Cash to the dong account, which gets 1,666,666.67 dong.
  const plain = bill({ type: 2, accountId: 1, toAccountId: 2, amountCents: 10_000, feeCents: 200 })
  const typed = { ...plain, toAmountCents: then.fixedAmount(plain) }
  assert.equal(typed.toAmountCents, 166_666_667)

  // Swapped, it is paid in dong, the dong having no cents, and the A$100 is what Cash gets.
  const turned = swapped(then, typed)
  assert.deepEqual([turned.accountId, turned.toAccountId, turned.currency], [2, 1, 'VND'])
  assert.deepEqual([turned.amountCents, turned.feeCents, turned.toAmountCents], [166_666_700, 3_333_300, 10_000])
  assert.equal(baseCents(turned), 10_000)
  // Saved as the page saves it, it keeps that exchange.
  const saved = { ...turned, toAmountCents: then.fixedAmount(turned, turned) }
  assert.equal(saved.toAmountCents, 10_000)
  // The dong weakens. Neither side moves: the paying one is in its own currency, the other fixed.
  const now = walletOf({ accounts: [cash, dong, usCard], rates: rates(0.00005, 1.5), bills: [saved] })
  assert.equal(now.balance(now.accountById.get(2)), -170_000_000)
  assert.equal(now.balance(now.accountById.get(1)), 10_000)

  // Swapped back, it is the bill that was typed, with the dong as rounded.
  const back = swapped(now, saved)
  assert.deepEqual([back.accountId, back.toAccountId, back.currency, back.rate], [1, 2, 'AUD', 1])
  assert.deepEqual([back.amountCents, back.feeCents, back.toAmountCents], [10_000, 200, 166_666_700])

  // A bill saved earlier swaps at the exchange it was fixed at, not today's.
  assert.equal(swapped(now, typed).amountCents, 166_666_700)
  // Before an amount is typed, only the currency moves.
  const empty = swapped(now, { ...typed, amountCents: 0, feeCents: 0, toAmountCents: null })
  assert.deepEqual([empty.amountCents, empty.feeCents, empty.currency, empty.rate], [0, 0, 'VND', 0.00005])
  // Typed in a third currency, the currency is the one chosen: only the accounts swap.
  const dollars = swapped(now, { ...typed, currency: 'USD', rate: 1.5, toAmountCents: null })
  assert.deepEqual([dollars.accountId, dollars.toAccountId, dollars.currency, dollars.amountCents], [2, 1, 'USD', 10_000])
  // Within one currency nothing but the accounts changes.
  const homeWallet = walletOf({ accounts: [cash, { ...cash, id: 4, name: 'Savings' }] })
  assert.deepEqual(swapped(homeWallet, { ...typed, toAccountId: 4, toAmountCents: null }), { ...typed, accountId: 4, toAccountId: 1, toAmountCents: null })
  // With no paying account yet, the currency moves and nothing is fixed.
  const half = swapped(then, { ...typed, accountId: null })
  assert.deepEqual([half.accountId, half.toAccountId, half.currency, half.toAmountCents], [2, null, 'VND', null])
})

test('whole units round half away from zero', () => {
  assert.deepEqual([roundedToUnits(166_666_667), roundedToUnits(150), roundedToUnits(149), roundedToUnits(-150), roundedToUnits(0)], [166_666_700, 200, 100, -200, 0])
})

// ---- photos and tags ----

test('a photo is kept at 1600 px on its long side, never larger, under a name like the phone\'s', () => {
  assert.deepEqual(photoSize(4000, 3000), { width: 1600, height: 1200 })
  assert.deepEqual(photoSize(3024, 4032), { width: 1200, height: 1600 })
  assert.deepEqual(photoSize(800, 600), { width: 800, height: 600 })
  assert.deepEqual(photoSize(1600, 1600), { width: 1600, height: 1600 })
  assert.deepEqual(photoSize(6000, 10), { width: 1600, height: 3 })
  assert.equal(uuid4(new Uint8Array(16).fill(0xff)), 'ffffffff-ffff-4fff-bfff-ffffffffffff')
  assert.equal(uuid4(new Uint8Array(16)), '00000000-0000-4000-8000-000000000000')
  for (let i = 0; i < 20; i++) {
    const name = photoFileName()
    assert.match(name, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.jpg$/)
    assert.equal(photoName(name), name, 'a name the server and the phone keep')
  }
})

test('a tag made on the add page takes the first colour no tag has', () => {
  assert.equal(newTagColour([]), TAG_COLORS[0])
  assert.equal(newTagColour([{ color: TAG_COLORS[0] }, { color: TAG_COLORS[2] }]), TAG_COLORS[1])
  assert.equal(newTagColour(TAG_COLORS.map(color => ({ color }))), TAG_COLORS[0])
})

// ---- the edits ----

const today = dayOf(2026, 12, 17)

test('Save as template keeps the bill at the end of the row, once', () => {
  const doc = richDoc(today)
  const t = templateOf({ type: 0, categoryId: 1, accountId: 2, amountCents: 1250, currency: 'AUD', note: ' Lunch ', inBudget: true }, [2, 1])
  const { doc: out, id } = applyEdit(doc, { kind: 'template.save', template: t })
  assert.ok(isNewId(id))
  assert.deepEqual(out.templates.at(-1), { id, type: 0, categoryId: 1, accountId: 2, toAccountId: null, amountCents: 1250, currency: 'AUD', feeCents: 0, note: 'Lunch', inBudget: true, tagIds: '2,1', sort: 2, name: '', icon: '' })
  assert.deepEqual(Object.keys(out.templates.at(-1)), ['id', 'type', 'categoryId', 'accountId', 'toAccountId', 'amountCents', 'currency', 'feeCents', 'note', 'inBudget', 'tagIds', 'sort', 'name', 'icon'])
  assert.deepEqual({ ...out, templates: doc.templates }, doc, 'nothing else changed')
  // The same bill again is refused, as the phone's "Already a template".
  assert.throws(() => applyEdit(out, { kind: 'template.save', template: { ...t, sort: 9 } }), e => e instanceof EditProblem && e.code === 'templateKept')
  assert.equal(PROBLEMS.templateKept, 'Already a template')
  // One of the first templates, which the made-up phone wrote with its defaults, is the same as well.
  assert.throws(() => applyEdit(doc, { kind: 'template.save', template: templateOf({ type: 0, categoryId: 2, accountId: 1, amountCents: 480, currency: 'AUD', note: 'Flat white' }) }), EditProblem)
  // A wallet from before templates gets the list.
  const older = { ...doc }
  delete older.templates
  const first = applyEdit(older, { kind: 'template.save', template: t })
  assert.deepEqual(first.doc.templates.map(r => [r.id, r.sort]), [[first.id, 0]])
  assert.ok(isNewId(first.id))
})

test('a template deleted goes, and Undo puts it back in its place', () => {
  const doc = richDoc(today)
  const row = doc.templates[0]
  const { doc: gone } = applyEdit(doc, { kind: 'template.delete', id: 1 })
  assert.deepEqual(gone.templates.map(t => t.id), [2])
  assert.deepEqual(applyEdit(gone, { kind: 'template.delete', id: 1 }).doc, gone, 'deleted twice is deleted once')
  const back = applyEdit(gone, { kind: 'template.restore', row })
  assert.equal(back.id, 1)
  assert.deepEqual(back.doc, doc)
  // Its id taken meanwhile, it comes back under a new one; the same bill saved again meanwhile stays one.
  const saved = applyEdit(gone, { kind: 'template.save', template: templateOf({ type: 0, categoryId: 4, amountCents: 129000, currency: 'AUD' }) })
  const taken = saved.doc
  taken.templates.find(t => t.id === saved.id).id = 1
  const moved = applyEdit(taken, { kind: 'template.restore', row })
  assert.ok(isNewId(moved.id))
  assert.deepEqual(moved.doc.templates.map(t => t.id), [1, 2, moved.id])
  const resaved = applyEdit(gone, { kind: 'template.save', template: row }).doc
  assert.deepEqual(applyEdit(resaved, { kind: 'template.restore', row }).doc, resaved)
})

/** A wallet with a dong account, and the transfer the swap test typed, stored. */
function transferDoc(vnd = 0.00006) {
  const doc = richDoc(today)
  doc.rates = [{ code: 'USD', rate: 1.52, sort: 0 }, { code: 'VND', rate: vnd, sort: 1 }]
  return doc
}

test("a transfer swapped across currencies is saved at the swap's exchange, as the phone's draft saves it", () => {
  const then = new Wallet(transferDoc())
  // A new transfer: A$100 and a A$2 fee from Everyday to the dong wallet, swapped before saving.
  const typed = { type: 2, accountId: 2, toAccountId: 4, amountCents: 10_000, feeCents: 200, currency: 'AUD', rate: 1, toAmountCents: null }
  typed.toAmountCents = then.fixedAmount(typed)
  const turned = swapped(then, typed)
  assert.deepEqual([turned.currency, turned.amountCents, turned.feeCents, turned.toAmountCents], ['VND', 166_666_700, 3_333_300, 10_000])
  // Saved a moment later, with the dong rate refreshed in between.
  const doc = transferDoc(0.00005)
  const form = { type: 2, categoryId: null, accountId: 4, toAccountId: 2, amountCents: turned.amountCents, currency: 'VND', feeCents: turned.feeCents, note: '', ledgerId: 1, inBudget: true, photo: null, when: null, tagIds: [] }
  const plainAdd = applyEdit(doc, { kind: 'add', form, at: 1_800_000_000_000 })
  const plainRow = plainAdd.doc.bills.find(b => b.id === plainAdd.id)
  assert.notEqual(plainRow.toAmountCents, 10_000, "without its basis, today's rate would decide what Everyday got")
  const { doc: out, id } = applyEdit(doc, { kind: 'batch', edits: [{ kind: 'add', form, at: 1_800_000_000_000 }, { kind: 'bill.basis', basis: turned }] })
  const row = out.bills.find(b => b.id === id)
  assert.ok(isNewId(id) && id > plainAdd.id, 'the bill the batch added')
  assert.deepEqual([row.currency, row.amountCents, row.feeCents, row.toAmountCents, row.rate], ['VND', 166_666_700, 3_333_300, 10_000, turned.rate])
  assert.equal(baseCents(row), 10_000)
  // The dong wallet paid the dong and the fee; Everyday got the A$100.
  const w = new Wallet(out)
  const before = new Wallet(doc)
  assert.equal(w.balance(w.accountById.get(4)) - before.balance(before.accountById.get(4)), -170_000_000)
  assert.equal(w.balance(w.accountById.get(2)) - before.balance(before.accountById.get(2)), 10_000)
})

test('a stored transfer swapped and saved changes as the phone would change it', () => {
  const doc = transferDoc(0.00005)
  const w0 = new Wallet(transferDoc())
  const plain = { id: doc.bills.length + 1, ledgerId: 1, type: 2, categoryId: null, accountId: 2, toAccountId: 4, amountCents: 10_000, currency: 'AUD', rate: 1, feeCents: 200, toAmountCents: null, note: 'Top up', photo: null, atMillis: 1_790_000_000_000, inBudget: true, recurringId: null, offsetSeconds: 36000 }
  plain.toAmountCents = w0.fixedAmount(plain)
  doc.bills.push(plain)
  const w = new Wallet(doc)
  // The page's draft: the stored bill as its basis, then swapped.
  const draft = { ...w.billById.get(plain.id) }
  const turned = swapped(w, draft)
  const changed = { accountId: 4, toAccountId: 2, currency: 'VND', amountCents: turned.amountCents, feeCents: turned.feeCents }
  const { doc: out } = applyEdit(doc, { kind: 'batch', edits: [{ kind: 'update', id: plain.id, changed }, { kind: 'bill.basis', id: plain.id, basis: turned }] })
  const row = out.bills.find(b => b.id === plain.id)
  assert.deepEqual({ ...row }, { ...plain, ...changed, rate: turned.rate, toAmountCents: 10_000 })
  assert.equal(baseCents(row), 10_000)
  // An amount changed after the swap scales what was fixed, as fixedAmount does against its basis.
  const more = applyEdit(doc, { kind: 'batch', edits: [{ kind: 'update', id: plain.id, changed: { ...changed, amountCents: turned.amountCents * 2 } }, { kind: 'bill.basis', id: plain.id, basis: turned }] })
  assert.equal(more.doc.bills.find(b => b.id === plain.id).toAmountCents, 20_000)
  // Another paying account chosen after the swap, in its own currency, takes today's rate.
  const other = applyEdit(doc, { kind: 'batch', edits: [{ kind: 'update', id: plain.id, changed: { ...changed, accountId: 1, currency: 'AUD', amountCents: 10_000 } }, { kind: 'bill.basis', id: plain.id, basis: turned }] })
  const otherRow = other.doc.bills.find(b => b.id === plain.id)
  assert.deepEqual([otherRow.rate, otherRow.toAmountCents], [1, null])
})
