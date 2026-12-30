// Bills to and from CSV files, as the phone writes and reads them (domain/Csv.kt, data/Transfer.kt's
// BillCsv and AlreadyStored, ui/Assist.kt's BillQuery for Export). A file written here is the file the
// phone writes for the same bills, byte for byte, and a file read here gives the rows the phone's
// Import reads from it, so an import on the laptop adds what the phone's would.

import { Dec, parseMoney, wholeUnits } from './money.js'
import { dayOf, monthLength, ymd } from './periods.js'
import { EXPENSE, INCOME, TRANSFER } from './wallet.js'

// ---- RFC 4180 (Csv.kt) ------------------------------------------------------------------------

const notBlank = cell => /\S/.test(cell)

/** Csv.parse: rows of cells, a leading byte order mark dropped, rows with nothing in them left out. */
export function parseCsv(input) {
  const text = String(input).startsWith('\uFEFF') ? String(input).slice(1) : String(input)
  const rows = []
  let row = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted && c === '"' && text[i + 1] === '"') {
      cell += '"'
      i++
    } else if (quoted && c === '"') {
      quoted = false
    } else if (quoted) {
      cell += c
    } else if (c === '"') {
      quoted = true
    } else if (c === ',') {
      row.push(cell)
      cell = ''
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(cell)
      cell = ''
      if (row.some(notBlank)) rows.push(row)
      row = []
    } else {
      cell += c
    }
  }
  if (cell !== '' || row.length) {
    row.push(cell)
    if (row.some(notBlank)) rows.push(row)
  }
  return rows
}

// A cell a spreadsheet would work out as a formula is written behind a no-break space, so it stays the
// text it is: shown as nothing, not skipped when a spreadsheet looks for a formula, and dropped with no
// rule of its own by a reader that trims a cell, as every version of the app does. The rules, shared with
// the phone, are docs/cases/csv-guard.json.
const GUARD = '\u00A0'

/** Whether a cell starts as a formula does, or with a guard of its own, which must read back as text. */
const needsGuard = cell => /^[=+\-@\t\r\u00A0]/.test(cell)
const guard = cell => (needsGuard(cell) && !/^-[0-9]+([.][0-9]+)?$/.test(cell) ? GUARD + cell : cell)

/** Csv.text: the text of a cell writeCsv wrote: whole behind its guard, else without the spaces around it. */
export const cellText = cell => (cell.startsWith(GUARD) && needsGuard(cell.slice(1)) ? cell.slice(1) : cell.trim())

