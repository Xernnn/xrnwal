// The laptop's Analysis grid (docs/next.md, part 7): the bills the Filter keeps, counted as Reports
// counts them, in rows by one thing (category, top category, account, ledger, tag, person, tax
// label, shop or weekday) and columns by a run of periods (weeks, accounting months, quarters of
// them, financial years or years), each cell one measure (spending, income, net, count or average)
// with totals for every row and column. Money is your own part of each bill in the base currency,
// shared over categories and people by lib/allocation.js, so a split bill's parts land in their own
// rows and a shared bill counts only what is yours. Pure: views/analysis.js draws it.

import { allocationIndex } from './allocation.js'
import { applyQuery, emptyQuery } from './filter.js'
import { average } from './insights.js'
import { Dec } from './money.js'
import { dateText, fyHolding, fyLabel, isoDay, monthLabel, monthNumber, monthOf, monthRange, parseIsoDay, partLabel, periodOf, periodRange, samePart, shiftPeriod, weekday, WEEKDAY_NAMES, yearOf, ymd } from './periods.js'

/** An account by id, or a person by id: the wallet keeps people out of its accounts (copy version 4). */
export function accountOrPerson(w, id) {
  return w.accountOrPerson(id)
}
import { billDay, EXPENSE, INCOME } from './wallet.js'

/** What rows can be, with their names. Person and tax label only when the wallet has any (rowKinds). */
export const ROW_KINDS = [
  ['category', 'Category'], ['top', 'Top category'], ['account', 'Account'], ['ledger', 'Ledger'], ['tag', 'Tag'],
  ['person', 'Person'], ['tax', 'Tax label'], ['shop', 'Shop'], ['weekday', 'Weekday']
]
export const COLUMN_KINDS = [['week', 'Week'], ['month', 'Month'], ['quarter', 'Quarter'], ['fy', 'Financial year'], ['year', 'Year']]
export const MEASURES = [['spending', 'Spending'], ['income', 'Income'], ['net', 'Net'], ['count', 'Count'], ['average', 'Average']]

/** How many columns a grid shows of each kind when the Filter sets no span. */
export const COLUMN_COUNTS = { week: 12, month: 12, quarter: 8, fy: 4, year: 4 }
/** The most columns a span set in the Filter makes: the latest are kept. */
export const MAX_COLUMNS = 60

const names = list => Object.fromEntries(list)
export const ROW_NAMES = names(ROW_KINDS)
export const COLUMN_NAMES = names(COLUMN_KINDS)
export const MEASURE_NAMES = names(MEASURES)
export const isMoney = measure => measure !== 'count'

/** A grid as it opens: categories by month, spending, every bill. */
export const defaultSpec = () => ({ rows: 'category', cols: 'month', measure: 'spending', query: emptyQuery(), end: null })

// ---- what the copy holds beyond the Wallet ----------------------------------------------------------

/**
 * What the grid reads from [doc] that lib/wallet.js doesn't: parts and shares (lib/allocation.js),
 * the tax labels (copy version 4's taxKinds) and each bill's (bills.taxId), and the shops.
 */
export function extrasOf(doc) {
  const list = key => (Array.isArray(doc?.[key]) ? doc[key] : [])
  const taxKinds = [...list('taxKinds')].sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0) || a.id - b.id)
  const taxOf = new Map(list('bills').filter(b => b.taxId !== null && b.taxId !== undefined).map(b => [b.id, b.taxId]))
  return { alloc: allocationIndex(doc), taxKinds, taxById: new Map(taxKinds.map(t => [t.id, t])), taxOf, shops: list('shops') }
}

/** The row kinds this wallet offers: Person with any people, Tax label with any labels. */
export function rowKinds(w, extras) {
  return ROW_KINDS.filter(([kind]) => (kind === 'person' ? w.people.length > 0 : kind === 'tax' ? extras.taxKinds.length > 0 : true))
}

// ---- shops ------------------------------------------------------------------------------------------

