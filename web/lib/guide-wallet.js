// The made-up wallet the Guide's pictures show, as data/GuideWallet.kt makes the phone's: a year up to
// [today] (an epoch day) of someone's ordinary money. Nobody's, and never stored or sent.

import { PERSON } from './allocation.js'
import { browserMillis, browserOffset, plusMonths, weekday, ymd } from './periods.js'
import { EXPENSE_CATEGORIES, INCOME_CATEGORIES } from './seed.js'

export const EVERYDAY = 1
export const CASH = 2
export const SAVER = 3
export const CARD = 4
export const SAM = 11
export const RILEY = 12
export const SPLIT = 11
export const SHARED = 13
export const COFFEE = 1
export const TO_SAVINGS = 5

/** The document, as the server's copy holds one, up to [today]. */
export function guideDoc(today) {
  const categories = [
    ...EXPENSE_CATEGORIES.map(([name, icon], i) => ({ id: i + 1, type: 0, name, icon, parentId: null, active: true, sort: i })),
    ...INCOME_CATEGORIES.map(([name, icon], i) => ({ id: i + 101, type: 1, name, icon, parentId: null, active: true, sort: i }))
  ]
  const cat = (name, type = 0) => categories.find(c => c.type === type && c.name === name).id
  const bill = (id, day, hour, category, cents, { account = EVERYDAY, note = '', type = 0, tax = null } = {}) => ({
    id, ledgerId: 1, type, categoryId: cat(category, type), accountId: account, toAccountId: null, amountCents: cents, currency: 'AUD', rate: 1,
    feeCents: 0, toAmountCents: null, note, photo: null, inBudget: true, recurringId: null, taxId: tax,
    atMillis: browserMillis(day, hour * 60 + (id * 7) % 60), offsetSeconds: browserOffset(browserMillis(day, hour * 60))
  })

  // A seeded walk, so it draws the same year each time.
  let seed = 11
  const random = n => (seed = (seed * 16807) % 2147483647) % n
  const cents = (low, high) => (low + random(high - low)) * 100 + random(20) * 5
  const bills = []
  let id = 100
  const add = (...a) => bills.push(bill(id++, ...a))
  // Yesterday and today are the bills written out below.
  for (let day = plusMonths(today, -11) - ymd(plusMonths(today, -11)).d + 1; day < today - 1; day++) {
    const d = ymd(day).d
    const wd = weekday(day)
    if (random(100) < 60) add(day, 12, 'Food', cents(9, 28), { note: ['Noodles', 'Sandwich', 'Sushi'][random(3)] })
    if (wd <= 5 && random(100) < 60) add(day, 8, 'Trans', 480, { note: 'Train' })
    if (wd === 6) add(day, 11, 'Daily nes.', cents(25, 70), { note: 'Supermarket' })
    if (wd === 5 && random(100) < 50) add(day, 20, 'Fun', cents(18, 60), { account: CARD, note: 'Cinema' })
    if (d === 1) add(day, 9, 'Rent', 140000, { note: 'Rent' })
    if (d === 2) add(day, 9, 'Salary', 420000, { note: 'Pay', type: 1 })
    if (d === 5) add(day, 7, 'Digital', day > plusMonths(today, -2) ? 1299 : 1199, { account: CARD, note: 'Music' })
    if (d === 9) add(day, 7, 'Membership', 4500, { account: CARD, note: 'Gym' })
    if (d === 16) add(day, 15, 'Education', cents(20, 60), { note: 'Course books', tax: 1 })
    if (d === 21 && random(100) < 60) add(day, 18, 'Side job', cents(150, 420), { note: 'Tutoring', type: 1 })
  }
  const recent = [
    bill(SPLIT, today, 10, 'Food', 8420, { note: 'Supermarket' }),
    bill(12, today, 9, 'Drink', 520, { account: CASH, note: 'Coffee' }),
    bill(SHARED, today - 1, 19, 'Food', 9000, { account: CARD, note: 'Dinner for three' }),
    bill(14, today - 1, 13, 'Fun', 4800, { account: RILEY, note: 'Mini golf' }),
    bill(15, today - 1, 8, 'Trans', 480, { note: 'Train' })
  ]
  const rule = (rid, note, category, amountCents, inDays) => {
    const start = plusMonths(today + inDays, -3)
    return { id: rid, ledgerId: 1, type: 0, categoryId: cat(category), accountId: EVERYDAY, toAccountId: null, amountCents, currency: 'AUD', note, startEpochDay: start, repeatKind: 'MONTHLY', repeatValue: ymd(start).d, minuteOfDay: 480, times: 0, generated: 3, inBudget: true, tagIds: '' }
  }
  const account = (aid, name, kind, icon, color, openingCents, sort, more = {}) => ({ id: aid, name, kind, icon, color, currency: 'AUD', openingCents, note: '', includeInTotal: true, archived: false, sort, ...more })
  const template = (tid, name, icon, category, amountCents, accountId = EVERYDAY) => ({ id: tid, type: 0, categoryId: cat(category), accountId, toAccountId: null, amountCents, currency: 'AUD', feeCents: 0, note: name, inBudget: true, tagIds: '', sort: tid - 1, name, icon })
  const shop = (sid, name, category, byItself = false) => ({ id: sid, key: name.toLowerCase().replace(' ', ''), out: true, name, type: 0, otherAccountId: null, recent: String(cat(category)), tagIds: '', inBudget: true, unchanged: 0, byItself, declined: false })

  return {
    version: 5,
    settings: JSON.stringify({ themeMode: 2, accent: 0, baseCurrency: 'AUD', budgetEnabled: true, startDay: 1, includeFuture: true }),
    ledgers: [
      { id: 1, name: 'General', cover: 0, currency: 'AUD', sort: 0 },
      { id: 2, name: 'Trip', cover: 4, currency: 'AUD', sort: 1 },
      { id: 3, name: 'Old flat', cover: 2, currency: 'AUD', sort: 2, archived: true }
    ],
    accounts: [
      account(EVERYDAY, 'Everyday', 0, '💳', 0xff7c83fd, 240000, 0),
      account(CASH, 'Cash', 0, '💵', 0xff4caf50, 18000, 1),
      account(SAVER, 'Saver', 0, '🐖', 0xffd94cb5, 900000, 2),
      account(CARD, 'Credit card', 1, '💳', 0xffff9800, 0, 3),
      account(SAM, 'Sam', PERSON, '👤', 0xff26a69a, 0, 4),
      account(RILEY, 'Riley', PERSON, '👤', 0xff5c6bc0, 0, 5)
    ],
    categories,
    tags: [{ id: 1, name: 'Trip', color: 0xff42a5f5, sort: 0 }, { id: 2, name: 'Moving', color: 0xffec407a, sort: 1 }, { id: 3, name: 'Work', color: 0xff66bb6a, sort: 2 }],
    bills: [...bills, ...recent].sort((a, b) => a.id - b.id),
    billTags: [{ billId: 14, tagId: 1 }, ...bills.slice(-30, -26).map(b => ({ billId: b.id, tagId: 1 })), ...bills.slice(-9).map(b => ({ billId: b.id, tagId: 3 })), ...bills.filter(b => b.note === 'Supermarket').slice(-4).map(b => ({ billId: b.id, tagId: 2 }))],
    billParts: [{ billId: SPLIT, categoryId: cat('Food'), amountCents: 6220, note: '' }, { billId: SPLIT, categoryId: cat('Daily nes.'), amountCents: 2200, note: '' }],
    billShares: [{ billId: SHARED, accountId: SAM, amountCents: 3000 }, { billId: SHARED, accountId: RILEY, amountCents: 3000 }],
    budgets: [{ id: 1, categoryId: null, amountCents: 300000 }, { id: 2, categoryId: cat('Food'), amountCents: 60000 }],
    recurring: [rule(1, 'Phone plan', 'Digital', 3500, 2), rule(2, 'Internet', 'Service', 6900, 5)],
    plans: [{ id: 1, type: 'FLEXIBLE', name: 'Holiday', icon: '🏖️', targetCents: 300000, startCents: 0, currency: 'AUD', startEpochDay: plusMonths(today, -3), repeatKind: 'MONTHLY', repeatValue: 1, repetitions: 12, accountId: SAVER, note: '', fromAccountId: EVERYDAY }],
    deposits: [80, 45, 12].map((ago, i) => ({ id: i + 1, planId: 1, amountCents: 40000, atMillis: browserMillis(today - ago, 540), fromAccountId: EVERYDAY })),
    checklists: [{ id: 1, name: 'Groceries', sort: 0 }, { id: 2, name: 'Before the trip', sort: 1 }],
    checklistItems: [
      { id: 1, checklistId: 1, text: 'Milk', done: true, sort: 0 }, { id: 2, checklistId: 1, text: 'Bread', done: false, sort: 1 },
      { id: 3, checklistId: 1, text: 'Eggs', done: false, sort: 2 }, { id: 4, checklistId: 2, text: 'Travel card', done: false, sort: 0 }
    ],
    reminders: [{ id: 1, name: 'Evening', minuteOfDay: 1260, repeat: 0, title: 'Time to record your accounts', body: 'Record one now', enabled: true, startEpochDay: today - 30 }],
    rates: [{ code: 'USD', rate: 1.52, sort: 0 }, { code: 'EUR', rate: 1.66, sort: 1 }, { code: 'JPY', rate: 0.0101, sort: 2 }],
    adjustments: [],
    templates: [
      template(COFFEE, 'Coffee', '☕', 'Drink', 520, CASH), template(2, 'Train', '', 'Trans', 480), template(3, 'Lunch at uni', '🍜', 'Food', 0), template(4, 'Groceries', '🛒', 'Daily nes.', 0),
      { ...template(TO_SAVINGS, 'To savings', '🐖', 'Food', 20000), type: 2, categoryId: null, toAccountId: SAVER, note: '' }
    ],
    shops: [shop(1, 'Corner Coffee', 'Drink', true), shop(2, 'Harbour Grocer', 'Food'), shop(3, 'Harbour Books', 'Education')],
    holdings: [
      { id: 1, name: 'World index fund', kind: 0, symbol: 'WORLD', currency: 'AUD', includeInTotal: true, archived: false, sort: 0, note: '' },
      { id: 2, name: 'Super', kind: 2, symbol: '', currency: 'AUD', includeInTotal: true, archived: false, sort: 1, note: '' }
    ],
    lots: [{ id: 1, holdingId: 1, epochDay: plusMonths(today, -8), units: '40', cents: 392000, billId: null }],
    prices: [0, 1, 2, 3, 4, 5, 6, 7, 8].map(n => ({ symbol: 'WORLD', epochDay: plusMonths(today, -n), price: 112.4 - n * 1.8, currency: 'AUD' })),
    valuations: [{ holdingId: 2, epochDay: plusMonths(today, -5), valueCents: 1840000 }, { holdingId: 2, epochDay: today - 20, valueCents: 1935000 }],
    subscriptions: [
      { id: 1, key: 'music', name: 'Music', categoryId: cat('Digital'), cadence: 'MONTHLY', status: 0, recurringId: null },
      { id: 2, key: 'gym', name: 'Gym', categoryId: cat('Membership'), cadence: 'MONTHLY', status: 0, recurringId: null }
    ],
    taxKinds: [{ id: 1, name: 'Study', sort: 0 }, { id: 2, name: 'Work', sort: 1 }, { id: 3, name: 'Donations', sort: 2 }],
    views: []
  }
}