const escape = cell => (/[,"\n\r]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell)

/** Csv.write: a byte order mark, then each row's cells, quoted where they must be, ending in CR LF. */
export function writeCsv(rows) {
  return '\uFEFF' + rows.map(r => r.map(c => escape(guard(String(c)))).join(',') + '\r\n').join('')
}

// ---- numbers as Kotlin writes and reads them ---------------------------------------------------

/**
 * A Double as Kotlin's toString writes it: "1.0", "1.52", "5.88E-5", "1.0E7". The digits are the
 * shortest that read back as the same number, as JavaScript's own are.
 */
export function javaDouble(x) {
  if (Number.isNaN(x)) return 'NaN'
  if (x === Infinity) return 'Infinity'
  if (x === -Infinity) return '-Infinity'
  if (x === 0) return Object.is(x, -0) ? '-0.0' : '0.0'
  const a = Math.abs(x)
  const [mantissa, expText] = a.toExponential().split('e')
  const digits = mantissa.replace('.', '')
  const exp = Number(expText)
  let out
  if (a >= 1e-3 && a < 1e7) {
    if (exp >= 0) out = digits.slice(0, exp + 1).padEnd(exp + 1, '0') + '.' + (digits.slice(exp + 1) || '0')
    else out = '0.' + '0'.repeat(-exp - 1) + digits
  } else {
    out = `${digits[0]}.${digits.slice(1) || '0'}E${exp}`
  }
  return (x < 0 ? '-' : '') + out
}

/** Kotlin's String.toDoubleOrNull for what a file holds: "1.52", "5.88E-5", "2d", "NaN"; else null. */
export function javaDoubleOrNull(text) {
  const t = String(text).trim()
  const m = /^([+-]?)(NaN|Infinity|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)[fFdD]?$/.exec(t)
  if (!m) return null
  if (m[2] === 'NaN') return NaN
  const v = m[2] === 'Infinity' ? Infinity : Number(m[2])
  return m[1] === '-' ? -v : v
}

// ---- dates as a file holds them ----------------------------------------------------------------

/**
 * A date and time read from a file, as java.time's LocalDateTime: {y, m, d, sec} (seconds into the
 * day). [day] is its epoch day.
 */
const at = (y, m, d, sec) => ({ y, m, d, sec, day: dayOf(y, m, d) })

/** "2026-11-01T12:30", "2026-11-01T12:30:05": LocalDateTime's own text, the seconds left out at zero. */
export function localText(t) {
  const p = n => String(n).padStart(2, '0')
  const h = Math.floor(t.sec / 3600)
  const mi = Math.floor((t.sec % 3600) / 60)
  const s = t.sec % 60
  return `${String(t.y).padStart(4, '0')}-${p(t.m)}-${p(t.d)}T${p(h)}:${p(mi)}${s ? `:${p(s)}` : ''}`
}

/** A moment as it was where it was entered: its date and time, to the whole second. */
export function localAt(atMillis, offsetSeconds) {
  const ms = atMillis + offsetSeconds * 1000
  const day = Math.floor(ms / 86_400_000)
  const { y, m, d } = ymd(day)
  return { y, m, d, sec: Math.floor((ms - day * 86_400_000) / 1000), day }
}

// BillCsv's formats, in its order, each as the pattern must match all of the text. java.time's
// SMART resolving: a day past the month's end is its last day, and 24:00 is the next midnight.
const D4 = '(\\d{4})'
const D2 = '(\\d{2})'
const FORMATS = [
  [new RegExp(`^${D4}-${D2}-${D2} ${D2}:${D2}:${D2}$`), 'ymdhms'],
  [new RegExp(`^${D4}-${D2}-${D2} ${D2}:${D2}$`), 'ymdhm'],
  [new RegExp(`^${D4}/${D2}/${D2} ${D2}:${D2}:${D2}$`), 'ymdhms'],
  [new RegExp(`^${D4}/${D2}/${D2} ${D2}:${D2}$`), 'ymdhm'],
  [new RegExp(`^${D4}-${D2}-${D2}$`), 'ymd'],
  [new RegExp(`^${D4}/${D2}/${D2}$`), 'ymd'],
  [new RegExp(`^${D2}/${D2}/${D4} ${D2}:${D2}$`), 'dmyhm'],
  [new RegExp(`^${D2}/${D2}/${D4}$`), 'dmy'],
  [/^(\d{4})(\d{2})(\d{2})$/, 'ymd']
]

function resolve(y, m, d, h = 0, mi = 0, s = 0) {
  if (y < 1 || m < 1 || m > 12 || d < 1 || d > 31 || mi > 59 || s > 59) return null
  if (h > 24 || (h === 24 && (mi || s))) return null
  const day = Math.min(d, monthLength(y * 12 + m - 1))
  if (h === 24) {
    const next = ymd(dayOf(y, m, day) + 1)
    return at(next.y, next.m, next.d, 0)
  }
  return at(y, m, day, h * 3600 + mi * 60 + s)
}

/** BillCsv.parseDate: the date cell and the time cell joined, read by the first format that takes it. */
export function parseDate(date, time) {
  const text = [String(date).trim(), String(time).trim()].filter(Boolean).join(' ')
  for (const [re, order] of FORMATS) {
    const m = re.exec(text)
    if (!m) continue
    const n = m.slice(1).map(Number)
    const r = order === 'dmyhm' || order === 'dmy' ? resolve(n[2], n[1], n[0], n[3] ?? 0, n[4] ?? 0) : resolve(n[0], n[1], n[2], n[3] ?? 0, n[4] ?? 0, n[5] ?? 0)
    if (r) return r
  }
  return null
}

// ---- BillCsv ----------------------------------------------------------------------------------

export const HEADER = ['Date', 'Time', 'Type', 'Category', 'Subcategory', 'Amount', 'Currency', 'Rate', 'Account', 'To Account', 'Fee', 'Ledger', 'Tags', 'Note', 'In Budget']

const ALIASES = [
  ['date', ['date', 'time', 'datetime', 'billtime', 'recordtime', 'billdate']],
  ['time', ['time', 'clock']],
  ['type', ['type', 'billtype', 'kind', 'incomeexpense']],
  ['category', ['category', 'primarycategory', 'maincategory', 'toplevelcategory', 'parentcategory', 'firstcategory']],
  ['subcategory', ['subcategory', 'secondarycategory', 'childcategory', 'secondcategory']],
  ['amount', ['amount', 'money', 'value', 'sum']],
  ['currency', ['currency', 'currencycode', 'billcurrency']],
  ['rate', ['rate', 'exchangerate', 'fxrate']],
  ['account', ['account', 'accounts', 'paymentaccount', 'fromaccount', 'accountname']],
  ['toaccount', ['toaccount', 'receiveaccount', 'receivingaccount', 'targetaccount', 'transferaccount']],
  ['fee', ['fee', 'fees', 'transferfee', 'servicecharge']],
  ['ledger', ['ledger', 'ledgers', 'book', 'ledgername']],
  ['tags', ['tags', 'tag', 'label', 'labels']],
  ['note', ['note', 'notes', 'remark', 'remarks', 'memo', 'description']],
  ['inbudget', ['inbudget', 'includedinbudget', 'budget', 'countinbudget']]
]

/** A column name as BillCsv compares them: lower case, letters and digits only. */
export const columnKey = name => [...String(name).toLowerCase()].filter(c => /[\p{L}\p{Nd}]/u.test(c)).join('')

/** Which column holds each field: {date: 0, amount: 5, ...}. Each column answers for one field. */
export function columns(headerRow) {
  const keys = headerRow.map(columnKey)
  const found = {}
  const used = new Set()
  for (const [field, names] of ALIASES) {
    for (const name of names) {
      const index = keys.indexOf(name)
      if (index >= 0 && !used.has(index)) {
        found[field] = index
        used.add(index)
        break
      }
    }
  }
  return found
}

export const looksFamiliar = headerRow => {
  const c = columns(headerRow)
  return 'date' in c && 'amount' in c
}

function parseType(text, cents) {
  switch (columnKey(text)) {
    case 'income': case '收入': case '1': return INCOME
    case 'transfer': case '转账': case '2': return TRANSFER
    case 'expense': case 'expenses': case '支出': case '0': return EXPENSE
    default: return cents > 0 ? INCOME : EXPENSE
  }
}

/** Some exports have no receiving-account column: a transfer's Category names both accounts, one per line. */
function transferEnds(category) {
  const lines = category.split(/\r\n|\n|\r/).map(l => l.trim()).filter(Boolean)
  return lines.length === 2 ? lines : null
}

/**
 * BillCsv.read: the bills in [text], each {at, local, type, category, subcategory, cents, currency,
 * rate, account, toAccount, feeCents, ledger, tags, note, inBudget}, and the lines it couldn't read.
 * [source] is 'app' for this app's own columns (its export, and the general template), 'other' for
 * another app's that BillCsv finds its way through.
 */
export function readBills(text, defaultCurrency) {
  const table = parseCsv(text)
  const headerIndex = table.findIndex(looksFamiliar)
  if (headerIndex < 0) return { rows: [], skipped: ['No date and amount columns found'], source: null }
  const header = table[headerIndex]
  const cols = columns(header)
  const source = header.length === HEADER.length && header.every((name, i) => columnKey(name) === columnKey(HEADER[i])) ? 'app' : 'other'
  const rows = []
  const skipped = []
  table.slice(headerIndex + 1).forEach((row, index) => {
    const cell = field => (cols[field] === undefined ? '' : (row[cols[field]] ?? '').trim())
    // Only a file with this app's own columns has guards (writeCsv) to take off.
    const words = field => (source === 'app' ? cellText(row[cols[field]] ?? '') : cell(field))
    const line = headerIndex + index + 2
    const when = parseDate(cell('date'), cols.time === cols.date ? '' : cell('time'))
    const currency = cell('currency').toUpperCase() || defaultCurrency
    // A file doesn't say which mark is its decimal, but the row's currency says whether it has cents.
    const whole = wholeUnits(currency)
    const cents = parseMoney(cell('amount'), null, whole)
    if (when === null || cents === null) {
      skipped.push(`Line ${line}: unreadable date or amount`)
      return
    }
    const type = parseType(cell('type'), cents)
    const ends = type === TRANSFER && cell('toaccount') === '' ? transferEnds(cell('category')) : null
    const rate = javaDoubleOrNull(cell('rate').replace(/,/g, '.'))
    rows.push({
      at: when,
      local: localText(when),
      type,
      category: ends ? '' : words('category'),
      subcategory: words('subcategory'),
      cents: Math.abs(cents),
      currency,
      // Only a positive number is a rate. Zero would count the bill as nothing, and "NaN" can't be added up.
      rate: rate !== null && Number.isFinite(rate) && rate > 0 ? rate : null,
      account: words('account') || (ends?.[0] ?? ''),
      toAccount: ends ? ends[1] : words('toaccount'),
      feeCents: parseMoney(cell('fee'), null, whole) ?? 0,
      ledger: words('ledger'),
      tags: words('tags').split(/[;|，]/).map(t => t.trim()).filter(Boolean),
      note: words('note'),
      inBudget: !['no', 'false', '0', 'n'].includes(cell('inbudget').toLowerCase())
    })
  })
  return { rows, skipped, source }
}

/** Foreign currencies with no rate in the file or in the wallet: importing them would count each unit as one [base]. */
export function missingRates(rows, base, known) {
  const codes = new Set(rows.filter(r => r.rate === null && r.currency !== base && !known.has(r.currency)).map(r => r.currency))
  return [...codes].sort()
}

/**
 * What currency an account made by the file takes, by its name in lower case. A bill's currency is how
 * it was entered, not what the account holds, so only an account whose every bill shares one takes it.
 */
export function accountCurrencies(rows, base) {
  const seen = new Map()
  for (const r of rows) {
    if (!notBlank(r.account)) continue
    const key = r.account.trim().toLowerCase()
    if (!seen.has(key)) seen.set(key, new Set())
    seen.get(key).add(r.currency)
  }
  return new Map([...seen].map(([k, set]) => [k, set.size === 1 ? [...set][0] : base]))
}

/**
 * What a bill read from a file is matched by against those stored: its date and time as entered, in
 * whole seconds as a file keeps them, so a file written in one time zone matches in another.
 */
export const fingerprint = (local, cents, note, type) => `${local}|${cents}|${note}|${type}`

export const storedFingerprint = bill => fingerprint(localText(localAt(bill.atMillis, bill.offsetSeconds)), bill.amountCents, bill.note, bill.type)

/**
 * AlreadyStored: each stored bill answers for one row, so importing a file twice adds nothing while
 * two identical bills in one file both stay.
 */
export class AlreadyStored {
  constructor(keys) {
    this.unclaimed = new Map()
    for (const k of keys) this.unclaimed.set(k, (this.unclaimed.get(k) ?? 0) + 1)
  }

  claim(key) {
    const left = this.unclaimed.get(key) ?? 0
    if (left === 0) return false
    this.unclaimed.set(key, left - 1)
    return true
  }
}

/** How many of [rows] the wallet has already, as an import would skip them. */
export function alreadyIn(wallet, rows) {
  const stored = new AlreadyStored(wallet.bills.map(storedFingerprint))
  return rows.filter(r => stored.claim(fingerprint(r.local, r.cents, r.note, r.type))).length
}

const cents2 = cents => new Dec(BigInt(cents), 2).plain()
const p2 = n => String(n).padStart(2, '0')

/** BillCsv.write: [bills], in the order given, as the phone's Export writes them. */
export function writeBills(wallet, bills) {
  const rows = bills.map(bill => {
    const t = localAt(bill.atMillis, bill.offsetSeconds)
    const category = wallet.categoryById.get(bill.categoryId) ?? null
    const parent = category && category.parentId !== null && category.parentId !== undefined ? wallet.categoryById.get(category.parentId) ?? null : null
    return [
      `${String(t.y).padStart(4, '0')}-${p2(t.m)}-${p2(t.d)}`,
      `${p2(Math.floor(t.sec / 3600))}:${p2(Math.floor((t.sec % 3600) / 60))}:${p2(t.sec % 60)}`,
      bill.type === INCOME ? 'Income' : bill.type === TRANSFER ? 'Transfer' : 'Expense',
      (parent ?? category)?.name ?? '',
      parent ? category.name : '',
      cents2(bill.amountCents),
      bill.currency,
      javaDouble(bill.rate),
      wallet.accountOrPerson(bill.accountId)?.name ?? '',
      wallet.accountOrPerson(bill.toAccountId)?.name ?? '',
      cents2(bill.feeCents),
      wallet.ledgerById.get(bill.ledgerId)?.name ?? '',
      wallet.tagsOf(bill.id).map(t => t.name).join(';'),
      bill.note,
      bill.inBudget ? 'Yes' : 'No'
    ]
  })
  return writeCsv([HEADER, ...rows])
}

/** The Import page's template: a worked example of each kind of bill. */
export function template() {
  return writeCsv([
    HEADER,
    ['2026-11-01', '12:30:00', 'Expense', 'Food', '', '18.95', 'AUD', '1', 'Cash', '', '0', 'General', '', 'Lunch', 'Yes'],
    ['2026-11-02', '09:00:00', 'Income', 'Salary', '', '650', 'AUD', '1', 'Cash', '', '0', 'General', '', 'Pay', 'Yes'],
    ['2026-11-03', '10:00:00', 'Transfer', '', '', '100', 'AUD', '1', 'Cash', 'Savings', '0', 'General', '', '', 'Yes']
  ])
}

// ---- Export's choice of bills (ui/Assist.kt's BillQuery) ----------------------------------------

/** Export's first choice: from the oldest bill's day (or today) to today, every bill in between. */
export function exportQuery(wallet, today) {
  const oldest = wallet.bills[wallet.bills.length - 1]
  return { start: oldest ? localAt(oldest.atMillis, oldest.offsetSeconds).day : today, end: today, types: [], categories: [], ledgers: [], accounts: [], tags: [] }
}

/**
 * The bills [query] picks, oldest first, as Export writes them: a category takes its subcategories
 * with it, an account either side of a transfer, a tag any bill carrying it.
 */
export function exportBills(wallet, query) {
  const expanded = new Set(query.categories)
  for (const c of wallet.categories) if (query.categories.includes(c.parentId)) expanded.add(c.id)
  const types = new Set(query.types)
  const ledgers = new Set(query.ledgers)
  const accounts = new Set(query.accounts)
  const tags = new Set(query.tags)
  return wallet.bills.filter(b => {
    const day = localAt(b.atMillis, b.offsetSeconds).day
    return (!types.size || types.has(b.type)) &&
      (!expanded.size || expanded.has(b.categoryId)) &&
      (!ledgers.size || ledgers.has(b.ledgerId)) &&
      (!accounts.size || accounts.has(b.accountId) || accounts.has(b.toAccountId)) &&
      (!tags.size || wallet.tagIdsOf(b.id).some(t => tags.has(t))) &&
      (query.start === null || day >= query.start) &&
      (query.end === null || day <= query.end)
  }).reverse()
}
