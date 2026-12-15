// A made-up wallet, as the phone's backup writes one, for the tests, the browser suite and the
// screenshots. Its bills sit around [today] (an epoch day), so this month always has some. Nothing in
// it is anyone's real money.

import { crc32, deflateSync } from 'node:zlib'

export const OFFSET = 10 * 3600 // the zone the made-up phone was in: +10:00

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