/** [text] in plain lower-case letters, accents and đ folded away: "Số dư" as "so du" (domain/Notices.kt's NoticeReader.fold). */
export const foldText = text => [...String(text ?? '').normalize('NFC')].map(c => {
  if (c === 'đ' || c === 'Đ') return 'd'
  if (c.codePointAt(0) < 0x80) return c.toLowerCase()
  if (/\p{L}/u.test(c)) return c.normalize('NFD')[0].toLowerCase()
  return c
}).join('')

/**
 * The same shop however it is written: lower case, letters and digits only, accents and đ folded
 * away (domain/Notices.kt's Shops.key and NoticeReader.fold; the bank notices' tidying is not needed
 * for a note, which the phone writes as the shop's own name).
 */
export const shopKey = text => [...foldText(text)].filter(c => /[\p{L}\p{N}]/u.test(c)).join('')

/** A bill's shop row: the shop its note names, else the note itself, else none. */
function shopRow(note, shopsByKey) {
  const key = shopKey(note)
  if (!key) return { key: 'none', label: 'No note' }
  const shop = shopsByKey.get(key)
  if (shop) return { key: `shop:${shop.id}`, label: shop.name }
  return { key: `note:${key}`, label: String(note).trim() }
}

// ---- columns ----------------------------------------------------------------------------------------

/** The quarter (three accounting months from Jan, Apr, Jul or Oct) holding accounting month [ym], by its first month. */
const quarterStart = ym => ym - ((ym % 12) % 3)

/** The period of a column [kind] holding [day]. */
export function columnHolding(kind, day, rules) {
  if (kind === 'quarter') return { kind: 'quarter', ym: quarterStart(monthOf(day, rules)) }
  if (kind === 'fy') return fyHolding(day, rules)
  return periodOf(kind, day, rules)
}

/** The column [steps] after [p]. */
export const stepColumn = (p, steps) => (p.kind === 'quarter' ? { kind: 'quarter', ym: p.ym + 3 * steps } : shiftPeriod(p, steps))

export function columnRange(p, rules) {
  if (p.kind === 'quarter') return { start: monthRange(p.ym, rules).start, end: monthRange(p.ym + 2, rules).end }
  return periodRange(p, rules)
}

/** A column's name: "Nov 2", "Nov", "Nov 2025", "Q4", "Q4 2025", "FY 2026–27", "2026". */
export function columnLabel(p, rules, today) {
  const thisYear = ymd(today).y
  if (p.kind === 'week') return dateText(p.day, today)
  if (p.kind === 'month') return monthLabel(p.ym, today)
  if (p.kind === 'quarter') {
    const q = `Q${Math.floor((monthNumber(p.ym) - 1) / 3) + 1}`
    return yearOf(p.ym) === thisYear ? q : `${q} ${yearOf(p.ym)}`
  }
  if (p.kind === 'fy') return fyLabel(p.year, rules)
  return String(p.year)
}

/** Which columns come before [b]: they are compared as their first days. */
const firstDay = (p, rules) => columnRange(p, rules).start

/**
 * The grid's columns, oldest first: [{period, range, label}]. From the Filter's From to its To when
 * it sets them (at most MAX_COLUMNS, the latest kept); else COLUMN_COUNTS of them ending at [end]
 * (a period of [kind]) or at the one holding [today], less those that end before [since] (the
 * wallet's first bill's day) unless none would be left.
 */
export function columnsOf(kind, { end = null, query = null, today, rules, since = null }) {
  const q = query ?? emptyQuery()
  let last = q.end !== null ? columnHolding(kind, q.end, rules) : end?.kind === kind ? end : columnHolding(kind, today, rules)
  let first
  if (q.start !== null) {
    first = columnHolding(kind, q.start, rules)
    if (firstDay(first, rules) > firstDay(last, rules)) last = first
  }
  const out = []
  if (first) {
    for (let p = first; firstDay(p, rules) <= firstDay(last, rules); p = stepColumn(p, 1)) out.push(p)
    out.splice(0, Math.max(0, out.length - MAX_COLUMNS))
  } else {
    for (let i = COLUMN_COUNTS[kind] - 1; i >= 0; i--) out.push(stepColumn(last, -i))
  }
  const columns = out.map(period => ({ period, range: columnRange(period, rules), label: columnLabel(period, rules, today) }))
  const kept = since === null || first ? columns : columns.filter(c => c.range.end >= since)
  return kept.length ? kept : columns
}

