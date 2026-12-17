// The settings pages' edits and figures against the phone's rules (ui/Assist.kt, ui/SyncScreen.kt,
// ui/Notices.kt, data/Repository.kt's Rebased, data/Settings.kt): settings and their checks, rates and
// the base currency, the converter, earlier copies, reminders and shops.
//
//     node --test web/test/settings.test.mjs

process.env.TZ = 'Pacific/Guam'

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { applyEdit, PROBLEMS } from '../lib/doc.js'
import { EditProblem } from '../lib/edits.js'
import { moneyFormat } from '../lib/money.js'
import { dayOf, monthOf, periodRules } from '../lib/periods.js'
import { converted, copyProblem, currencyInUse, monthPreview, parseRate, rateInput, rateText, rebased, reminderDay, reminderLine, reminderStart, shopCategory, shopDetail, shopsInOrder, whenText } from '../lib/settings.js'
import { EXPENSE, INCOME, TRANSFER, Wallet } from '../lib/wallet.js'
import { isNewId, richDoc, sampleDoc } from './sample.mjs'

const today = dayOf(2026, 12, 17)
const settingsOf = doc => JSON.parse(doc.settings)
const refusal = (fn, text) => assert.throws(fn, e => e instanceof EditProblem && PROBLEMS[e.code] === text)
const run = (doc, ...edits) => edits.reduce((d, e) => applyEdit(d, e).doc, doc)

// ---- settings ----

test('a setting changes through the settings edit, only within what the phone can read', () => {
  const doc = sampleDoc(today)
  const out = run(doc, { kind: 'settings', changed: { separators: 1, decimals: 2, accent: 3, cardStyle: 4, arrowsReversed: true, startDay: 31, weekendRule: 2, belonging: 1, firstDayOfWeek: 7, expenseColor: 0xfff4668f } })
  const s = settingsOf(out)
  assert.deepEqual([s.separators, s.decimals, s.accent, s.cardStyle, s.arrowsReversed, s.startDay, s.weekendRule, s.belonging, s.firstDayOfWeek, s.expenseColor], [1, 2, 3, 4, true, 31, 2, 1, 7, 0xfff4668f])
  assert.deepEqual(s.laterSetting, { kept: true }, 'a setting only a newer phone knows stays')
  // Figures follow: the sample's 0 ($1,000.01, Adaptive) against 1 and Two places.
  assert.equal(new Wallet(doc).money(420000), '$4,200')
  assert.equal(new Wallet(out).money(420000), '$4.200,00')
  assert.equal(new Wallet(run(doc, { kind: 'settings', changed: { showBaseSymbol: false } })).money(420000), '4,200')
  for (const [key, value] of [['separators', 3], ['decimals', -1], ['accent', 5], ['cardStyle', 0], ['startDay', 32], ['startDay', 0], ['firstDayOfWeek', 0],
    ['weekendRule', 3], ['belonging', 2], ['showBaseSymbol', 'yes'], ['expenseColor', 1.5], ['baseCurrency', 'USD'], ['pinHash', 'x'], ['hideAmounts', true]]) {
    refusal(() => applyEdit(doc, { kind: 'settings', changed: { [key]: value } }), "That setting can't be changed here")
  }
})

test("Start of Month's preview places the month as the setting would", () => {
  const base = { startDay: 1, weekendRule: 0, belonging: 0, firstDayOfWeek: 1 }
  const p = s => monthPreview({ ...base, ...s }, today).map(m => [m.label, m.text])
  assert.deepEqual(p({}), [['Dec', 'Dec 1 - Dec 31'], ['Jan 2027', 'Jan 1 - Jan 31'], ['Feb 2027', 'Feb 1 - Feb 28']])
  // From the 25th, Dec 17 is in the month that began Nov 25, named for the month it starts in.
  assert.deepEqual(p({ startDay: 25 })[0], ['Nov', 'Nov 25 - Dec 24'])
  assert.deepEqual(p({ startDay: 25, belonging: 1 })[0], ['Dec', 'Nov 25 - Dec 24'])
  // 2026-10-25 and 2027-04-25 are Sundays: Forward is the Friday before, Backward the Monday after.
  assert.deepEqual(p({ startDay: 25, weekendRule: 1 }), [['Nov', 'Nov 25 - Dec 24'], ['Dec', 'Dec 25 - Jan 24'], ['Jan 2027', 'Jan 25 - Feb 24']])
  assert.deepEqual(monthPreview({ ...base, startDay: 25, weekendRule: 1 }, dayOf(2026, 10, 24)).map(m => m.text)[0], 'Oct 23 - Nov 24')
  assert.deepEqual(monthPreview({ ...base, startDay: 25, weekendRule: 2 }, dayOf(2026, 10, 24)).map(m => m.text)[0], 'Sep 25 - Oct 25')
  // Past a month's end it is that month's last day.
  assert.deepEqual(p({ startDay: 31 }).map(m => m[1]), ['Nov 30 - Dec 30', 'Dec 31 - Jan 30', 'Jan 31 - Feb 27'])
  const rules = periodRules({ ...base, startDay: 31 })
  assert.equal(monthPreview({ ...base, startDay: 31 }, today)[0].ym, monthOf(today, rules))
})

