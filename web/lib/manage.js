// The rules behind Accounts, My Ledgers, Category, Tags and Checklist, worked out as the phone works
// them (app/.../data/Snapshot.kt, data/Repository.kt, ui/Accounts.kt, ui/Manage.kt, ui/Charts.kt):
// balance corrections, an account moved to another currency, which ledger and category may go, a
// ledger's figures, and the scale of the Net Assets line. Pure: no page, no document.

import { convert, moneyFormat, parseMoney, wholeUnits } from './money.js'
import { ACCOUNT_PRESETS } from './seed.js'
import { CREDIT, SAVINGS, totals, TRANSFER } from './wallet.js'

// ---- accounts ---------------------------------------------------------------------------------

/**
 * The correction that makes [account]'s balance read [wanted] from [atMillis] on (Snapshot.correction).
 * The balance counts bills dated after then too, such as next week's rent, so the correction records
 * the balance at its own moment: [wanted] less what those later bills and deposits do. Before is
 * measured the same way, so the difference is the change typed, and the balance shown right after
 * is [wanted]. {beforeCents, afterCents}
 */
export function correction(wallet, account, wanted, atMillis) {
  const later = wallet.bills.filter(b => b.atMillis > atMillis).reduce((s, b) => s + wallet.effectOn(b, account), 0) +
    wallet.depositsInto(account, atMillis) - wallet.depositsOutOf(account, atMillis)
  return { beforeCents: wallet.balance(account) - later, afterCents: wanted - later }
}

const fixedAccountId = bill => (bill.type === TRANSFER ? bill.toAccountId : bill.accountId)

/**
 * The bills whose fixed amount is in [account]'s currency, re-expressed for its change to [currency]
 * at today's rates, as the rest of its balance is (Snapshot.fixedAmountsIn). A bill in [currency]
 * itself needs none. [{id, toAmountCents}] and the bills as they read after.
 */
export function fixedAmountsIn(wallet, account, currency) {
  if (currency === account.currency) return []
  return wallet.bills.filter(b => b.toAmountCents !== null && fixedAccountId(b) === account.id).map(b => ({
    ...b,
    toAmountCents: b.currency === currency ? null : convert(b.toAmountCents ?? 0, wallet.rate(account.currency) / wallet.rate(currency))
  }))
}

/**
 * [account] moved to [currency] with a balance there of [wanted] (Snapshot.changeCurrency), and the
 * rows that change with it: the bills of fixedAmountsIn, and every correction of the account,
 * converted at today's rates as those are. Without a correction, the opening balance is set so the
 * balance reads [wanted]. With one, the latest correction holds the balance and the opening one
 * counts for nothing, so a new correction at [atMillis] makes it read [wanted] where the converted
 * figure doesn't. {account, bills, adjustments, added: {beforeCents, afterCents} | null}
 */
export function changeCurrency(wallet, account, currency, wanted, atMillis) {
  const refixed = new Map(fixedAmountsIn(wallet, account, currency).map(b => [b.id, b]))
  const moved = wallet.withOnly({ bills: wallet.bills.map(b => refixed.get(b.id) ?? b) })
  const corrections = wallet.adjustmentsOf(account.id)
  if (!corrections.length) {
    const movement = moved.balance({ ...account, currency }) - (account.openingCents ?? 0)
    return { account: { ...account, currency, openingCents: wanted - movement }, bills: [...refixed.values()], adjustments: [], added: null }
  }
  const factor = wallet.rate(account.currency) / wallet.rate(currency)
  const converted = corrections.map(a => ({ ...a, beforeCents: convert(a.beforeCents, factor), afterCents: convert(a.afterCents, factor) })).reverse()
  const changed = { ...account, currency, openingCents: convert(account.openingCents ?? 0, factor) }
  const after = moved.withOnly({ adjustments: [...wallet.adjustments.filter(a => a.accountId !== account.id), ...converted] })
  const added = after.balance(changed) === wanted ? null : correction(after, changed, wanted, atMillis)
  return { account: changed, bills: [...refixed.values()], adjustments: converted, added }
}

/** The account types Create account offers, as the phone groups them. */
export const presetGroups = () => [
  ['Savings Account', ACCOUNT_PRESETS.filter(p => p.kind === SAVINGS)],
  ['Credit Account', ACCOUNT_PRESETS.filter(p => p.kind === CREDIT)]
]

/** Whether a preset is one whose icon and colour are the owner's to pick: Bank Card and Credit Card. */
export const picksLook = preset => !!preset?.custom && (preset.name === 'Bank Card' || preset.name === 'Credit Card')

/** The colours an account's circle may take: the preset's own first, then the tag colours. */
export function accountColours(own, tagColours) {
  const list = [own >>> 0, ...tagColours.map(c => c >>> 0)]
  return [...new Set(list)]
}

/**
 * A typed amount as the phone's f.parse reads it in [currency] ([format] the owner's), or null. A
 * blank one is 0, as the phone's Current balance (balance.ifBlank { "0" }).
 */
export function amountIn(text, currency, format = moneyFormat()) {
  const t = String(text ?? '').trim()
  if (!t) return 0
  return parseMoney(t, format.decimal, wholeUnits(currency))
}

// ---- ledgers ----------------------------------------------------------------------------------

