// The wallet's figures, worked out as the phone works them (app/.../data/Snapshot.kt and the
// screens that read it): Home's month and days, account balances and net assets, the budget with
// rollover, and Reports' category ranking. Every figure here must be the phone's to the cent.

import { allocationIndex } from './allocation.js'
import { convert, moneyFormat, money as moneyText, plain as plainText, signed as signedText, currencySymbol, scaled, fromCents } from './money.js'
import { browserOffset, inRange, localDay, localMinutes, monthRange, parseMonth, periodRules } from './periods.js'

export const EXPENSE = 0
export const INCOME = 1
export const TRANSFER = 2
export const ALL_LEDGERS = 0
export const SAVINGS = 0
export const CREDIT = 1
/** An account of kind 2 is a person (docs/next.md part 3): kept out of [Wallet.accounts], in [Wallet.people]. */
export const PERSON = 2

/** The settings the page reads, with the phone's defaults for any a copy lacks. */
export const DEFAULT_SETTINGS = {
  nickname: 'Me',
  avatar: '🦊',
  themeMode: 1,
  accent: 0,
  activeLedger: 0,
  baseCurrency: 'AUD',
  budgetEnabled: true,
  showTagsOnCard: true,
  checklistOnHome: true,
  startDay: 1,
  weekendRule: 0,
  belonging: 0,
  carryover: true,
  showBaseSymbol: true,
  separators: 1,
  decimals: 0,
  firstDayOfWeek: 1,
  cardStyle: 1,
  noteSuggestions: false,
  showAccountOnCard: true,
  expenseColor: 0xffff3b30,
  incomeColor: 0xff00d639,
  expenseArrowColor: 0xffff3b30,
  incomeArrowColor: 0xff00d639,
  arrowsReversed: false,
  includeFuture: true,
  welcomeSeen: false,
  ratesUpdatedAt: 0,
  trendScroll: false,
  lastAccountId: null,
  homeLedger: 0,
  rolloverFrom: null,
  fyStartMonth: 7,
  ratesAuto: true,
  ratesManual: ''
}

const bySortThenId = (a, b) => (a.sort ?? 0) - (b.sort ?? 0) || a.id - b.id

/** A bill with the phone's defaults filled in; the stored row stays as it was. */
export function billOf(row) {
  return {
    id: row.id,
    ledgerId: row.ledgerId,
    type: row.type,
    categoryId: row.categoryId ?? null,
    accountId: row.accountId ?? null,
    toAccountId: row.toAccountId ?? null,
    amountCents: row.amountCents,
    currency: row.currency,
    rate: row.rate ?? 1,
    feeCents: row.feeCents ?? 0,
    toAmountCents: row.toAmountCents ?? null,
    note: row.note ?? '',
    photo: row.photo ?? null,
    atMillis: row.atMillis,
    inBudget: row.inBudget ?? true,
    recurringId: row.recurringId ?? null,
    offsetSeconds: row.offsetSeconds ?? browserOffset(row.atMillis),
    taxId: row.taxId ?? null // its tax label (docs/next.md part 4)
  }
}

/** What a bill is worth in the base currency, at the rate it was recorded at. */
export const baseCents = bill => convert(bill.amountCents, bill.rate)

/**
 * The shared allocation (lib/allocation.js, docs/cases/allocation.json) of each of a wallet's bills
 * that has parts or shares or was paid by a person, kept beside the bill rather than on it: bill
 * objects get spread into the stored copy, which must never carry a figure worked out here. A bill
 * not in it, or one made outside a wallet, is all one category and all yours.
 */
const allocated = new WeakMap()

/**
 * Your own part of [bill] in the base currency: the amount less what people owe you for it, converted
 * once (allocation.json's ownBase). The whole bill, as baseCents, for one nobody shares. Every sum of
 * expenses or income counts this, never the bill's amount.
 */
export function ownCents(bill) {
  const a = allocated.get(bill)
  return a ? a.ownBase : baseCents(bill)
}

/**
 * Your own part of [bill] by category, in the base currency: [[categoryId, cents]] in category order,
 * none of 0 (allocation.json's byCategory). Every sum by category counts these.
 */
