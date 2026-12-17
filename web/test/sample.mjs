// A made-up wallet, as the phone's backup writes one, for the tests, the browser suite and the
// screenshots. Its bills sit around [today] (an epoch day), so this month always has some. Nothing in
// it is anyone's real money.

import { crc32, deflateSync } from 'node:zlib'

export const OFFSET = 10 * 3600 // the zone the made-up phone was in: +10:00

/** [rows] without their ids: rows the page makes take a new id each time (lib/edits.js newId). */
export const withoutIds = rows => rows.map(({ id, ...rest }) => rest)

/** Whether [id] is one the page gives a new row (lib/edits.js newId): from 2^32 up, and exact in JavaScript. */
export const isNewId = id => Number.isSafeInteger(id) && id >= 2 ** 32

/** Whether [ids] keep the order they were made in: each past the one before. */
export const increasing = ids => ids.every((x, i) => i === 0 || x > ids[i - 1])

/** The instant [minutes] into [day], on the made-up phone's clock. */
export const at = (day, minutes, offset = OFFSET) => (day * 86400 + minutes * 60 - offset) * 1000

/** The epoch day of the 1st of [today]'s calendar month, [back] months before. */
export function monthStart(today, back = 0) {
  const d = new Date(today * 86400000)
  return Math.floor(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - back, 1) / 86400000)
}

export function sampleSettings(extra = {}) {
  return {
    themeMode: 2,
    accent: 0,
    baseCurrency: 'AUD',
    budgetEnabled: true,
    startDay: 1,
    separators: 0,
    decimals: 0,
    cardStyle: 1,
    homeLedger: 0,
    lastAccountId: 2,
    includeFuture: true,
    carryover: true,
    // A setting only a newer phone knows: the page keeps it as it is.
    laterSetting: { kept: true },
    ...extra
  }
}