/** The day of the first bill of the ledgers in use, or null. */
export const firstBillDay = w => (w.billsInUse.length ? billDay(w.billsInUse.at(-1)) : null)

// ---- rows -------------------------------------------------------------------------------------------

/**
 * The rows bill [b] counts in for row kind [kind] and the cents of its own part each gets: Map(key
 * -> {cents, label, ref}), ref naming what the row is (a category, account, ledger, tag, person, tax
 * label or weekday's id). A tag or a person row counts the whole of your part; a category row the part
 * shared to it.
 */
export function rowsOfBill(w, extras, b, kind, shopsByKey = shopIndex(extras)) {
  const a = extras.alloc.of(b)
  const out = new Map()
  const put = (key, cents, label, ref = null) => {
    const row = out.get(key)
    if (row) row.cents += cents
    else out.set(key, { cents, label, ref })
  }
  if (kind === 'category' || kind === 'top') {
    for (const [id, cents] of a.byCategory) {
      const c = kind === 'top' ? w.topCategory(id) : w.categoryById.get(id)
      if (c) put(`cat:${c.id}`, cents, c.name, c.id)
      else put('none', cents, 'Uncategorised')
    }
    return out
  }
  const own = a.ownBase
  if (kind === 'account') {
    const acc = accountOrPerson(w, b.accountId)
    if (acc) put(`acc:${acc.id}`, own, acc.name.trim(), acc.id)
    else put('none', own, 'No account')
  } else if (kind === 'ledger') {
    const l = w.ledgerById.get(b.ledgerId)
    if (l) put(`led:${l.id}`, own, l.name, l.id)
    else put('none', own, 'No ledger')
  } else if (kind === 'tag') {
    const tags = w.tagsOf(b.id)
    for (const t of tags) put(`tag:${t.id}`, own, t.name, t.id)
    if (!tags.length) put('none', own, 'No tag')
  } else if (kind === 'person') {
    const people = a.people.map(([id]) => accountOrPerson(w, id)).filter(Boolean)
    for (const p of people) put(`per:${p.id}`, own, p.name.trim(), p.id)
    if (!people.length) put('none', own, 'No one')
  } else if (kind === 'tax') {
    const t = extras.taxById.get(extras.taxOf.get(b.id))
    if (t) put(`tax:${t.id}`, own, t.name, t.id)
    else put('none', own, 'No label')
  } else if (kind === 'shop') {
    const s = shopRow(b.note, shopsByKey)
    put(s.key, own, s.label)
  } else if (kind === 'weekday') {
    const wd = weekday(billDay(b))
    put(`wd:${wd}`, own, WEEKDAY_NAMES[wd - 1], wd)
  }
  return out
}

/** The shops by their key and their name's, for the Shop rows. */
export function shopIndex(extras) {
  const map = new Map()
  for (const s of extras.shops) {
    for (const k of [shopKey(s.key), shopKey(s.name)]) if (k && !map.has(k)) map.set(k, s)
  }
  return map
}

// ---- the grid ---------------------------------------------------------------------------------------

const cell = () => ({ spend: 0, income: 0, count: 0, ids: [] })

function add(acc, b, cents) {
  if (b.type === EXPENSE) acc.spend += cents
  else acc.income += cents
  acc.count++
  acc.ids.push(b.id)
}

/** A cell's figure for [measure]: cents, or a count. Average is the cell's mean bill, spending and income alike. */
export function measureOf(acc, measure) {
  if (!acc) return 0
  if (measure === 'spending') return acc.spend
  if (measure === 'income') return acc.income
  if (measure === 'net') return acc.income - acc.spend
  if (measure === 'count') return acc.count
  return average(acc.spend + acc.income, acc.count)
}