/**
 * Whether ledger [id] may be deleted: any but the last (Snapshot.canDeleteLedger), nor the last in use
 * while archived ones stay (docs/archived.md). With none left, a bill saved went into ledger 0, counted
 * under All ledgers but shown in none; with only archived ones, a new bill would have none to start in.
 */
export const canDeleteLedger = (wallet, id) =>
  wallet.ledgerById.has(id) && wallet.ledgers.length > 1 && (wallet.archivedIds.has(id) || wallet.ledgersInUse.length > 1)

/**
 * Whether ledger [id] may be archived (docs/archived.md): one in use, while another is in use too, so a
 * new bill always has a ledger in use to start in.
 */
export const canArchiveLedger = (wallet, id) => wallet.ledgerInUse(id) && wallet.ledgersInUse.length > 1

/** A ledger's page's figures (LedgerDetailScreen): Expenses, Income, Balance and its bills. */
export function ledgerFigures(wallet, id) {
  const bills = wallet.bills.filter(b => b.ledgerId === id)
  const t = totals(bills)
  return { bills, expense: t.expense, income: t.income, balance: t.income - t.expense, count: bills.length }
}

/** What deleting a ledger takes with it, as the phone's question words it. */
export function ledgerDeleteText(wallet, id) {
  const bills = wallet.bills.filter(b => b.ledgerId === id).length
  const rules = wallet.recurring.filter(r => r.ledgerId === id).length
  const also = rules === 0 ? '' : rules === 1 ? ', and the recurring item that records into it,' : `, and the ${rules} recurring items that record into it,`
  return `All ${bills} bills in this ledger${also} will be deleted too. This cannot be undone.`
}

// ---- categories -------------------------------------------------------------------------------

/**
 * Whether bills, a part of a split bill, or recurring items use [category] or one of its
 * subcategories, so it can't be deleted (Snapshot.categoryInUse).
 */
export function categoryInUse(wallet, category) {
  const ids = new Set([category.id, ...wallet.categories.filter(c => c.parentId === category.id).map(c => c.id)])
  return wallet.bills.some(b => ids.has(b.categoryId) || wallet.partsOf(b.id).some(([id]) => ids.has(id))) || wallet.recurring.some(r => ids.has(r.categoryId ?? null))
}

/** CategoriesScreen's lists for [type]: the top-level ones in use and not used, in sort order. */
export function categoryLists(wallet, type) {
  const top = wallet.categories.filter(c => c.type === type && (c.parentId ?? null) === null)
  return { inUse: top.filter(c => c.active), notUsed: top.filter(c => !c.active) }
}

export const subcategoriesOf = (wallet, id) => wallet.categories.filter(c => c.parentId === id)

// ---- tags and checklists ----------------------------------------------------------------------

/** How many bills carry tag [id]. */
export const tagBills = (wallet, id) => wallet.billTags.filter(t => t.tagId === id).length

export const billCount = n => (n === 1 ? '1 bill' : `${n} bills`)

/** A list's items in their order, and how many are done. */
export function checklistOf(wallet, id) {
  const items = wallet.checklistItems.filter(i => i.checklistId === id)
  return { items, done: items.filter(i => i.done).length, total: items.length }
}

// ---- reordering -------------------------------------------------------------------------------

/** [ids] with the one at [from] moved to [to]. */
export function moved(ids, from, to) {
  const out = [...ids]
  const [id] = out.splice(from, 1)
  out.splice(Math.max(0, Math.min(to, out.length)), 0, id)
  return out
}

// ---- the Net Assets line (ui/Charts.kt) -------------------------------------------------------

/** A figure as the chart's scale writes it: 950, 1.2k, 35k, 1.5m (Charts.compact). */
export function compact(cents) {
  const units = cents / 100
  const size = Math.abs(units)
  const sign = units < 0 ? '-' : ''
  // BigDecimal(value).setScale(1, HALF_UP): toFixed rounds the double's exact value the same way.
  const trim = v => (v >= 100 ? String(Math.round(v)) : String(Number(v.toFixed(1))))
  if (size >= 1_000_000) return sign + trim(size / 1_000_000) + 'm'
  if (size >= 1_000) return sign + trim(size / 1_000) + 'k'
  return sign + String(Math.round(size))
}

/** The top of a scale from 0 just past [maximum], whose half is a round figure too (Charts.scaleTop). */
export function scaleTop(maximum) {
  if (maximum <= 0) return 100_00
  const rough = maximum / 2
  const magnitude = Math.pow(10, Math.floor(Math.log10(rough)))
  const half = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find(s => s * magnitude >= rough) * magnitude
  return Math.trunc(Math.ceil(maximum / half) * half)
}

/**
 * [bottom, top, step] of the Net Assets line's scale (Charts.scaleSpan). A flat line, as for a
 * wallet with one quiet month, still gets a scale a tenth of its size (at least $100).
 */
export function scaleSpan(low, high) {
  const step = Math.max(Math.trunc(scaleTop(Math.max(high - low, Math.trunc(Math.abs(high) / 10), 100_00)) / 2), 1)
  const bottom = Math.floor(low / step) * step
  let top = -Math.floor(-high / step) * step
  if (top === bottom) top += step
  return [bottom, top, step]
}

/** Which of the month names along the foot are written: every [every]th from the last. */
export function labelEvery(count, width, room = 30) {
  const fits = Math.max(Math.floor(width / room), 2)
  return Math.max(Math.ceil(count / fits), 1)
}