/** The document: every list the phone writes, plus a key from a newer phone. */
export function sampleDoc(today, { settings = {}, bills = null } = {}) {
  const m0 = monthStart(today)
  const m1 = monthStart(today, 1)
  // This month's days up to today, spread out, and a few in the month before.
  const day = n => Math.min(m0 + n, today)
  let id = 0
  const bill = (d, minutes, fields) => ({
    id: ++id,
    ledgerId: 1,
    type: 0,
    categoryId: null,
    accountId: 2,
    toAccountId: null,
    amountCents: 0,
    currency: 'AUD',
    rate: 1.0,
    feeCents: 0,
    toAmountCents: null,
    note: '',
    photo: null,
    atMillis: at(d, minutes),
    inBudget: true,
    recurringId: null,
    offsetSeconds: OFFSET,
    ...fields
  })
  const list = bills ?? [
    bill(m1 + 2, 9 * 60, { type: 1, categoryId: 30, amountCents: 420000, note: 'Pay' }),
    bill(m1 + 5, 12 * 60 + 30, { categoryId: 1, amountCents: 1850, note: 'Noodles' }),
    bill(m1 + 20, 18 * 60, { categoryId: 4, amountCents: 129000, note: 'Rent' }),
    bill(day(0), 8 * 60 + 5, { type: 1, categoryId: 30, amountCents: 420000, note: 'Pay' }),
    bill(day(1), 12 * 60 + 15, { categoryId: 2, amountCents: 1450, note: 'Lunch with team' }),
    bill(day(1), 19 * 60 + 40, { categoryId: 1, amountCents: 3260, accountId: 1 }),
    bill(day(2), 7 * 60 + 50, { categoryId: 3, amountCents: 540 }),
    bill(day(3), 18 * 60, { categoryId: 4, amountCents: 129000, note: 'Rent' }),
    bill(day(3), 20 * 60 + 10, { type: 2, accountId: 2, toAccountId: 1, amountCents: 20000, feeCents: 150 }),
    bill(day(4), 13 * 60, { categoryId: 5, amountCents: 6999, inBudget: false, note: 'Game' }),
    bill(day(5), 10 * 60 + 30, { categoryId: 6, amountCents: 2500000, currency: 'VND', rate: 0.0000588, accountId: 4, note: 'Pho' }),
    bill(day(6), 11 * 60, { type: 1, categoryId: 31, amountCents: 5000, accountId: 1, note: 'Birthday' }),
    bill(today, 9 * 60 + 20, { categoryId: 2, amountCents: 480, accountId: 1, note: 'Flat white', photo: 'receipt-1.png' })
  ]
  const doc = {
    version: 3,
    settings: JSON.stringify(sampleSettings(settings)),
    ledgers: [
      { id: 1, name: 'Daily', cover: 0, currency: 'AUD', sort: 0 },
      { id: 2, name: 'Trip', cover: 4, currency: 'AUD', sort: 1 }
    ],
    accounts: [
      { id: 1, name: 'Cash', kind: 0, icon: '💵', color: 0xff4caf50, currency: 'AUD', openingCents: 15000, note: '', includeInTotal: true, archived: false, sort: 0 },
      { id: 2, name: 'Everyday', kind: 0, icon: '💳', color: 0xff7c83fd, currency: 'AUD', openingCents: 350000, note: '', includeInTotal: true, archived: false, sort: 1 },
      { id: 3, name: 'Credit Card', kind: 1, icon: '💳', color: 0xffff9800, currency: 'AUD', openingCents: -42000, note: '', includeInTotal: true, archived: false, sort: 2 },
      { id: 4, name: 'Dong wallet', kind: 0, icon: '🪙', color: 0xffffc107, currency: 'VND', openingCents: 100000000, note: '', includeInTotal: true, archived: false, sort: 3 },
      { id: 5, name: 'Old card', kind: 0, icon: '💳', color: 0xff8e8e93, currency: 'AUD', openingCents: 0, note: '', includeInTotal: true, archived: true, sort: 4 }
    ],
    categories: [
      { id: 1, type: 0, name: 'Food', icon: '🍗', parentId: null, active: true, sort: 0 },
      { id: 2, type: 0, name: 'Coffee', icon: '☕', parentId: 1, active: true, sort: 0 },
      { id: 3, type: 0, name: 'Trans', icon: '🚌', parentId: null, active: true, sort: 1 },
      { id: 4, type: 0, name: 'Rent', icon: '🏠', parentId: null, active: true, sort: 2 },
      { id: 5, type: 0, name: 'Gaming', icon: '🎮', parentId: null, active: true, sort: 3 },
      { id: 6, type: 0, name: 'Noodles', icon: '🍜', parentId: 1, active: true, sort: 1 },
      { id: 7, type: 0, name: 'Gift', icon: '🎁', parentId: null, active: true, sort: 4 },
      { id: 8, type: 0, name: 'Old', icon: '⭐', parentId: null, active: false, sort: 5 },
      { id: 30, type: 1, name: 'Salary', icon: '👛', parentId: null, active: true, sort: 0 },
      { id: 31, type: 1, name: 'Gift', icon: '🧧', parentId: null, active: true, sort: 1 },
      { id: 32, type: 1, name: 'Side job', icon: '🏪', parentId: null, active: true, sort: 2 }
    ],
    tags: [
      { id: 1, name: 'Work', color: 0xff42a5f5, sort: 0 },
      { id: 2, name: 'Family', color: 0xffec407a, sort: 1 }
    ],
    bills: [...list].sort((a, b) => a.id - b.id),
    billTags: bills ? [] : [{ billId: 5, tagId: 1 }, { billId: 12, tagId: 2 }],
    budgets: [
      { id: 1, categoryId: null, amountCents: 200000 },
      { id: 2, categoryId: 1, amountCents: 40000 }
    ],
    recurring: [],
    plans: [],
    deposits: [],
    checklists: [{ id: 1, name: 'Groceries', sort: 0 }],
    checklistItems: [{ id: 1, checklistId: 1, text: 'Milk', done: false, sort: 0 }],
    reminders: [],
    rates: [
      { code: 'USD', rate: 1.52, sort: 0 },
      { code: 'VND', rate: 0.0000588, sort: 1 }
    ],
    adjustments: [{ id: 1, accountId: 1, atMillis: at(day(2), 21 * 60), beforeCents: 20000, afterCents: 18000, offsetSeconds: OFFSET }],
    // A list only a newer phone writes: the page keeps it as it is.
    laterList: [{ id: 1, what: 'kept' }]
  }
  return doc
}