// ---- currencies and rates ----

test('rates are listed, edited and read as the Currencies page has them', () => {
  assert.deepEqual([1.52, 0.0000588, 1, 1234567.8, 0.66666666666, 15234.567].map(rateText), ['1.52', '0.0000588', '1', '1234570', '0.666667', '15234.6'])
  assert.deepEqual([1.52, 0.0000588, 1, 1e7].map(rateInput), ['1.52', '0.0000588', '1.0', '10000000'])
  assert.deepEqual(['1.6', '1,6', ' 0.25 ', '5.88E-5', '0', '-1', 'abc', '', '1,234.5', 'NaN', 'Infinity'].map(parseRate), [1.6, 1.6, 0.25, 0.0000588, null, null, null, null, null, null, null])
})

test('a currency is added last with its rate, changed in place, and never the base', () => {
  const doc = sampleDoc(today)
  const added = run(doc, { kind: 'rate.save', code: 'EUR', rate: 1.65 })
  assert.deepEqual(added.rates, [{ code: 'EUR', rate: 1.65, sort: 2 }, { code: 'USD', rate: 1.52, sort: 0 }, { code: 'VND', rate: 0.0000588, sort: 1 }], 'kept by code')
  assert.deepEqual(new Wallet(added).currencyChoices(), ['AUD', 'USD', 'VND', 'EUR'])
  const changed = run(added, { kind: 'rate.save', code: 'USD', rate: 1.49 })
  assert.deepEqual(changed.rates.find(r => r.code === 'USD'), { code: 'USD', rate: 1.49, sort: 0 })
  refusal(() => applyEdit(doc, { kind: 'rate.save', code: 'AUD', rate: 1 }), 'Choose a currency')
  refusal(() => applyEdit(doc, { kind: 'rate.save', code: 'eur', rate: 1 }), 'Choose a currency')
  for (const rate of [0, -2, NaN, Infinity, '1.5', null]) refusal(() => applyEdit(doc, { kind: 'rate.save', code: 'EUR', rate }), 'Please enter a rate')
})

test('a currency an account, savings plan or recurring rule uses cannot be removed', () => {
  const doc = richDoc(today)
  const w = new Wallet(doc)
  assert.equal(currencyInUse(w, 'VND'), true, 'the dong wallet')
  assert.equal(currencyInUse(w, 'USD'), false)
  refusal(() => applyEdit(doc, { kind: 'rate.delete', code: 'VND' }), 'VND is in use, so it cannot be removed')
  const plans = { ...doc, rates: [...doc.rates, { code: 'EUR', rate: 1.65, sort: 2 }], plans: [...doc.plans, { ...doc.plans[0], id: 9, currency: 'EUR' }] }
  refusal(() => applyEdit(plans, { kind: 'rate.delete', code: 'EUR' }), 'EUR is in use, so it cannot be removed')
  const rules = { ...doc, rates: [...doc.rates, { code: 'GBP', rate: 1.9, sort: 2 }], recurring: [...doc.recurring, { ...doc.recurring[0], id: 9, currency: 'GBP' }] }
  refusal(() => applyEdit(rules, { kind: 'rate.delete', code: 'GBP' }), 'GBP is in use, so it cannot be removed')
  // A bill in it keeps its own rate: the phone lets the currency go.
  const out = run(doc, { kind: 'rate.delete', code: 'USD' })
  assert.deepEqual(out.rates.map(r => r.code), ['VND'])
})