/** The bills a grid counts: what [query] keeps, as Reports counts them (future ones only with Include future bills on). */
export function gridBills(w, query, today) {
  return w.counted(applyQuery(w, query ?? emptyQuery()).filter(b => !w.archivedIds.has(b.ledgerId)), today)
}

/**
 * The grid for [spec] ({rows, cols, measure, query, end}) over [bills] (gridBills): {columns, rows:
 * [{key, label, ref, cells: [acc], total: acc}], totals: [acc], grand: acc, max}. A cell's acc holds
 * spending, income, the number of bills and their ids, newest first. Transfers count for nothing.
 * A bill in two tag rows (or a split bill in two category rows) counts in each, but once in its
 * column's total, so the totals are of the bills, not of the rows. Rows whose figures are all 0 are
 * left out; they come largest first (by the measure's size), weekdays in the week's order, and the
 * row for none last.
 *
 * The column still going is set against the same days of the one before (lib/periods.js' samePart):
 * its cells keep both sides in part, {now, before}, and it says which days in against. One that hasn't
 * begun is set against nothing.
 */
export function buildGrid(w, extras, bills, spec, today) {
  const columns = columnsOf(spec.cols, { end: spec.end, query: spec.query, today, rules: w.rules, since: firstBillDay(w) })
  const starts = columns.map(c => c.range.start)
  const going = columns.findIndex(c => today >= c.range.start && today <= c.range.end)
  const before = going > 0 ? columns[going - 1] : null
  const part = before && samePart(spec.cols, columns[going].range, before.range, today)
  if (before) columns[going].against = partLabel(spec.cols, before.label, before.range, part)
  const cells = () => columns.map((c, i) => {
    if (c.range.start > today) return { ...cell(), part: null }
    return before && i === going ? { ...cell(), part: { now: cell(), before: cell() } } : cell()
  })
  const count = (row, i, b, day, cents) => {
    add(row[i], b, cents)
    if (!before) return
    if (i === going && day <= today) add(row[going].part.now, b, cents)
    if (i === going - 1 && day <= part.end) add(row[going].part.before, b, cents)
  }
  const rows = new Map()
  const totals = cells()
  const grand = cell()
  const shopsByKey = shopIndex(extras)
  for (const b of bills) {
    if (b.type !== EXPENSE && b.type !== INCOME) continue
    const day = billDay(b)
    const i = columnAt(starts, day)
    if (i < 0 || day > columns[i].range.end) continue
    const own = extras.alloc.of(b).ownBase
    for (const [key, r] of rowsOfBill(w, extras, b, spec.rows, shopsByKey)) {
      let row = rows.get(key)
      if (!row) {
        row = { key, label: r.label, ref: r.ref, cells: cells(), total: cell() }
        rows.set(key, row)
      }
      count(row.cells, i, b, day, r.cents)
      add(row.total, b, r.cents)
    }
    count(totals, i, b, day, own)
    add(grand, b, own)
  }
  const m = spec.measure
  const shown = [...rows.values()].filter(r => r.cells.some(c => measureOf(c, m) !== 0) || (m === 'count' && r.total.count > 0))
  const first = w.rules.firstDayOfWeek
  shown.sort((a, b) => {
    if ((a.key === 'none') !== (b.key === 'none')) return a.key === 'none' ? 1 : -1
    if (spec.rows === 'weekday') return ((a.ref - first + 7) % 7) - ((b.ref - first + 7) % 7)
    return Math.abs(measureOf(b.total, m)) - Math.abs(measureOf(a.total, m)) || a.label.localeCompare(b.label)
  })
  let max = 0
  for (const r of shown) for (const c of r.cells) max = Math.max(max, Math.abs(measureOf(c, m)))
  return { columns, rows: shown, totals, grand, max }
}