export function byCategoryOf(bill) {
  const a = allocated.get(bill)
  if (a) return a.byCategory
  const cents = baseCents(bill)
  return cents === 0 ? [] : [[bill.categoryId ?? null, cents]]
}
export const billDay = bill => localDay(bill.atMillis, bill.offsetSeconds)
export const billMinutes = bill => localMinutes(bill.atMillis, bill.offsetSeconds)

/** The wallet in a document from the server, read as the phone reads it. */
export class Wallet {
  constructor(doc) {
    let settings = {}
    try {
      settings = typeof doc.settings === 'string' ? JSON.parse(doc.settings) : {}
    } catch {
      settings = {}
    }
    this.settings = { ...DEFAULT_SETTINGS, ...(settings && typeof settings === 'object' ? settings : {}) }
    const list = key => (Array.isArray(doc[key]) ? doc[key] : [])
    this.ledgers = [...list('ledgers')].sort(bySortThenId)
    const accounts = [...list('accounts')].map(a => ({ kind: SAVINGS, icon: '💳', color: 0xff3a3a3f, currency: 'AUD', openingCents: 0, includeInTotal: true, archived: false, sort: 0, ...a })).sort(bySortThenId)
    // As the phone's Snapshot (ownAccounts): the people are kept out of the accounts, so no list,
    // picker or figure that reads them shows or counts one, until a page does on purpose from people.
    this.accounts = accounts.filter(a => a.kind !== PERSON)
    this.people = accounts.filter(a => a.kind === PERSON)
    this.personById = new Map(this.people.map(p => [p.id, p]))
    this.categories = [...list('categories')].map(c => ({ parentId: null, active: true, sort: 0, ...c })).sort(bySortThenId)
    this.tags = [...list('tags')].map(t => ({ color: 0xffffb300, sort: 0, ...t })).sort(bySortThenId)
    // As the phone's list: newest first, then the larger id.
    this.bills = list('bills').map(billOf).sort((a, b) => b.atMillis - a.atMillis || b.id - a.id)
    this.billTags = list('billTags')
    this.budgets = list('budgets')
    this.plans = list('plans')
    this.deposits = list('deposits')
    this.rates = [...list('rates')].sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0) || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0))
    this.adjustments = list('adjustments')
    this.recurring = [...list('recurring')].sort((a, b) => a.id - b.id)
    this.checklists = [...list('checklists')].map(c => ({ sort: 0, ...c })).sort(bySortThenId)
    this.checklistItems = [...list('checklistItems')].map(i => ({ done: false, sort: 0, ...i })).sort(bySortThenId)
    this.reminders = [...list('reminders')].sort((a, b) => a.id - b.id)
    this.templates = [...list('templates')].sort(bySortThenId)
    this.shops = list('shops')
    // Holdings with their lots, values and prices (docs/next.md part 6), read by lib/holdings.js.
    this.holdings = [...list('holdings')].map(x => ({ kind: 0, symbol: '', currency: 'AUD', includeInTotal: true, archived: false, sort: 0, note: '', ...x })).sort(bySortThenId)
    this.lots = [...list('lots')]
    this.valuations = [...list('valuations')]
    this.prices = [...list('prices')]
    this.base = this.settings.baseCurrency
    this.rules = periodRules(this.settings)
    this.format = moneyFormat(this.settings.separators, this.settings.decimals)

    this.ledgerById = new Map(this.ledgers.map(l => [l.id, l]))
    // Archived ledgers (docs/archived.md): kept for the record, their bills and rules counted nowhere
    // but on their own page. Balances still count every bill ([bills]); the figures, lists and pickers
    // read the ledgers in use and their bills and rules ([billsInUse], [rulesInUse]).
    this.archivedIds = new Set(this.ledgers.filter(l => l.archived === true).map(l => l.id))
    this.ledgersInUse = this.ledgers.filter(l => !this.archivedIds.has(l.id))
    this.archivedLedgers = this.ledgers.filter(l => this.archivedIds.has(l.id))
    this.accountById = new Map(this.accounts.map(a => [a.id, a]))
    this.categoryById = new Map(this.categories.map(c => [c.id, c]))
    this.tagById = new Map(this.tags.map(t => [t.id, t]))
    this.billById = new Map(this.bills.map(b => [b.id, b]))
    this.billsInUse = this.bills.filter(b => !this.archivedIds.has(b.ledgerId))
    this.rulesInUse = this.recurring.filter(r => !this.archivedIds.has(r.ledgerId))
    this.planById = new Map(this.plans.map(p => [p.id, p]))
    this.ruleById = new Map(this.recurring.map(r => [r.id, r]))
    this.rateByCode = new Map(this.rates.map(r => [r.code, r.rate]))
    this.tagsByBill = new Map()
    for (const bt of this.billTags) {
      if (!this.tagsByBill.has(bt.billId)) this.tagsByBill.set(bt.billId, [])
      this.tagsByBill.get(bt.billId).push(bt.tagId)
    }
    // Split and shared bills (docs/next.md part 3): what each counts as, by the shared rule.
    this.alloc = allocationIndex(doc)
    for (const b of this.bills) {
      if (this.alloc.hasParts(b.id) || this.alloc.hasShares(b.id) || this.alloc.isPerson(b.accountId)) allocated.set(b, this.alloc.of(b))
    }
  }

  /**
   * This wallet with only some of its bills, corrections and deposits, everything else shared: what
   * the balances read at an earlier moment (Snapshot.copy in data/NetWorth.kt).
   */
  withOnly({ bills = this.bills, adjustments = this.adjustments, deposits = this.deposits } = {}) {
    const w = Object.create(Wallet.prototype)
    Object.assign(w, this, { bills, billsInUse: bills.filter(b => !this.archivedIds.has(b.ledgerId)), adjustments, deposits })
    return w
  }

  // ---- names and lookups ----

  /**
   * One of your accounts, else a person, by id, or null: for naming a bill's account. Pickers and
   * figures read [accountById], which has your accounts alone.
   */
  accountOrPerson(id) {
    if (id === null || id === undefined) return null
    return this.accountById.get(id) ?? this.personById.get(id) ?? null
  }

  /** The bill's parts ([[categoryId, cents]] in its currency, as stored) and shares ([[personId, cents]]). */
  partsOf(billId) {
    return this.alloc.partsOf(billId)
  }

  sharesOf(billId) {
    return this.alloc.sharesOf(billId)
  }

  rate(code) {
    return code === this.base ? 1 : this.rateByCode.get(code) ?? 1
  }

  /** The rate a currency has here, or null for one with none (knownRate). */
  knownRate(code) {
    return code === this.base ? 1 : this.rateByCode.get(code) ?? null
  }

  tagIdsOf(billId) {
    return this.tagsByBill.get(billId) ?? []
  }

  tagsOf(billId) {
    return this.tagIdsOf(billId).map(id => this.tagById.get(id)).filter(Boolean)
  }

  categoryLabel(id) {
    return this.categoryById.get(id)?.name ?? 'Uncategorised'
  }

  topCategory(id) {
    const c = this.categoryById.get(id)
    if (!c) return null
    return (c.parentId !== null && this.categoryById.get(c.parentId)) || c
  }

  /** Whether ledger [id] is here and not archived. */
  ledgerInUse(id) {
    return this.ledgerById.has(id) && !this.archivedIds.has(id)
  }

  /**
   * The default ledger (docs/default-ledger.md), which Home, Reports and the Filter open on: the first
   * ledger in use as My Ledgers lists them (by sort, then id). ALL_LEDGERS in a wallet with none in use.
   */
  get defaultLedger() {
    return this.ledgersInUse[0]?.id ?? ALL_LEDGERS
  }

  /** The bills of [ledgerId]; every ledger's in use for All ledgers. */
  inLedger(ledgerId) {
    return ledgerId === ALL_LEDGERS ? this.billsInUse : this.bills.filter(b => b.ledgerId === ledgerId)
  }

  /**
   * The ledger a new bill (or recurring rule) goes in: the one Home shows, else the default ledger,
   * as while Home shows All ledgers; never an archived one.
   */
  newBillLedger(shown) {
    if (shown !== ALL_LEDGERS && this.ledgerInUse(shown)) return shown
    return this.defaultLedger
  }

  /** The currencies a bill may be in: the base, then those with a rate. */
  currencyChoices() {
    return [this.base, ...this.rates.map(r => r.code).filter(c => c !== this.base)]
  }

  /** The account and currency a new bill starts on (billStart). */
  billStart() {
    const open = id => {
      const a = id === null || id === undefined ? null : this.accountById.get(id)
      return a && !a.archived ? a : null
    }
    let entered = null
    for (const b of this.billsInUse) {
      if (b.accountId !== null && b.type !== TRANSFER && b.recurringId === null && (!entered || b.id > entered.id)) entered = b
    }
    const account = open(this.settings.lastAccountId) ?? open(entered?.accountId) ?? this.accounts.find(a => !a.archived) ?? null
    return { accountId: account?.id ?? null, currency: account?.currency ?? this.base }
  }

  // ---- money as the owner writes it ----

  symbol(code = this.base) {
    return code === this.base && !this.settings.showBaseSymbol ? '' : currencySymbol(code)
  }

  money(cents, code = this.base) {
    return moneyText(cents, this.symbol(code), this.format)
  }

  signed(cents, code = this.base) {
    return signedText(cents, this.symbol(code), this.format)
  }

  plain(cents) {
    return plainText(cents, this.format)
  }

  /** A signed figure with no symbol, as the budget's Carried line shows it. */
  signedPlain(cents) {
    return signedText(cents, '', this.format)
  }

  // ---- balances ----

  inAccountCurrency(bill, account, cents) {
    return bill.currency === account.currency ? cents : convert(convert(cents, bill.rate), 1.0 / this.rate(account.currency))
  }

  fixedAccountId(bill) {
    return bill.type === TRANSFER ? bill.toAccountId : bill.accountId
  }

  landed(bill, account) {
    return bill.currency === account.currency ? bill.amountCents : bill.toAmountCents ?? this.inAccountCurrency(bill, account, bill.amountCents)
  }

  /**
   * What [bill] puts into an account in another currency, fixed as it is saved; null within one
   * currency. [before] is the bill as stored: unchanged in kind, currency and account, it keeps the
   * rate it was recorded at, its amount scaled.
   */
  fixedAmount(bill, before = null) {
    const account = this.accountOrPerson(this.fixedAccountId(bill))
    if (!account || account.currency === bill.currency) return null
    const kept = before?.toAmountCents ?? null
    if (kept !== null && before.type === bill.type && before.currency === bill.currency && this.fixedAccountId(before) === account.id && before.amountCents > 0) {
      return scaled(kept, bill.amountCents, before.amountCents)
    }
    return this.inAccountCurrency(bill, account, bill.amountCents)
  }

  effectOn(bill, account) {
    let total = 0
    if (bill.type === EXPENSE) {
      if (bill.accountId === account.id) total -= this.landed(bill, account)
    } else if (bill.type === INCOME) {
      if (bill.accountId === account.id) total += this.landed(bill, account)
    } else if (bill.type === TRANSFER) {
      if (bill.accountId === account.id) total -= this.inAccountCurrency(bill, account, bill.amountCents + bill.feeCents)
      if (bill.toAccountId === account.id) total += this.landed(bill, account)
    }
    return total
  }

  inAccount(cents, plan, account) {
    return cents === 0 || plan.currency === account.currency ? cents : convert(convert(cents, this.rate(plan.currency)), 1.0 / this.rate(account.currency))
  }

  depositsInto(account, afterMillis = null) {
    let total = 0
    for (const plan of this.plans) {
      if (plan.accountId !== account.id) continue
      const cents = this.deposits.filter(d => d.planId === plan.id && (afterMillis === null || d.atMillis > afterMillis)).reduce((s, d) => s + d.amountCents, 0)
      total += this.inAccount(cents, plan, account)
    }
    return total
  }

  depositsOutOf(account, afterMillis = null) {
    let total = 0
    for (const plan of this.plans) {
      const cents = this.deposits.filter(d => d.planId === plan.id && (d.fromAccountId ?? null) === account.id && (afterMillis === null || d.atMillis > afterMillis)).reduce((s, d) => s + d.amountCents, 0)
      total += this.inAccount(cents, plan, account)
    }
    return total
  }

  adjustmentsOf(accountId) {
    return this.adjustments.filter(a => a.accountId === accountId).sort((a, b) => b.atMillis - a.atMillis || b.id - a.id)
  }

  /**
   * The opening balance and everything since, or the latest correction and what came after it. A
   * person's has their shares of the bills you paid in it too ([sharedTo]).
   */
  balance(account) {
    const latest = this.adjustmentsOf(account.id)[0]
    const owed = account.kind === PERSON ? this.sharedTo(account, latest?.atMillis ?? null) : 0
    if (!latest) {
      return (account.openingCents ?? 0) + this.bills.reduce((s, b) => s + this.effectOn(b, account), 0) + this.depositsInto(account) - this.depositsOutOf(account) + owed
    }
    return latest.afterCents + this.bills.filter(b => b.atMillis > latest.atMillis).reduce((s, b) => s + this.effectOn(b, account), 0) +
      this.depositsInto(account, latest.atMillis) - this.depositsOutOf(account, latest.atMillis) + owed
  }

  /**
   * What [person] owes you for bills you paid, their shares, in their own currency; with [afterMillis],
   * only of bills dated after then. A share counts only on an expense paid from one of your own
   * accounts (allocation.json), as xrnhub's wallet.py shared_to counts it.
   */
  sharedTo(person, afterMillis = null) {
    let total = 0
    for (const b of this.bills) {
      if (b.type !== EXPENSE || this.alloc.isPerson(b.accountId) || (afterMillis !== null && b.atMillis <= afterMillis)) continue
      for (const [id, cents] of this.alloc.sharesOf(b.id)) {
        if (id === person.id && Number.isSafeInteger(cents)) total += this.inAccountCurrency(b, person, cents)
      }
    }
    return total
  }

  /** What [person]'s share of [bill] is in their own currency, or 0 when they have none. */
  shareOf(bill, person) {
    if (bill.type !== EXPENSE || this.alloc.isPerson(bill.accountId)) return 0
    const found = this.alloc.sharesOf(bill.id).find(([id]) => id === person.id)
    return found && Number.isSafeInteger(found[1]) ? this.inAccountCurrency(bill, person, found[1]) : 0
  }

  /**
   * What [bill] did to [person]'s balance, in their currency: their share of a bill you paid, a bill
   * they paid (taken off), or a transfer with them.
   */
  personEffect(bill, person) {
    return this.effectOn(bill, person) + this.shareOf(bill, person)
  }

  /** The bills between you and [person], newest first: those they paid, transfers with them, and bills you paid that they share. */
  billsWith(person) {
    return this.bills.filter(b => b.accountId === person.id || b.toAccountId === person.id || this.shareOf(b, person) !== 0)
  }

  balanceInBase(account) {
    return convert(this.balance(account), this.rate(account.currency))
  }

  /**
   * Net assets: your accounts and the people, those in the total and not archived. A credit account,
   * or anything below 0, is a debt: a person owes you above 0, you owe them below.
   */
  netAssets() {
    let assets = 0
    let debts = 0
    for (const a of [...this.accounts, ...this.people]) {
      if (!a.includeInTotal || a.archived) continue
      const value = this.balanceInBase(a)
      if (a.kind === CREDIT || value < 0) debts += value
      else assets += value
    }
    return { assets, debts, net: assets + debts }
  }

  /** Accounts as the Accounts page groups them, the people after yours, and the archived of both last. */
  accountGroups() {
    return [
      ['Savings Account', this.accounts.filter(a => !a.archived && a.kind === SAVINGS)],
      ['Credit Account', this.accounts.filter(a => !a.archived && a.kind === CREDIT)],
      ['People', this.people.filter(p => !p.archived)],
      ['Archived', [...this.accounts.filter(a => a.archived), ...this.people.filter(p => p.archived)]]
    ].filter(([, list]) => list.length)
  }

  // ---- months ----

  /** The bills Home, Reports and the budget count: future ones only with Include future bills on. */
  counted(bills, today) {
    return this.settings.includeFuture ? bills : bills.filter(b => billDay(b) <= today)
  }

  /** Home's page for one accounting month of [ledgerId]: its totals, balance and days. */
  home(ym, ledgerId, today) {
    const counted = this.counted(this.inLedger(ledgerId), today)
    const range = monthRange(ym, this.rules)
    const visible = counted.filter(b => inRange(billDay(b), range))
    const t = totals(visible)
    const balance = this.settings.carryover ? carriedBalance(counted, range.end) : t.income - t.expense
    const byDay = new Map()
    for (const b of visible) {
      const d = billDay(b)
      if (!byDay.has(d)) byDay.set(d, [])
      byDay.get(d).push(b)
    }
    const days = [...byDay.keys()]
    if (inRange(today, range) && !byDay.has(today)) days.push(today)
    days.sort((a, b) => b - a)
    return { range, ...t, balance, days: days.map(day => ({ day, bills: byDay.get(day) ?? [], ...totals(byDay.get(day) ?? []) })) }
  }

  /**
   * Spending against [budgetCents] in month [ym] (Stats.budget), for one category or all: the
   * ledgers in use, an archived ledger's bills never, counted in the budget or not.
   */
  budget(ym, today, budgetCents, categoryId = null) {
    const range = monthRange(ym, this.rules)
    let spent = 0
    for (const b of this.billsInUse) {
      if (b.type !== EXPENSE || !b.inBudget) continue
      const day = billDay(b)
      if (!inRange(day, range) || (!this.settings.includeFuture && day > today)) continue
      if (categoryId === null) {
        spent += ownCents(b)
        continue
      }
      for (const [id, cents] of byCategoryOf(b)) {
        if (id === categoryId || this.categoryById.get(id)?.parentId === categoryId) spent += cents
      }
    }
    const daysLeft = inRange(today, range) ? range.end - today + 1 : 0
    const remaining = Math.max(budgetCents - spent, 0)
    return status(budgetCents, spent, daysLeft > 0 ? Math.trunc(remaining / daysLeft) : 0)
  }

  /** What months from rolloverFrom up to [ym] left of their budget, less what they overspent. */
  carried(ym, today, budgetCents) {
    const from = parseMonth(this.settings.rolloverFrom)
    if (from === null || ym <= from) return 0
    const range = { start: monthRange(from, this.rules).start, end: monthRange(ym - 1, this.rules).end }
    let spent = 0
    for (const b of this.billsInUse) {
      if (b.type !== EXPENSE || !b.inBudget) continue
      const day = billDay(b)
      if (!inRange(day, range) || (!this.settings.includeFuture && day > today)) continue
      spent += ownCents(b)
    }
    return budgetCents * (ym - from) - spent
  }

  /** The month's budget as Home and the Budget page show it, or null with Budget off or none set. */
  overall(ym, today) {
    const set = this.budgets.find(b => (b.categoryId ?? null) === null)?.amountCents ?? 0
    if (!this.settings.budgetEnabled || set <= 0) return null
    const carry = this.carried(ym, today, set)
    const s = this.budget(ym, today, set + carry)
    return status(s.budgetCents, s.spentCents, s.dailyAverageCents, carry)
  }

  /** The category budgets, each against its month. */
  categoryBudgets(ym, today) {
    return this.budgets.filter(b => (b.categoryId ?? null) !== null).map(b => ({
      budget: b,
      category: this.categoryById.get(b.categoryId) ?? null,
      status: this.budget(ym, today, b.amountCents, b.categoryId)
    }))
  }

  /**
   * Reports' bills for month [ym]: every ledger in use, or those of [ledgers], archived or not,
   * counted as Home counts.
   */
  reportBills(ym, today, ledgers = []) {
    const range = monthRange(ym, this.rules)
    const picked = ledgers.length ? this.bills.filter(b => ledgers.includes(b.ledgerId)) : this.billsInUse
    return this.counted(picked, today).filter(b => inRange(billDay(b), range))
  }

  /**
   * Spending or income by category, largest first; [topLevel] folds subcategories into their parent.
   * A split bill counts each part under its own category, and only your own part of a shared one; a
   * row's count is the bills with something under it.
   */
  ranking(bills, type, topLevel = true) {
    const matching = bills.filter(b => b.type === type)
    const total = matching.reduce((s, b) => s + ownCents(b), 0)
    const groups = new Map()
    for (const b of matching) {
      const seen = new Set()
      for (const [id, cents] of byCategoryOf(b)) {
        const key = this.rankKey(id, topLevel)
        if (!groups.has(key)) groups.set(key, { cents: 0, count: 0 })
        const g = groups.get(key)
        g.cents += cents
        if (!seen.has(key)) {
          seen.add(key)
          g.count++
        }
      }
    }
    const ranks = [...groups].map(([id, g]) => {
      const cents = g.cents
      return { category: this.categoryById.get(id) ?? null, cents, share: total === 0 ? 0 : (cents * 100.0) / total, count: g.count }
    })
    // sortedByDescending is stable: equal sums keep the order their first bills came in.
    return ranks.map((r, i) => [r, i]).sort((a, b) => b[0].cents - a[0].cents || a[1] - b[1]).map(([r]) => r)
  }

  /** The category a part ranks under: its top-level one, or its own; null for none (or one deleted). */
  rankKey(categoryId, topLevel) {
    const c = topLevel ? this.topCategory(categoryId) : this.categoryById.get(categoryId)
    return c?.id ?? null
  }

  // ---- search ----

  /**
   * The bills of [ledgerId] (every ledger's in use for All ledgers) any of the words in [text] hits:
   * category, its parent, note, tags or amount.
   */
  search(text, ledgerId = ALL_LEDGERS) {
    const terms = searchTerms(text)
    if (!terms.length) return []
    return this.inLedger(ledgerId).filter(b => {
      const amount = fromCents(b.amountCents).stripped().plain()
      const hay = [this.categoryLabel(b.categoryId), this.topCategory(b.categoryId)?.name ?? '', b.note, ...this.tagsOf(b.id).map(t => t.name), amount, amount.replace('.', ',')]
        .map(s => s.toLowerCase())
      return terms.some(t => hay.some(h => h.includes(t)))
    })
  }
}