test('billing currencies take the order they are dragged into', () => {
  const doc = run(sampleDoc(today), { kind: 'rate.save', code: 'EUR', rate: 1.65 }, { kind: 'rate.save', code: 'JPY', rate: 0.0102 })
  const out = run(doc, { kind: 'rate.reorder', codes: ['JPY', 'USD', 'VND', 'EUR'] })
  assert.deepEqual(new Wallet(out).rates.map(r => r.code), ['JPY', 'USD', 'VND', 'EUR'])
  assert.deepEqual(out.rates.map(r => [r.code, r.sort]), [['EUR', 3], ['JPY', 0], ['USD', 1], ['VND', 2]])
  // One added elsewhere meanwhile follows the order dragged.
  const later = run(doc, { kind: 'rate.save', code: 'GBP', rate: 1.9 }, { kind: 'rate.reorder', codes: ['VND', 'USD'] })
  assert.deepEqual(new Wallet(later).rates.map(r => r.code), ['VND', 'USD', 'EUR', 'JPY', 'GBP'])
})

test('changing the base currency rewrites every bill, rate and budget as Rebased.of does', () => {
  const doc = sampleDoc(today)
  const out = run(doc, { kind: 'base.change', code: 'USD' })
  const pivot = 1.52
  assert.equal(settingsOf(out).baseCurrency, 'USD')
  assert.deepEqual(settingsOf(out).laterSetting, { kept: true })
  assert.deepEqual(out.rates, [{ code: 'AUD', rate: 1.0 / pivot, sort: 1 }, { code: 'VND', rate: 0.0000588 / pivot, sort: 1 }])
  out.bills.forEach((b, i) => {
    const was = doc.bills[i]
    assert.equal(b.rate, was.currency === 'USD' ? 1.0 : was.rate / pivot, `bill ${b.id}`)
    assert.deepEqual({ ...b, rate: 0 }, { ...was, rate: 0 }, 'nothing else on a bill moves')
  })
  assert.deepEqual(out.budgets.map(b => b.amountCents), [Math.round(200000 * (1.0 / pivot)), Math.round(40000 * (1.0 / pivot))])
  assert.deepEqual(out.budgets.map(b => b.amountCents), [131579, 26316])
  // A bill already in the new base is simply in it.
  const withUsd = { ...doc, bills: [...doc.bills, { ...doc.bills[0], id: 99, currency: 'USD', rate: 1.52 }] }
  assert.equal(run(withUsd, { kind: 'base.change', code: 'USD' }).bills.at(-1).rate, 1.0)
  // Converted history keeps its worth, near enough to the cent; account balances are native.
  const before = new Wallet(doc)
  const after = new Wallet(out)
  const spent = w => w.bills.filter(x => x.type === EXPENSE).reduce((s, x) => s + Math.round(x.amountCents * x.rate), 0)
  assert.ok(Math.abs(spent(after) - spent(before) / pivot) < 10)
  assert.deepEqual(after.accounts.map(a => after.balance(a)), before.accounts.map(a => before.balance(a)))
  // And back again: the rates come round to what they were.
  const back = run(out, { kind: 'base.change', code: 'AUD' })
  assert.equal(settingsOf(back).baseCurrency, 'AUD')
  assert.deepEqual(back.rates.map(r => r.code), ['USD', 'VND'])
  assert.ok(Math.abs(back.rates[0].rate - 1.52) < 1e-12)
  assert.ok(Math.abs(back.rates[1].rate - 0.0000588) < 1e-15)
  // Only to a currency with a rate; the same base changes nothing.
  refusal(() => applyEdit(doc, { kind: 'base.change', code: 'EUR' }), 'Add EUR as a billing currency with a rate first, so totals can be converted.')
  assert.deepEqual(run(doc, { kind: 'base.change', code: 'AUD' }), doc)
  assert.equal(rebased('AUD', 'EUR', [], doc.rates, []), null)
})

