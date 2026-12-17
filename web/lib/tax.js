// Tax labels and the tax pack (docs/next.md part 4), by the rule of docs/cases/taxpack.json, which
// the phone (data/TaxPack.kt) runs against the same cases: for a financial year, each label's bills
// with their total and whether each has a receipt photo, income by category, and how many labelled
// bills have no receipt. Then the pack saved: a CSV and the receipts' names in a zip. Pure.

import { toBase } from './allocation.js'
import { writeCsv } from './csv.js'
import { Dec } from './money.js'
import { fyLabel, fyRange, isoDay } from './periods.js'
import { billDay, EXPENSE, INCOME } from './wallet.js'

/** The copy's tax labels, in their order (sort, then id). */
export function taxKindsOf(doc) {
  const list = Array.isArray(doc?.taxKinds) ? doc.taxKinds : []
  return [...list].sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0) || a.id - b.id)
}

/** The label named [id] in [doc], or null. */
export const taxKindOf = (doc, id) => (id === null || id === undefined ? null : taxKindsOf(doc).find(t => t.id === id) ?? null)

/**
 * What a labelled bill counts for: an expense your own part, what it cost less what people owe for
 * it (docs/cases/allocation.json's ownBase: shares count only on one paid from your own account),
 * an income its whole amount, taken off. In the base currency.
 */
export function counted(bill, sharesOf, isPerson) {
  if (bill.type === INCOME) return -toBase(bill.amountCents, bill.rate ?? 1)
  const paidByPerson = bill.accountId !== null && bill.accountId !== undefined && isPerson(bill.accountId)
  const shared = paidByPerson ? 0 : sharesOf(bill.id)
  return toBase(bill.amountCents - shared, bill.rate ?? 1)
}

/**
 * The tax pack of financial year [year] (the year it starts in): {year, range, name, labels: [{kind,
 * bills: [{bill, counted}], total}], missing, income: [{categoryId, name, cents}], count}. Bills of
 * every ledger, expenses and incomes, on their own day.
 */
export function taxPack(w, doc, year) {
  const range = fyRange(year, w.rules)
  const kinds = taxKindsOf(doc)
  const known = new Set(kinds.map(k => k.id))
  const persons = new Set((Array.isArray(doc?.accounts) ? doc.accounts : []).filter(a => a.kind === 2).map(a => a.id))
  const shares = new Map()
  for (const s of Array.isArray(doc?.billShares) ? doc.billShares : []) shares.set(s.billId, (shares.get(s.billId) ?? 0) + s.amountCents)
  const inYear = w.bills.filter(b => (b.type === EXPENSE || b.type === INCOME) && billDay(b) >= range.start && billDay(b) <= range.end)
    .sort((a, b) => billDay(a) - billDay(b) || a.id - b.id)
  const labelled = inYear.filter(b => b.taxId !== null && known.has(b.taxId))
  const count = b => counted(b, id => shares.get(id) ?? 0, id => persons.has(id))
  const labels = kinds.map(kind => {
    const bills = labelled.filter(b => b.taxId === kind.id).map(bill => ({ bill, counted: count(bill) }))
    return { kind, bills, total: bills.reduce((s, x) => s + x.counted, 0) }
  }).filter(l => l.bills.length)
  const byCategory = new Map()
  for (const b of inYear) {
    if (b.type !== INCOME) continue
    const top = w.topCategory(b.categoryId)
    const key = top?.id ?? null
    if (!byCategory.has(key)) byCategory.set(key, { categoryId: key, name: top?.name ?? 'Uncategorised', cents: 0 })
    byCategory.get(key).cents += toBase(b.amountCents, b.rate ?? 1)
  }
  const income = [...byCategory.values()].sort((a, b) => b.cents - a.cents || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  return { year, range, name: fyLabel(year, w.rules), labels, missing: labelled.filter(b => !b.photo).length, income, count: labelled.length }
}

/** "xrnwal-tax-2026-27", or "xrnwal-tax-2026" for a calendar year: the pack's files' name. */
export const packName = (year, rules) => `xrnwal-tax-${fyLabel(year, rules).replace(/^FY /, '').replace('–', '-')}`

const cents2 = cents => new Dec(BigInt(cents), 2).plain()

/** A photo's extension, lower case, when it is one to five letters or digits; else jpg. */
export function extensionOf(photo) {
  const at = String(photo ?? '').lastIndexOf('.')
  const ext = at < 0 ? '' : String(photo).slice(at + 1).toLowerCase()
  return /^[a-z0-9]{1,5}$/.test(ext) ? ext : 'jpg'
}

/** [text] fit for a file name: no \ / : * ? " < > | or control characters, one space between words, 60 at most. */
export function fileWords(text) {
  // eslint-disable-next-line no-control-regex
  const plain = String(text ?? '').replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim()
  return plain.slice(0, 60).trim()
}

/**
 * The receipts' names in the zip, by bill id: "2026-07-03 189.00 Train to conference.jpg", the date,
 * the amount in the bill's currency and its note (or its category, or "Bill"), in the pack's order;
 * a name taken already gets " (2)", " (3)"... Only bills whose photo [readable] says can be had.
 */
export function receiptNames(pack, w, readable = () => true) {
  const names = new Map()
  const taken = new Set()
  for (const label of pack.labels) {
    for (const { bill } of label.bills) {
      if (!bill.photo || !readable(bill.photo)) continue
      const words = fileWords(bill.note) || fileWords(w.categoryById.get(bill.categoryId)?.name) || 'Bill'
      const stem = `${isoDay(billDay(bill))} ${cents2(bill.amountCents)} ${words}`
      const ext = extensionOf(bill.photo)
      let name = `${stem}.${ext}`
      for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${stem} (${n}).${ext}`
      taken.add(name.toLowerCase())
      names.set(bill.id, name)
    }
  }
  return names
}

export const PACK_HEADER = ['Kind', 'Label', 'Date', 'Category', 'Note', 'Amount', 'Currency', 'Counted', 'Receipt']

/**
 * The pack as a CSV (Csv.write's): each label's bills, then its total; then income by category.
 * Counted is in the base currency, an income taken off; Receipt names the photo in the zip.
 */
export function packCsv(pack, w, names = new Map()) {
  const rows = [PACK_HEADER]
  for (const label of pack.labels) {
    for (const { bill, counted: c } of label.bills) {
      rows.push(['Bill', label.kind.name, isoDay(billDay(bill)), w.categoryById.get(bill.categoryId)?.name ?? '', bill.note, cents2(bill.amountCents), bill.currency, cents2(c), names.get(bill.id) ?? ''])
    }
    rows.push(['Total', label.kind.name, '', '', '', '', '', cents2(label.total), ''])
  }
  for (const i of pack.income) rows.push(['Income', '', '', i.name, '', '', '', cents2(i.cents), ''])
  return writeCsv(rows)
}

/** The financial years a pack can be for: next year's, this one's and those back to the oldest bill's. */
export function packYears(w, today, fyOfDay) {
  const now = fyOfDay(today)
  const oldest = w.bills.length ? fyOfDay(Math.min(...w.bills.map(billDay))) : now
  const years = []
  for (let y = now + 1; y >= Math.min(oldest, now - 1); y--) years.push(y)
  return years
}
