// What each holding is worth (docs/next.md part 6), worked out as the phone does
// (data/HoldingFigures.kt) and as xrnhub does (hublib/wallet.py, Wallet.holding_value), so the three
// agree to the cent; the shared cases are docs/cases/holdings.json. Also the purchase model: a lot
// bought from an account is a transfer out of it to no account, a sale one into it from none.

import { convert, Dec } from './money.js'
import { monthOf, monthRange } from './periods.js'
import { TRANSFER } from './wallet.js'

/** The kinds (HoldingKind): [kind, name, icon]. Shares and funds, and crypto, are priced. */
export const KINDS = [
  [0, 'Shares and funds', '📈'],
  [1, 'Crypto', '🪙'],
  [2, 'Super', '🏦'],
  [3, 'Property', '🏠'],
  [4, 'Vehicle', '🚗'],
  [5, 'Other', '💎']
]
export const OTHER = 5
export const knownKind = kind => (Number.isInteger(kind) && kind >= 0 && kind <= OTHER ? kind : OTHER)
export const kindName = kind => KINDS[knownKind(kind)][1]
export const kindIcon = kind => KINDS[knownKind(kind)][2]

/** Worth its units at the day's price, rather than the last value entered (HoldingKind.priced). */
export const priced = kind => kind === 0 || kind === 1

/** [x] to the nearest whole, a half away from zero (2.5 is 3, -2.5 is -3): xrnhub's half_away. */
export function halfAway(x) {
  const r = Math.floor(Math.abs(x) + 0.5)
  return x < 0 && r !== 0 ? -r : r
}

// ---- symbols and units (Symbols, Units) ----

const SYMBOL = /^[A-Za-z0-9.\-^=]{1,20}$/

/** As a symbol is kept: trimmed and in capitals. */
export const cleanSymbol = text => String(text ?? '').trim().toUpperCase()

/** Letters, digits and . - ^ =, at most 20 of them. */
export const validSymbol = symbol => SYMBOL.test(symbol)

/** At most this many places after the point, as xrnhub rounds a sum of units to. */
export const UNIT_PLACES = 10
const TYPED_UNITS = new RegExp(`^\\d{1,12}([.,]\\d{1,${UNIT_PLACES}})?$`)

/** Units typed (a point or a comma before the fraction), above 0, as a Dec; null for anything else. */
export function parseUnits(text) {
  const t = String(text ?? '').trim()
  if (!TYPED_UNITS.test(t)) return null
  const d = Dec.parse(t.replace(',', '.'))
  return d && d.signum() > 0 ? d.stripped() : null
}

/** "12.5", "-3": as a lot keeps them. */
export const unitsText = d => d.stripped().plain()

/** A lot's units as a Dec, 0 for any the copy holds in a form the phone wouldn't take. */
export const lotUnits = lot => Dec.parse(String(lot.units ?? '')) ?? Dec.of(0)

/**
 * A sum of units as the number xrnhub multiplies by a price: its float sum rounded to 10 places, read
 * from the exact sum's text, which is the same number for every sum typed here (Units.toDouble).
 */
export function unitsNumber(d) {
  if (d.s <= UNIT_PLACES) return Number(d.plain())
  const p = 10n ** BigInt(d.s - UNIT_PLACES)
  const neg = d.u < 0n
  const a = neg ? -d.u : d.u
  let q = a / p
  const r = a - q * p
  if (r * 2n > p || (r * 2n === p && q % 2n === 1n)) q += 1n
  return Number(new Dec(neg ? -q : q, UNIT_PLACES).plain())
}

// ---- rates ----

// The server's rates by day, once the page has them (web/rates.js sets it; docs/next.md part 2): a
// function (wallet, code, day) giving the rate of a currency that follows the server, or null.
let dayRates = null

/** Lets [fn] give each day's rate to every holding's figure (web/rates.js). */
export function useDayRates(fn) {
  dayRates = fn
}

/**
 * A currency's rate to the base on [day] (Snapshot.rateOn). Every holding's figure asks here: the
 * server's rate of that day for a currency that follows it, once the page has heard it, else the
 * copy's (today's).
 */
export const rateOn = (wallet, code, day) => (code === wallet.base ? 1 : dayRates?.(wallet, code, day) ?? wallet.rate(code))

// ---- what a holding is worth (HoldingBook) ----

/** The last of [sorted] (by epochDay) on or before [day]. */
function latest(sorted, day) {
  let low = 0
  let high = sorted.length - 1
  let found = null
  while (low <= high) {
    const mid = (low + high) >> 1
    if (sorted[mid].epochDay <= day) {
      found = sorted[mid]
      low = mid + 1
    } else {
      high = mid - 1
    }
  }
  return found
}