/** A made-up receipt photo: a white slip with grey lines, as a PNG. */
export function receiptPng(width = 120, height = 168) {
  const rows = []
  for (let y = 0; y < height; y++) {
    const row = Buffer.alloc(1 + width * 3, 0xff)
    const line = y > 12 && y < height - 12 && y % 14 < 3
    for (let x = 0; x < width; x++) {
      const ink = line && x > 12 && x < (y % 28 < 14 ? width - 12 : width * 0.6)
      if (ink) row.fill(0xa0, 1 + x * 3, 4 + x * 3)
    }
    row[0] = 0
    rows.push(row)
  }
  const chunk = (type, data) => {
    const head = Buffer.alloc(8)
    head.writeUInt32BE(data.length, 0)
    head.write(type, 4, 'ascii')
    const sum = Buffer.alloc(4)
    sum.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])) >>> 0, 0)
    return Buffer.concat([head, data, sum])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr.set([8, 2, 0, 0, 0], 8)
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))])
}

/**
 * The made-up wallet with everything else the phone keeps: a year of bills for the charts, recurring
 * rules, savings plans with deposits, templates, reminders, more checklists, a shop learned from a
 * bank's notice and a second savings account. For the screenshots and the tests of those pages; the
 * plain sampleDoc stays as the older tests know it.
 */