/** The column holding [day] among columns starting at [starts] (ascending), or -1 before the first. */
function columnAt(starts, day) {
  let lo = 0
  let hi = starts.length - 1
  let found = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (starts[mid] <= day) {
      found = mid
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  return found
}

/**
 * How deep a cell's shade is, 0 to 1: its figure's size against the largest of the grid's cells, on
 * a square-root scale, so one large row (the rent) leaves the others' differences visible.
 */
export const shadeOf = (value, max) => (max <= 0 ? 0 : Math.sqrt(Math.min(1, Math.abs(value) / max)))

/**
 * A cell against the one before it in its row, in the column still going against the same days of it:
 * {diff, ratio} (ratio null when the one before was 0), or null for the first column and one to come.
 */
export function changeOf(cells, i, measure) {
  if (i <= 0 || cells[i].part === null) return null
  const now = measureOf(cells[i].part?.now ?? cells[i], measure)
  const before = measureOf(cells[i].part?.before ?? cells[i - 1], measure)
  return { diff: now - before, ratio: before === 0 ? null : (now - before) / Math.abs(before) }
}

/** "+12%", "-3.5%", or null without a figure before. */
export function changeText(change) {
  if (!change || change.ratio === null) return null
  const pct = Math.round(change.ratio * 1000) / 10
  return `${pct > 0 ? '+' : ''}${pct}%`
}

// ---- export -----------------------------------------------------------------------------------------

const decimal = cents => new Dec(BigInt(cents), 2).plain()

/** A grid as CSV rows: the rows' name and each column's, the figures (money as 1234.50), and the totals. */
export function gridRows(grid, spec) {
  const m = spec.measure
  const figure = acc => (isMoney(m) ? decimal(measureOf(acc, m)) : String(measureOf(acc, m)))
  return [
    [ROW_NAMES[spec.rows], ...grid.columns.map(c => c.label), 'Total'],
    ...grid.rows.map(r => [r.label, ...r.cells.map(figure), figure(r.total)]),
    ['Total', ...grid.totals.map(figure), figure(grid.grand)]
  ]
}

/** A file name for a grid: "xrnwal-category-month-spending-2026-12-17.csv". */
export const gridFileName = (spec, today) => `xrnwal-${spec.rows}-${spec.cols}-${spec.measure}-${isoDay(today)}.csv`

// ---- saved views (the views table: id, name, spec, sort) -------------------------------------------

/**
 * A grid's spec as a saved view keeps it: JSON text with the Filter's days as ISO dates, so the
 * phone can read it later without knowing epoch days.
 */
export function specText(spec) {
  const q = spec.query ?? emptyQuery()
  return JSON.stringify({
    rows: spec.rows,
    cols: spec.cols,
    measure: spec.measure,
    query: { ...q, start: q.start === null ? null : isoDay(q.start), end: q.end === null ? null : isoDay(q.end) }
  })
}

/** A saved view's spec read back, anything unknown or missing as a new grid has it. */
export function specOf(text) {
  const spec = defaultSpec()
  let raw = null
  try {
    raw = JSON.parse(text)
  } catch {
    return spec
  }
  if (!raw || typeof raw !== 'object') return spec
  if (ROW_NAMES[raw.rows]) spec.rows = raw.rows
  if (COLUMN_NAMES[raw.cols]) spec.cols = raw.cols
  if (MEASURE_NAMES[raw.measure]) spec.measure = raw.measure
  const q = raw.query && typeof raw.query === 'object' ? raw.query : {}
  const ids = v => (Array.isArray(v) ? v.filter(Number.isSafeInteger) : [])
  const cents = v => (Number.isSafeInteger(v) && v >= 0 ? v : null)
  const day = v => (typeof v === 'string' ? parseIsoDay(v) : null)
  spec.query = {
    ...emptyQuery(),
    text: typeof q.text === 'string' ? q.text : '',
    types: ids(q.types),
    categories: ids(q.categories),
    ledgers: ids(q.ledgers),
    accounts: ids(q.accounts),
    tags: ids(q.tags),
    minCents: cents(q.minCents),
    maxCents: cents(q.maxCents),
    start: day(q.start),
    end: day(q.end)
  }
  return spec
}

/** Whether two specs show the same grid: what tells a saved view changed since it was opened. */
export const sameSpec = (a, b) => specText(a) === specText(b)