const group = (list, key) => {
  const out = new Map()
  for (const r of list) {
    if (!out.has(r[key])) out.set(r[key], [])
    out.get(r[key]).push(r)
  }
  return out
}

export class HoldingBook {
  constructor(wallet) {
    this.wallet = wallet
    this.lots = group(wallet.lots, 'holdingId')
    for (const l of this.lots.values()) l.sort((a, b) => a.epochDay - b.epochDay || a.id - b.id)
    this.values = group(wallet.valuations, 'holdingId')
    for (const v of this.values.values()) v.sort((a, b) => a.epochDay - b.epochDay)
    this.prices = group(wallet.prices.filter(p => Number.isFinite(p.price) && p.price > 0), 'symbol')
    for (const p of this.prices.values()) p.sort((a, b) => a.epochDay - b.epochDay)
  }

  lotsOf(holdingId) {
    return this.lots.get(holdingId) ?? []
  }

  valuesOf(holdingId) {
    return this.values.get(holdingId) ?? []
  }

  pricesOf(symbol) {
    return this.prices.get(symbol) ?? []
  }

  /** The latest price of [symbol] on or before [day], or null. */
  priceOn(symbol, day) {
    return latest(this.pricesOf(symbol), day)
  }

  /** The newest price of [symbol] there is, or null. */
  latestPrice(symbol) {
    const list = this.pricesOf(symbol)
    return list[list.length - 1] ?? null
  }

  /** The units held at the end of [day]: what the lots bought, less what they sold. */
  unitsOn(holding, day) {
    return this.lotsOf(holding.id).filter(l => l.epochDay <= day).reduce((s, l) => s.add(lotUnits(l)), Dec.of(0))
  }

  /**
   * What [holding] was worth at the end of [day] (HoldingValue): {units (a Dec, priced only), price
   * (the row, or null), valuedOn (a day, valued only), currency, valueCents, valueBaseCents, costCents
   * (null without lots), costBaseCents, unpriced, gainBaseCents, gainPercent}.
   */
  value(holding, day) {
    const w = this.wallet
    const lots = this.lotsOf(holding.id).filter(l => l.epochDay <= day)
    const cost = lots.length ? lots.reduce((s, l) => s + l.cents, 0) : null
    const costBase = cost === null ? null : convert(cost, rateOn(w, holding.currency, day)) || 0
    let found
    if (priced(holding.kind)) {
      const units = lots.reduce((s, l) => s.add(lotUnits(l)), Dec.of(0))
      const price = this.priceOn(holding.symbol, day)
      const currency = price?.currency ?? holding.currency
      // As xrnhub: units × price × 100 in floating point, then a half away from zero.
      const cents = price ? halfAway(unitsNumber(units) * price.price * 100) : 0
      found = { units, price, valuedOn: null, currency, valueCents: cents, valueBaseCents: convert(cents, rateOn(w, currency, day)) || 0 }
    } else {
      const v = latest(this.valuesOf(holding.id), day)
      const cents = v?.valueCents ?? 0
      found = { units: null, price: null, valuedOn: v?.epochDay ?? null, currency: holding.currency, valueCents: cents, valueBaseCents: convert(cents, rateOn(w, holding.currency, day)) || 0 }
    }
    return {
      ...found,
      costCents: cost,
      costBaseCents: costBase,
      unpriced: found.units !== null && found.price === null,
      gainBaseCents: costBase === null ? null : found.valueBaseCents - costBase,
      gainPercent: costBase !== null && costBase > 0 ? ((found.valueBaseCents - costBase) * 100) / costBase : null
    }
  }

  /** [holding] now and at the end of the accounting month before the one holding [today], with the change. */
  figures(holding, today) {
    const rules = this.wallet.rules
    const before = monthRange(monthOf(today, rules) - 1, rules).end
    const now = this.value(holding, today)
    const lastMonth = this.value(holding, before)
    return { now, lastMonth, changeBaseCents: now.valueBaseCents - lastMonth.valueBaseCents }
  }

  /** [holding]'s worth in the base at the end of each day from [from] to [to]: [[day, cents]]. */
  series(holding, from, to) {
    const out = []
    for (let d = from; d <= to; d++) out.push([d, this.value(holding, d).valueBaseCents])
    return out
  }