export function richDoc(today, options = {}) {
  const doc = sampleDoc(today, options)
  const m0 = monthStart(today)
  let id = Math.max(...doc.bills.map(b => b.id))
  const bill = (d, minutes, fields) => ({
    id: ++id, ledgerId: 1, type: 0, categoryId: null, accountId: 2, toAccountId: null, amountCents: 0, currency: 'AUD', rate: 1.0,
    feeCents: 0, toAmountCents: null, note: '', photo: null, atMillis: at(d, minutes), inBudget: true, recurringId: null, offsetSeconds: OFFSET, ...fields
  })
  // A seeded walk, so every run draws the same year.
  let seed = 7
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
  const more = []
  for (let back = 11; back >= 1; back--) {
    const start = monthStart(today, back)
    const length = monthStart(today, back - 1) - start
    more.push(bill(start + 1, 9 * 60, { type: 1, categoryId: 30, amountCents: 420000, note: 'Pay' }))
    more.push(bill(start + 14, 18 * 60, { categoryId: 4, amountCents: 129000, note: 'Rent' }))
    if (back % 3 === 0) more.push(bill(start + 9, 15 * 60, { type: 1, categoryId: 32, amountCents: 35000 + Math.round(rand() * 40000), note: 'Design job' }))
    for (let d = 0; d < length; d += 1 + Math.floor(rand() * 3)) {
      const pick = rand()
      if (pick < 0.45) more.push(bill(start + d, 8 * 60 + Math.floor(rand() * 90), { categoryId: 2, amountCents: 450 + Math.round(rand() * 2) * 50, accountId: 1, note: 'Flat white' }))
      else if (pick < 0.75) more.push(bill(start + d, 12 * 60 + Math.floor(rand() * 120), { categoryId: 1, amountCents: 1200 + Math.round(rand() * 2600) }))
      else if (pick < 0.9) more.push(bill(start + d, 7 * 60 + 40, { categoryId: 3, amountCents: 540 }))
      else more.push(bill(start + d, 20 * 60, { categoryId: 5, amountCents: 1999 + Math.round(rand() * 6000), inBudget: false, note: 'Game' }))
    }
  }
  // The phone plan, recorded three months running by its rule.
  const ruleStart = plusMonthsDay(today + 2, -3)
  for (let i = 0; i < 3; i++) more.push(bill(plusMonthsDay(ruleStart, i), 9 * 60, { categoryId: 9, amountCents: 4500, note: 'Phone plan', recurringId: 1 }))
  doc.bills = [...doc.bills, ...more].sort((a, b) => a.id - b.id)
  doc.categories.push({ id: 9, type: 0, name: 'Bills', icon: '🧾', parentId: null, active: true, sort: 6 })
  doc.accounts.push({ id: 6, name: 'Savings', kind: 0, icon: '💰', color: 0xff26a69a, currency: 'AUD', openingCents: 120000, note: '', includeInTotal: true, archived: false, sort: 5 })
  doc.recurring = [
    { id: 1, ledgerId: 1, type: 0, categoryId: 9, accountId: 2, toAccountId: null, amountCents: 4500, currency: 'AUD', note: 'Phone plan', startEpochDay: ruleStart, repeatKind: 'MONTHLY', repeatValue: new Date(ruleStart * 86400000).getUTCDate(), minuteOfDay: 540, times: 0, generated: 3, every: 1, inBudget: true, tagIds: '' },
    { id: 2, ledgerId: 1, type: 2, categoryId: null, accountId: 2, toAccountId: 6, amountCents: 5000, currency: 'AUD', note: 'Put away', startEpochDay: today + 1, repeatKind: 'WEEKLY', repeatValue: ((today + 1 + 3) % 7) + 1, minuteOfDay: 480, times: 12, generated: 0, every: 1, inBudget: true, tagIds: '' }
  ]
  doc.plans = [
    { id: 1, type: 'FIXED', name: 'Holiday', icon: '🏖', targetCents: 300000, startCents: 0, currency: 'AUD', startEpochDay: monthStart(today, 2), repeatKind: 'MONTHLY', repeatValue: 1, repetitions: 12, accountId: 6, note: '', fromAccountId: 2 },
    { id: 2, type: 'INCREMENT', name: '52 weeks', icon: '🐖', targetCents: 1378000, startCents: 1000, currency: 'AUD', startEpochDay: monthStart(today, 1), repeatKind: 'WEEKLY', repeatValue: 1, repetitions: 52, accountId: null, note: '', fromAccountId: null },
    { id: 3, type: 'FLEXIBLE', name: 'New laptop', icon: '📦', targetCents: 200000, startCents: 0, currency: 'AUD', startEpochDay: monthStart(today, 1), repeatKind: 'MONTHLY', repeatValue: 1, repetitions: 12, accountId: null, note: '', fromAccountId: null }
  ]
  doc.deposits = [
    { id: 1, planId: 1, amountCents: 25000, atMillis: at(monthStart(today, 2) + 1, 10 * 60), fromAccountId: 2 },
    { id: 2, planId: 1, amountCents: 25000, atMillis: at(monthStart(today, 1) + 1, 10 * 60), fromAccountId: 2 },
    { id: 3, planId: 2, amountCents: 1000, atMillis: at(monthStart(today, 1) + 2, 10 * 60), fromAccountId: null },
    { id: 4, planId: 2, amountCents: 2000, atMillis: at(monthStart(today, 1) + 9, 10 * 60), fromAccountId: null },
    { id: 5, planId: 3, amountCents: 40000, atMillis: at(m0, 10 * 60), fromAccountId: null }
  ]
  doc.checklists.push({ id: 2, name: 'Before the trip', sort: 1 })
  doc.checklistItems.push(
    { id: 2, checklistId: 1, text: 'Bread', done: true, sort: 1 },
    { id: 3, checklistId: 1, text: 'Eggs', done: false, sort: 2 },
    { id: 4, checklistId: 2, text: 'Travel card', done: false, sort: 0 },
    { id: 5, checklistId: 2, text: 'Adapter', done: false, sort: 1 })
  doc.reminders = [{ id: 1, name: 'Evening', minuteOfDay: 1260, repeat: 0, title: 'Time to record your accounts', body: 'Record one now', enabled: true, startEpochDay: today - 30 }]
  doc.templates = [
    { id: 1, type: 0, categoryId: 2, accountId: 1, toAccountId: null, amountCents: 480, currency: 'AUD', feeCents: 0, note: 'Flat white', inBudget: true, tagIds: '', sort: 0 },
    { id: 2, type: 0, categoryId: 3, accountId: 2, toAccountId: null, amountCents: 540, currency: 'AUD', feeCents: 0, note: '', inBudget: true, tagIds: '1', sort: 1 }
  ]
  doc.shops = [{ id: 1, key: 'corner cafe', out: true, name: 'Corner Cafe', type: 0, otherAccountId: null, recent: '2,2,1', tagIds: '', inBudget: true, unchanged: 2, byItself: false, declined: false }]
  return doc
}