test("the converter works out each currency's figure exactly as BigDecimal does", () => {
  const rates = { AUD: 1, USD: 1.52, VND: 0.0000588 }
  const rateOf = c => rates[c]
  const comma = moneyFormat(1, 0) // $1.000,01
  const dot = moneyFormat(0, 0) // $1,000.01
  // Worked out with exact decimals (Python's Decimal of each double), two places, half up.
  assert.equal(converted('100', 'AUD', 'USD', rateOf, dot), '65.79')
  assert.equal(converted('100', 'AUD', 'USD', rateOf, comma), '65,79')
  assert.equal(converted('100', 'USD', 'AUD', rateOf, dot), '152')
  assert.equal(converted('2.500.000', 'VND', 'AUD', rateOf, comma), '147')
  assert.equal(converted('2500000', 'VND', 'USD', rateOf, dot), '96.71')
  assert.equal(converted('123,45', 'USD', 'VND', rateOf, comma), '3191224,49')
  assert.equal(converted('0.05', 'AUD', 'USD', rateOf, dot), '0.03')
  // Typed the owner's way: with $1.000,01 a lone dot before three digits is thousands.
  assert.equal(converted('1.000', 'AUD', 'USD', rateOf, comma), '657,89')
  assert.equal(converted('1.000', 'AUD', 'USD', rateOf, dot), '0.66')
  assert.equal(converted('', 'AUD', 'USD', rateOf, dot), '')
  assert.equal(converted('abc', 'AUD', 'USD', rateOf, dot), '')
  assert.equal(converted('0', 'AUD', 'USD', rateOf, dot), '0')
})

// ---- earlier copies ----

test('going back to an earlier copy replaces the wallet with it, and refuses one the phone would', () => {
  const now = sampleDoc(today)
  const earlier = richDoc(today - 40)
  const out = applyEdit(now, { kind: 'copy.restore', doc: earlier })
  assert.deepEqual(out.doc, earlier)
  assert.notEqual(out.doc, earlier, 'a copy of it, not the same object')
  const bad = (change, text) => {
    const doc = JSON.parse(JSON.stringify(earlier))
    change(doc)
    assert.equal(copyProblem(doc), text)
    refusal(() => applyEdit(now, { kind: 'copy.restore', doc }), text)
  }
  bad(d => delete d.bills, 'This copy has no bills list')
  bad(d => (d.version = 4), 'This copy was made by a newer version of the app')
  bad(d => (d.settings = '{not json'), "This copy's settings can't be read")
  bad(d => (d.settings = JSON.stringify({ separators: 3 })), "This copy's settings are out of range")
  bad(d => (d.settings = JSON.stringify({ startDay: 32 })), "This copy's settings are out of range")
  bad(d => (d.rates[0].rate = 0), 'This copy has a rate that is not a positive number')
  bad(d => (d.reminders[0].minuteOfDay = 1440), 'This copy has a reminder at no time of day')
  bad(d => (d.shops[0].type = 3), 'This copy has a shop of a type this app does not have')
  bad(d => (d.bills[0].offsetSeconds = 19 * 3600), 'This copy has a time no time zone has')
  bad(d => (d.bills[0].amountCents = 2 ** 60), 'This copy has numbers too large for this page')
  // What the phone works out for each rule, plan, template and reminder after a restore.
  bad(d => (d.recurring[0].repeatKind = 'HOURLY'), 'In this copy a recurring item repeats "HOURLY", which this app doesn\'t know')
  bad(d => (d.recurring[0].minuteOfDay = 2000), 'In this copy a recurring item is due at minute 2000 of the day')
  bad(d => (d.plans[0].type = 'X'), 'In this copy a savings plan is of the kind "X", which this app doesn\'t know')
  bad(d => (d.templates[0].type = 5), 'This copy has a template of a type this app does not have')
  bad(d => (d.reminders[0].startEpochDay = 9e9), 'This copy has a reminder that starts on no date the calendar has')
  assert.equal(copyProblem(earlier), null)
})

test('a copy\'s time reads as the sync page writes it', () => {
  const t = whenText('2026-12-17T10:05:00+00:00') // 20:05 in Guam
  assert.match(t, /^Dec 17 (8:05 PM|20:05)$/)
  assert.equal(whenText('not a time'), 'not a time')
})

// ---- reminders ----