/** Expenses and income in the base currency: your own part of each ([ownCents]). */
export function totals(bills) {
  let expense = 0
  let income = 0
  for (const b of bills) {
    if (b.type === EXPENSE) expense += ownCents(b)
    else if (b.type === INCOME) income += ownCents(b)
  }
  return { expense, income }
}

/** Income less expenses for everything up to [end]. */
export function carriedBalance(bills, end) {
  const t = totals(bills.filter(b => billDay(b) <= end))
  return t.income - t.expense
}

function status(budgetCents, spentCents, dailyAverageCents, carriedCents = 0) {
  const remainingCents = budgetCents - spentCents
  return {
    budgetCents,
    spentCents,
    dailyAverageCents,
    carriedCents,
    setCents: budgetCents - carriedCents,
    remainingCents,
    remainingPercent: budgetCents <= 0 ? 0 : Math.trunc((Math.max(remainingCents, 0) * 100) / budgetCents)
  }
}

/** The face over a budget's ring: plenty left, some, little, none, over. */
export function budgetFace(remainingCents, remainingPercent) {
  if (remainingCents < 0) return '😱'
  if (remainingPercent >= 60) return '😄'
  if (remainingPercent >= 30) return '🙂'
  if (remainingPercent > 0) return '😐'
  return '😟'
}

/** Search's words: split at commas not between digits, lower case, "12.50" read as "12.5". */
export function searchTerms(text) {
  return String(text)
    .split(/，|(?<!\d),|,(?!\d)/)
    .map(t => t.trim().toLowerCase())
    .filter(Boolean)
    .map(t => (/^\d+[.,]\d0$/.test(t) ? t.replace(/0+$/, '').replace(/[.,]+$/, '') : t))
}

export const billCount = n => (n === 1 ? '1 bill' : `${n} bills`)

/** An ARGB colour as the phone stores it, as CSS. */
export function argb(value, alpha = null) {
  const v = Number(value) >>> 0
  const a = alpha ?? ((v >>> 24) & 0xff) / 255
  return `rgba(${(v >>> 16) & 0xff}, ${(v >>> 8) & 0xff}, ${v & 0xff}, ${Math.round(a * 1000) / 1000})`
}

export { billMinutes as minutesOf }