/**
 * The made-up wallet as copy version 4 holds it (docs/next.md, "New data"), on top of richDoc: two
 * people (accounts of kind 2) with bills shared with them, paid by one and settled; bills split over
 * categories; holdings of every kind, with lots, values and a year of daily prices; two decisions
 * about subscriptions; three tax labels on bills and a category; and one saved view. Every new row
 * has an id by version 4's rule, made "this morning", so each [today] gives the same ones. For the
 * pages that read version 4's tables; richDoc and sampleDoc stay as the older tests know them.
 */
export function nextDoc(today, options = {}) {
  const doc = richDoc(today, options)
  doc.version = 4
  doc.settings = JSON.stringify({ ...JSON.parse(doc.settings), fyStartMonth: 7, ratesAuto: true, ratesManual: 'VND', ...(options.settings ?? {}) })
  // Ids by version 4's rule (lib/edits.js newId), as made one after another at 07:00 today.
  let last = Math.max((at(today, 7 * 60) - Date.UTC(2026, 0, 1)) * 128, 2 ** 32)
  const nid = () => ++last
  const bill = (d, minutes, fields) => ({
    id: nid(), ledgerId: 1, type: 0, categoryId: null, accountId: 2, toAccountId: null, amountCents: 0, currency: 'AUD', rate: 1.0,
    feeCents: 0, toAmountCents: null, note: '', photo: null, atMillis: at(d, minutes), inBudget: true, recurringId: null, offsetSeconds: OFFSET, ...fields
  })

  // Tax labels, and a category that gives one to its new bills.
  const work = { id: nid(), name: 'Work', sort: 0 }
  const study = { id: nid(), name: 'Study', sort: 1 }
  const donations = { id: nid(), name: 'Donations', sort: 2 }
  doc.taxKinds = [work, study, donations]
  const household = { id: nid(), type: 0, name: 'Household', icon: '🧺', parentId: null, active: true, sort: 7 }
  const charity = { id: nid(), type: 0, name: 'Charity', icon: '🎗', parentId: null, active: true, sort: 8, taxId: donations.id }
  doc.categories.push(household, charity)

  // Two people: what they owe you is their balance.
  const sam = { id: nid(), name: 'Sam', kind: 2, icon: '🧑', color: 0xff5c6bc0, currency: 'AUD', openingCents: 0, note: '', includeInTotal: true, archived: false, sort: 0 }
  const riley = { id: nid(), name: 'Riley', kind: 2, icon: '👩', color: 0xffef6c00, currency: 'AUD', openingCents: 0, note: '', includeInTotal: true, archived: false, sort: 1 }
  doc.accounts.push(sam, riley)

  const more = []
  // Split over two categories: the bill's own category is its largest part.
  const supermarket = bill(today - 3, 17 * 60, { categoryId: 1, amountCents: 12480, note: 'Supermarket' })
  // Dinner for three, paid by you, shared evenly.
  const dinner = bill(today - 6, 20 * 60, { categoryId: 1, amountCents: 9000, note: 'Dinner' })
  // Split and shared: Sam owes a third of the groceries.
  const groceries = bill(today - 10, 11 * 60, { categoryId: 1, amountCents: 6000, note: 'Groceries' })
  // Paid by Riley for you: you owe it.
  const present = bill(today - 12, 15 * 60, { categoryId: 7, accountId: riley.id, amountCents: 4500, note: 'Present for Mum' })
  // Sam settles up part of what they owe.
  const settle = bill(today - 2, 9 * 60, { type: 2, accountId: sam.id, toAccountId: 2, amountCents: 3000, note: 'Settle up' })
  more.push(supermarket, dinner, groceries, present, settle)
  doc.billParts = [
    { billId: supermarket.id, categoryId: 1, amountCents: 9000, note: '' },
    { billId: supermarket.id, categoryId: household.id, amountCents: 3480, note: 'Cleaning' },
    { billId: groceries.id, categoryId: 1, amountCents: 4000, note: '' },
    { billId: groceries.id, categoryId: household.id, amountCents: 2000, note: '' }
  ]
  doc.billShares = [
    { billId: dinner.id, accountId: sam.id, amountCents: 3000 },
    { billId: dinner.id, accountId: riley.id, amountCents: 3000 },
    { billId: groceries.id, accountId: sam.id, amountCents: 2000 }
  ]

  // Tax labels on bills: work travel and the design jobs, a course, gifts to charity; some with receipts.
  for (const b of doc.bills) if (b.note === 'Design job') b.taxId = work.id
  const course = bill(today - 20, 10 * 60, { categoryId: 1, amountCents: 34900, note: 'Online course', taxId: study.id, photo: 'receipt-1.png' })
  const gift = bill(today - 25, 12 * 60, { categoryId: charity.id, amountCents: 5000, note: 'Food bank', taxId: donations.id })
  const conference = bill(today - 40, 8 * 60, { categoryId: 3, amountCents: 18900, note: 'Train to conference', taxId: work.id, photo: 'receipt-1.png' })
  more.push(course, gift, conference)

  // Music, monthly for a year, its price up three months ago; and coffee, which isn't a subscription.
  for (let back = 11; back >= 0; back--) {
    const day = Math.min(monthStart(today, back) + 4, today)
    more.push(bill(day, 6 * 60, { categoryId: 9, amountCents: back < 3 ? 1299 : 1199, note: 'Music' }))
  }
  doc.subscriptions = [
    { id: nid(), key: 'music', name: 'Music', categoryId: 9, cadence: 'MONTHLY', status: 0, recurringId: null },
    { id: nid(), key: 'flat white', name: 'Flat white', categoryId: 2, cadence: 'WEEKLY', status: 1, recurringId: null }
  ]
  doc.bills = [...doc.bills, ...more].sort((a, b) => a.id - b.id)

  // Holdings of every kind: two priced by symbol with lots, four valued now and then.
  const fund = { id: nid(), name: 'Index fund', kind: 0, symbol: 'VAS.AX', currency: 'AUD', includeInTotal: true, archived: false, sort: 0, note: '' }
  const coin = { id: nid(), name: 'Bitcoin', kind: 1, symbol: 'BTC', currency: 'AUD', includeInTotal: true, archived: false, sort: 1, note: '' }
  const pension = { id: nid(), name: 'Super', kind: 2, symbol: '', currency: 'AUD', includeInTotal: true, archived: false, sort: 2, note: '' }
  const flat = { id: nid(), name: 'Flat', kind: 3, symbol: '', currency: 'AUD', includeInTotal: true, archived: false, sort: 3, note: 'Half share' }
  const car = { id: nid(), name: 'Car', kind: 4, symbol: '', currency: 'AUD', includeInTotal: true, archived: false, sort: 4, note: '' }
  const watch = { id: nid(), name: 'Watch', kind: 5, symbol: '', currency: 'AUD', includeInTotal: false, archived: false, sort: 5, note: '' }
  doc.holdings = [fund, coin, pension, flat, car, watch]
  doc.lots = [
    { id: nid(), holdingId: fund.id, epochDay: today - 330, units: '20', cents: 190000, billId: null },
    { id: nid(), holdingId: fund.id, epochDay: today - 120, units: '10.5', cents: 105000, billId: null },
    { id: nid(), holdingId: fund.id, epochDay: today - 30, units: '-5', cents: -52000, billId: null },
    { id: nid(), holdingId: coin.id, epochDay: today - 200, units: '0.015', cents: 150000, billId: null }
  ]
  doc.valuations = [
    ...[330, 240, 150, 60].map((back, i) => ({ holdingId: pension.id, epochDay: today - back, valueCents: 8500000 + i * 210000 })),
    { holdingId: flat.id, epochDay: today - 300, valueCents: 42000000 },
    { holdingId: flat.id, epochDay: today - 90, valueCents: 43500000 },
    { holdingId: car.id, epochDay: today - 350, valueCents: 1800000 },
    { holdingId: car.id, epochDay: today - 10, valueCents: 1550000 },
    { holdingId: watch.id, epochDay: today - 200, valueCents: 120000 }
  ].sort((a, b) => a.holdingId - b.holdingId || a.epochDay - b.epochDay)
  // A year of closing prices: the fund on weekdays only, the coin every day. A seeded walk.
  let seed = 11
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
  const prices = []
  let fundPrice = 95
  let coinPrice = 98000
  for (let d = today - 365; d < today; d++) {
    fundPrice = Math.max(80, fundPrice * (1 + (rand() - 0.47) * 0.012))
    coinPrice = Math.max(40000, coinPrice * (1 + (rand() - 0.48) * 0.04))
    const weekday = ((d % 7) + 7 + 3) % 7 // 0 Monday ... 6 Sunday (1970-01-01 was a Thursday)
    if (weekday < 5) prices.push({ symbol: 'VAS.AX', epochDay: d, price: Math.round(fundPrice * 100) / 100, currency: 'AUD' })
    prices.push({ symbol: 'BTC', epochDay: d, price: Math.round(coinPrice), currency: 'AUD' })
  }
  doc.prices = prices.sort((a, b) => (a.symbol < b.symbol ? -1 : a.symbol > b.symbol ? 1 : a.epochDay - b.epochDay))

  doc.views = [{ id: nid(), name: 'Spending by category', spec: JSON.stringify({ rows: 'category', columns: 'month', measure: 'spending', filter: {} }), sort: 0 }]
  return doc
}