test('a reminder is made on, counting from today, and counts again from today only when its repeat changes', () => {
  const doc = sampleDoc(today)
  const made = applyEdit(doc, { kind: 'reminder.save', name: '  Evening ', minuteOfDay: 1260, repeat: 1, title: 'Did you spend today?', body: 'Add it before you forget', today })
  const id = made.id
  assert.ok(isNewId(id))
  assert.deepEqual(made.doc.reminders, [{ id, name: 'Evening', minuteOfDay: 1260, repeat: 1, title: 'Did you spend today?', body: 'Add it before you forget', enabled: true, startEpochDay: today }])
  const later = today + 10
  const renamed = run(made.doc, { kind: 'reminder.save', id, name: 'Night', minuteOfDay: 1320, repeat: 1, title: 'T', body: 'B', today: later })
  assert.equal(renamed.reminders[0].startEpochDay, today, 'same repeat: same day')
  assert.deepEqual([renamed.reminders[0].name, renamed.reminders[0].minuteOfDay, renamed.reminders[0].title], ['Night', 1320, 'T'])
  const monthly = run(renamed, { kind: 'reminder.save', id, repeat: 2, today: later })
  assert.equal(monthly.reminders[0].startEpochDay, later)
  const off = run(monthly, { kind: 'reminder.save', id, enabled: false, today: later + 5 })
  assert.deepEqual([off.reminders[0].enabled, off.reminders[0].startEpochDay, off.reminders[0].name], [false, later, 'Night'])
  refusal(() => applyEdit(doc, { kind: 'reminder.save', name: ' ', minuteOfDay: 1200, repeat: 0, title: '', body: '', today }), 'Please enter a name')
  refusal(() => applyEdit(doc, { kind: 'reminder.save', name: 'x', minuteOfDay: 1440, repeat: 0, today }), 'Choose a time and how often it repeats')
  refusal(() => applyEdit(doc, { kind: 'reminder.save', name: 'x', minuteOfDay: 60, repeat: 3, today }), 'Choose a time and how often it repeats')
  refusal(() => applyEdit(doc, { kind: 'reminder.save', id: 7, enabled: true, today }), 'This was deleted on another device')
  assert.deepEqual(run(off, { kind: 'reminder.delete', id }).reminders, [])
  // As the list reads them.
  assert.match(reminderLine({ minuteOfDay: 1260, repeat: 0 }), /^(9:00 PM|21:00) {2}Daily$/)
  assert.equal(reminderDay({ repeat: 1, startEpochDay: today }), 'Thursdays')
  assert.equal(reminderDay({ repeat: 2, startEpochDay: dayOf(2026, 12, 22) }), 'On the 22nd')
  assert.equal(reminderDay({ repeat: 2, startEpochDay: dayOf(2026, 12, 11) }), 'On the 11th')
  assert.equal(reminderDay({ repeat: 0, startEpochDay: today }), null)
})

test('the weekday or day of the month picked on the laptop is the day a reminder counts from', () => {
  // Dec 17 2026 is a Thursday.
  assert.equal(reminderStart(1, 4, today), today)
  assert.equal(reminderStart(1, 1, today), dayOf(2026, 12, 21))
  assert.equal(reminderStart(1, 3, today), dayOf(2026, 12, 23))
  assert.equal(reminderStart(2, 17, today), today)
  assert.equal(reminderStart(2, 25, today), dayOf(2026, 12, 25))
  assert.equal(reminderStart(2, 1, today), dayOf(2027, 1, 1))
  assert.equal(reminderStart(2, 31, dayOf(2027, 2, 2)), dayOf(2027, 3, 31), 'the next month that has it')
  assert.equal(reminderStart(0, 5, today), today)
  for (const pick of [1, 2, 3, 4, 5, 6, 7]) assert.equal(reminderDay({ repeat: 1, startEpochDay: reminderStart(1, pick, today) }), `${['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'][pick - 1]}s`)
  const doc = sampleDoc(today)
  const made = applyEdit(doc, { kind: 'reminder.save', name: 'Rent', minuteOfDay: 540, repeat: 2, startEpochDay: reminderStart(2, 1, today), today })
  assert.equal(made.doc.reminders[0].startEpochDay, dayOf(2027, 1, 1))
  // Picked again, or with the repeat changed at the same time, the pick wins over the phone's rule.
  const weekly = run(made.doc, { kind: 'reminder.save', id: made.id, repeat: 1, startEpochDay: dayOf(2026, 12, 21), today })
  assert.equal(weekly.reminders[0].startEpochDay, dayOf(2026, 12, 21))
  refusal(() => applyEdit(doc, { kind: 'reminder.save', name: 'x', minuteOfDay: 60, repeat: 1, startEpochDay: 1.5, today }), 'Choose a time and how often it repeats')
})