  /** The first day [holding] has a lot or a value, or null. */
  firstDay(holding) {
    const days = [this.lotsOf(holding.id)[0]?.epochDay, this.valuesOf(holding.id)[0]?.epochDay].filter(d => d !== undefined)
    return days.length ? Math.min(...days) : null
  }
}

// One book per wallet read: each Wallet makes its own list of holdings, which the wallets withOnly
// makes of it share, with the same lots, values, prices and rates.
const books = new WeakMap()

/** The HoldingBook of [wallet]. */
export function bookOf(wallet) {
  let book = books.get(wallet.holdings)
  if (!book) {
    book = new HoldingBook(wallet)
    books.set(wallet.holdings, book)
  }
  return book
}

/** Holdings as a list shows them: not archived, by kind's order then their own. */
export const shownHoldings = wallet => wallet.holdings.filter(h => !h.archived)

/** The holding and lot bill [billId] bought or sold units for ({holding, lot}), or null (Snapshot.lotOfBill). */
export function lotOfBill(wallet, billId) {
  // A new bill has no id, and neither has the bill of a lot no account paid for.
  if (billId === null || billId === undefined) return null
  const lot = wallet.lots.find(l => l.billId === billId)
  if (!lot) return null
  const holding = wallet.holdings.find(h => h.id === lot.holdingId)
  return holding ? { holding, lot } : null
}

// ---- recording a purchase or a sale (Snapshot.lotBill) ----

/** What a lot's bill says: "10 VAS.AX", "-5 VAS.AX", or the holding's name without a symbol. */
export const lotNote = (lot, holding) => `${unitsText(lotUnits(lot))} ${holding.symbol || String(holding.name ?? '').trim()}`.trim()

/** The account a lot's [bill] moves money through: the paying side of a purchase, the receiving side of a sale. */
export const lotAccountId = bill => (bill ? bill.accountId ?? bill.toAccountId ?? null : null)

/**
 * The bill fields [lot] moves through [accountId] as [holding]'s units come in or go out: a transfer out
 * of the account for a purchase (no receiving account), into it for a sale (no paying account); or
 * null when no money moved (a cost of 0). [before] is the bill it had, whose ledger, rate and budget
 * mark it keeps; [rate], when given, is the bill's rate instead.
 */
export function lotBillFields(wallet, lot, holding, accountId, ledgerId, atMillis, before = null, rate = null) {
  if (lot.cents === 0) return null
  const sale = lotUnits(lot).signum() < 0
  const currency = holding.currency
  return {
    ledgerId: before?.ledgerId ?? ledgerId,
    type: TRANSFER,
    categoryId: null,
    accountId: sale ? null : accountId,
    toAccountId: sale ? accountId : null,
    amountCents: Math.abs(lot.cents),
    currency,
    // The rate the lot's page worked out (web/rates.js lotRate: the lot day's), else as before.
    rate: rate ?? (before && before.currency === currency ? before.rate : wallet.rate(currency)),
    feeCents: 0,
    note: lotNote(lot, holding),
    inBudget: before?.inBudget ?? true,
    photo: before?.photo ?? null,
    atMillis
  }
}

// ---- net worth by kind (data/NetWorth.kt) ----

/** What net worth is made of, in this order (WorthKind, xrnhub's WORTH_KINDS). */
export const WORTH_KINDS = ['accounts', 'people', 'shares', 'crypto', 'super', 'property', 'vehicle', 'other']
export const WORTH_NAMES = ['Accounts', 'People', 'Shares and funds', 'Crypto', 'Super', 'Property', 'Vehicles', 'Other']
export const worthKindOf = kind => 2 + knownKind(kind)

/**
 * Net worth at the end of [day] (Snapshot.worth): {byKind, assets, debts, net}. Net assets (the
 * accounts and, once they count, the people) with the holdings counted in total and not archived beside
 * it. The people are what net assets holds beyond your own accounts. A holding worth less than nothing
 * is a debt.
 */
export function worth(wallet, day) {
  const sum = wallet.netAssets()
  const byKind = WORTH_KINDS.map(() => 0)
  let own = 0
  for (const a of wallet.accounts) if (a.includeInTotal && !a.archived) own += wallet.balanceInBase(a)
  byKind[0] = own
  byKind[1] = sum.net - own
  let assets = sum.assets
  let debts = sum.debts
  const book = bookOf(wallet)
  for (const h of wallet.holdings) {
    if (!h.includeInTotal || h.archived) continue
    const cents = book.value(h, day).valueBaseCents
    byKind[worthKindOf(h.kind)] += cents
    if (cents < 0) debts += cents
    else assets += cents
  }
  return { byKind, assets, debts, net: assets + debts }
}