/** [day] moved by [n] months, kept within the month. */
function plusMonthsDay(day, n) {
  const d = new Date(day * 86400000)
  const y = d.getUTCFullYear()
  const m = d.getUTCMonth() + n
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate()
  return Math.floor(Date.UTC(y, m, Math.min(d.getUTCDate(), last)) / 86400000)
}

/**
 * The made-up year for Analysis: richDoc with two saved views, a tax label on the games, more tags,
 * and this month's latest coffee entered twice.
 */
export function analysisDoc(today) {
  const doc = richDoc(today)
  const view = (id, name, spec, sort) => ({ id, name, spec: JSON.stringify(spec), sort })
  const query = (extra = {}) => ({ text: '', types: [], categories: [], ledgers: [], accounts: [], tags: [], minCents: null, maxCents: null, start: null, end: null, ...extra })
  doc.views = [
    view(1, 'Food by week', { rows: 'category', cols: 'week', measure: 'spending', query: query({ categories: [1] }) }, 0),
    view(2, 'Net by quarter', { rows: 'top', cols: 'quarter', measure: 'net', query: query() }, 1)
  ]
  doc.taxKinds = [{ id: 1, name: 'Work', sort: 0 }, { id: 2, name: 'Donations', sort: 1 }]
  for (const b of doc.bills) if (b.note === 'Game') b.taxId = 1
  const coffees = doc.bills.filter(b => b.note === 'Flat white')
  for (const b of coffees.slice(-40).filter((_, i) => i % 3 === 0)) doc.billTags.push({ billId: b.id, tagId: 1 })
  const latest = coffees.filter(b => b.atMillis <= at(today, 23 * 60)).at(-1)
  doc.bills.push({ ...latest, id: Math.max(...doc.bills.map(b => b.id)) + 1, atMillis: latest.atMillis + 4 * 60_000, photo: 'receipt-1.jpg' })
  return doc
}