// ---- shops ----

test("a shop's page changes it as the phone's does, and the list reads as the phone's", () => {
  const doc = richDoc(today)
  doc.shops.push({ id: 2, key: 'alex smith', out: false, name: 'alex Smith', type: 2, otherAccountId: 6, recent: '', tagIds: '1', inBudget: true, unchanged: 0, byItself: true, declined: false })
  doc.shops.push({ id: 3, key: 'bakery', out: true, name: 'Bakery', type: 0, otherAccountId: null, recent: '1,99', tagIds: '', inBudget: true, unchanged: 0, byItself: false, declined: false })
  const w = new Wallet(doc)
  assert.deepEqual(shopsInOrder(w.shops).map(s => s.name), ['alex Smith', 'Bakery', 'Corner Cafe'])
  assert.equal(shopDetail(w, doc.shops[0]), 'Coffee, Food')
  assert.equal(shopCategory(w, doc.shops[0]), null, 'two categories: no one picture')
  assert.equal(shopDetail(w, doc.shops[1]), 'Transfer  Savings')
  assert.equal(shopCategory(w, doc.shops[2]), 1, 'the one it knows')
  assert.equal(shopDetail(w, { ...doc.shops[2], recent: '' }), 'Uncategorised')
  const shop = (d, id = 1) => d.shops.find(s => s.id === id)
  let out = run(doc, { kind: 'shop.save', id: 1, changed: { name: '  The Corner ' } })
  assert.equal(shop(out).name, 'The Corner')
  assert.equal(shop(out).key, 'corner cafe', 'the name a notice gives stays its key')
  out = run(out, { kind: 'shop.save', id: 1, changed: { categoryId: 3 } })
  assert.equal(shop(out).recent, '3', 'set by hand, it is its one category')
  out = run(out, { kind: 'shop.save', id: 1, changed: { otherAccountId: 6 } })
  assert.deepEqual([shop(out).type, shop(out).otherAccountId], [TRANSFER, 6])
  out = run(out, { kind: 'shop.save', id: 1, changed: { otherAccountId: null } })
  assert.deepEqual([shop(out).type, shop(out).otherAccountId], [EXPENSE, null])
  out = run(out, { kind: 'shop.save', id: 2, changed: { otherAccountId: null } })
  assert.equal(shop(out, 2).type, INCOME, 'money from a person is income')
  out = run(out, { kind: 'shop.save', id: 1, changed: { tagIds: [2, 1, 2, 77], inBudget: false } })
  assert.deepEqual([shop(out).tagIds, shop(out).inBudget], ['2,1', false])
  out = run(out, { kind: 'shop.save', id: 1, changed: { byItself: true } })
  assert.deepEqual([shop(out).byItself, shop(out).declined], [true, false])
  out = run(out, { kind: 'shop.save', id: 1, changed: { byItself: false } })
  assert.deepEqual([shop(out).byItself, shop(out).declined], [false, true], 'turned off by hand, never offered again')
  assert.deepEqual(Object.keys(shop(out)), Object.keys(doc.shops[0]), 'no key lost')
  refusal(() => applyEdit(doc, { kind: 'shop.save', id: 1, changed: { name: '' } }), 'Please enter a name')
  refusal(() => applyEdit(doc, { kind: 'shop.save', id: 1, changed: { categoryId: 404 } }), 'This was deleted on another device')
  refusal(() => applyEdit(doc, { kind: 'shop.save', id: 9, changed: { name: 'x' } }), 'This was deleted on another device')
  const gone = run(doc, { kind: 'shop.delete', id: 1 })
  assert.deepEqual(gone.shops.map(s => s.id), [2, 3])
  assert.equal(gone.bills.length, doc.bills.length, 'its bills stay')
})
