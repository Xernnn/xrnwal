// Settings, currencies and rates, reminders, the profile, imports and earlier copies, as the phone's
// Repository and pages save them. See lib/edits.js for how a handler works.

import { AlreadyStored, accountCurrencies, missingRates, storedFingerprint } from '../csv.js'
import { addProblems, EditProblem, freshId, nameOf, newId, nextId, putSettings, registerEdit, remove, rowOf, rows } from '../edits.js'
import { browserOffset, parseMonth } from '../periods.js'
import { iconFor } from '../seed.js'
import { copyProblem, currencyInUse, MANUAL_RATES, rebased } from '../settings.js'
import { EXPENSE, INCOME, PERSON, TRANSFER } from '../wallet.js'

/**
 * The synced settings the page may change, each with what it must be (Settings.problem). The app
 * lock and how a phone looks at the wallet (its ledger, the eye, the trend, its last account) never
 * travel; the base currency changes only with every rate and budget (its own edit); homeLedger, which
 * older phones wrote, is left as copies have it (docs/default-ledger.md).
 */
const bool = v => typeof v === 'boolean'
const int = (lo, hi) => v => Number.isInteger(v) && v >= lo && v <= hi
const colour = v => Number.isInteger(v) && v >= 0 && v <= 0xffffffff
export const SETTING_RULES = {
  nickname: v => typeof v === 'string' && v.trim().length > 0 && v.length <= 60,
  avatar: v => typeof v === 'string' && v.length > 0 && v.length <= 16,
  themeMode: int(0, 2),
  accent: int(0, 4),
  budgetEnabled: bool,
  showTagsOnCard: bool,
  checklistOnHome: bool,
  startDay: int(1, 31),
  weekendRule: int(0, 2),
  belonging: int(0, 1),
  carryover: bool,
  showBaseSymbol: bool,
  separators: int(0, 2),
  decimals: int(0, 2),
  firstDayOfWeek: int(1, 7),
  cardStyle: int(1, 4),
  noteSuggestions: bool,
  showAccountOnCard: bool,
  expenseColor: colour,
  incomeColor: colour,
  expenseArrowColor: colour,
  incomeArrowColor: colour,
  arrowsReversed: bool,
  includeFuture: bool,
  welcomeSeen: bool,
  // "2026-12", or undefined to take it out (rollover off).
  rolloverFrom: v => v === undefined || parseMonth(v) !== null,
  fyStartMonth: int(1, 12),
  ratesAuto: bool,
  // "USD,VND": the currencies whose rate was typed by hand (Settings.MANUAL_RATES).
  ratesManual: v => typeof v === 'string' && MANUAL_RATES.test(v)
}

addProblems({ setting: "That setting can't be changed here" })

/** {kind: 'settings', changed: {key: value}}: the settings named, nothing else. */
registerEdit('settings', (doc, edit) => {
  const changed = { ...edit.changed }
  for (const [k, v] of Object.entries(changed)) {
    const ok = SETTING_RULES[k]
    if (!ok || !ok(v)) throw new EditProblem('setting', k)
    if (k === 'nickname') changed[k] = v.trim()
  }
  putSettings(doc, changed)
})

/** A refusal in words worked out as it happens ("USD is in use..."), kept under a code of its own. */
function refuse(text) {
  const code = `said:${text}`
  addProblems({ [code]: text })
  throw new EditProblem(code)
}

addProblems({
  rate: 'Please enter a rate',
  currency: 'Choose a currency'
})

const byCode = list => list.sort((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : 0))
const byId = list => list.sort((a, b) => a.id - b.id)

// ---- currencies and rates (ui/Assist.kt's CurrenciesScreen, Repository.changeBase) ----

/**
 * {kind: 'rate.save', code, rate}: one unit of [code] in the base. A new currency goes last (the
 * phone's `CurrencyRate(code, rate, s.rates.size)`); one already there keeps its place.
 */
registerEdit('rate.save', (doc, edit, ctx) => {
  const code = String(edit.code ?? '')
  if (!/^[A-Z]{3}$/.test(code) || code === ctx.wallet().base) throw new EditProblem('currency')
  if (!(typeof edit.rate === 'number' && Number.isFinite(edit.rate) && edit.rate > 0)) throw new EditProblem('rate')
  const rates = rows(doc, 'rates')
  const row = rates.find(r => r.code === code)
  if (row) row.rate = edit.rate
  else rates.push({ code, rate: edit.rate, sort: rates.length })
  byCode(rates)
  return code
})

/**
 * {kind: 'rate.delete', code}: refused while an account, savings plan or recurring rule is in it, as
 * balances are valued at today's rate, so taking it away would count each unit as one of the base.
 */
registerEdit('rate.delete', (doc, edit, ctx) => {
  if (currencyInUse(ctx.wallet(), edit.code)) refuse(`${edit.code} is in use, so it cannot be removed`)
  doc.rates = rows(doc, 'rates').filter(r => r.code !== edit.code)
  return edit.code
})

/**
 * {kind: 'rate.reorder', codes}: the billing currencies in this order (the phone's held drag). One
 * added elsewhere meanwhile, so not named, follows them in the order it had.
 */
registerEdit('rate.reorder', (doc, edit) => {
  const rates = rows(doc, 'rates')
  const named = edit.codes.map(c => rates.find(r => r.code === c)).filter(Boolean)
  const rest = rates.filter(r => !named.includes(r)).sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0) || (a.code < b.code ? -1 : 1))
  ;[...named, ...rest].forEach((r, i) => {
    r.sort = i
  })
  byCode(rates)
})

/**
 * {kind: 'base.change', code}: every bill's rate, the rates and the budgets re-expressed against
 * [code] (Rebased.of), then the setting. Only to a currency with a rate.
 */
registerEdit('base.change', (doc, edit, ctx) => {
  const previous = ctx.wallet().base
  if (edit.code === previous) return edit.code
  const r = rebased(previous, edit.code, rows(doc, 'bills'), rows(doc, 'rates'), rows(doc, 'budgets'))
  if (!r) refuse(`Add ${edit.code} as a billing currency with a rate first, so totals can be converted.`)
  doc.bills = r.bills
  doc.rates = byCode(r.rates)
  doc.budgets = r.budgets
  putSettings(doc, { baseCurrency: edit.code })
  return edit.code
})

// ---- Import Data (Repository.importRows) ----

/**
 * {kind: 'import.rows', rows}: the bills lib/csv.js's readBills read from a file, added as the phone's
 * import adds them. Any ledger, account, category or tag it hasn't seen is made, and a rate for a new
 * currency; a row matching a stored bill (date and time as entered, amount, note, type) is skipped,
 * each stored bill answering for one row, so importing a file twice adds nothing. Done again on a
 * newer copy, it skips by that copy. Returns how many it added.
 */
registerEdit('import.rows', (doc, edit, ctx) => {
  const w = ctx.wallet()
  const base = w.base
  const list = edit.rows
  const rates = rows(doc, 'rates')
  const rateByCode = new Map(rates.map(r => [r.code, r]))
  const missing = missingRates(list, base, new Set(rateByCode.keys()))
  if (missing.length) refuse(`No exchange rate: ${missing.join(', ')}`)
  const ledgers = rows(doc, 'ledgers')
  const accounts = rows(doc, 'accounts')
  const categories = rows(doc, 'categories')
  const tags = rows(doc, 'tags')
  const bills = rows(doc, 'bills')
  const billTags = rows(doc, 'billTags')
  // As the phone's associateBy: a later row of the same name answers for it.
  const ledgerBy = new Map([...ledgers].sort((a, b) => a.id - b.id).map(l => [String(l.name).toLowerCase(), l]))
  // Your own accounts by name first. A name no account has but a person has is that person, as Export
  // writes a bill a person paid; a person is never made into an account.
  const accountBy = new Map([...accounts].filter(a => a.kind !== PERSON).sort((a, b) => a.id - b.id).map(a => [String(a.name).trim().toLowerCase(), a]))
  const personBy = new Map([...accounts].filter(a => a.kind === PERSON).sort((a, b) => a.id - b.id).map(a => [String(a.name).trim().toLowerCase(), a]))
  const tagBy = new Map([...tags].sort((a, b) => a.id - b.id).map(t => [String(t.name).toLowerCase(), t]))
  const stored = new AlreadyStored(w.bills.map(storedFingerprint))
  const currencyOf = accountCurrencies(list, base)
  // Past every id these tables hold or name; each new row then takes a newId, which is past them all.
  for (const key of ['ledgers', 'accounts', 'categories', 'tags', 'bills']) freshId(doc, key)

  const ledgerFor = name => {
    const n = name || 'General'
    const key = n.toLowerCase()
    if (!ledgerBy.has(key)) {
      const row = { id: newId(), name: n, cover: 0, currency: base, sort: 0, archived: false }
      ledgers.push(row)
      ledgerBy.set(key, row)
    }
    return ledgerBy.get(key)
  }
  const accountFor = name => {
    if (!/\S/.test(name)) return null
    const key = name.trim().toLowerCase()
    if (!accountBy.has(key) && personBy.has(key)) return personBy.get(key)
    if (!accountBy.has(key)) {
      const row = { id: newId(), name: name.trim(), kind: 0, icon: '💳', color: 0xff3a3a3f, currency: currencyOf.get(key) ?? base, openingCents: 0, note: '', includeInTotal: true, archived: false, sort: 0 }
      accounts.push(row)
      accountBy.set(key, row)
    }
    return accountBy.get(key)
  }
  const categoryFor = (name, type, parent) => {
    if (!/\S/.test(name)) return null
    const lower = name.toLowerCase()
    const found = categories.find(c => c.type === type && (c.parentId ?? null) === parent && String(c.name).toLowerCase() === lower)
    if (found) return found
    const row = { id: newId(), type, name, icon: iconFor(name, type), parentId: parent, active: true, sort: categories.length }
    categories.push(row)
    return row
  }

  let added = 0
  for (const r of list) {
    if (stored.claim(fingerprintOf(r))) continue
    const parent = r.type === TRANSFER ? null : categoryFor(r.category, r.type, null)
    const category = parent && /\S/.test(r.subcategory) ? categoryFor(r.subcategory, r.type, parent.id) : parent
    const rate = r.rate ?? rateByCode.get(r.currency)?.rate ?? 1.0
    if (r.currency !== base && !rateByCode.has(r.currency)) {
      const entry = { code: r.currency, rate, sort: rateByCode.size }
      rates.push(entry)
      rateByCode.set(r.currency, entry)
    }
    const atMillis = new Date(r.at.y, r.at.m - 1, r.at.d, 0, 0, r.at.sec).getTime()
    const ledger = ledgerFor(r.ledger)
    const account = accountFor(r.account)
    const toAccount = accountFor(r.toAccount)
    const id = newId()
    bills.push({
      id,
      ledgerId: ledger.id,
      type: r.type,
      categoryId: category?.id ?? null,
      accountId: account?.id ?? null,
      toAccountId: toAccount?.id ?? null,
      amountCents: r.cents,
      currency: r.currency,
      rate,
      feeCents: r.feeCents,
      toAmountCents: null,
      note: r.note,
      photo: null,
      atMillis,
      inBudget: r.inBudget,
      recurringId: null,
      offsetSeconds: browserOffset(atMillis)
    })
    const linked = new Set()
    for (const name of r.tags) {
      const key = name.toLowerCase()
      if (!tagBy.has(key)) {
        const tag = { id: newId(), name, color: 0xffffb300, sort: 0 }
        tags.push(tag)
        tagBy.set(key, tag)
      }
      linked.add(tagBy.get(key).id)
    }
    for (const tagId of linked) billTags.push({ billId: id, tagId })
    added++
  }
  byId(bills)
  billTags.sort((a, b) => a.billId - b.billId || a.tagId - b.tagId)
  byCode(rates)
  return added
})

const fingerprintOf = r => `${r.local}|${r.cents}|${r.note}|${r.type}`

// ---- earlier copies (ui/SyncScreen.kt's EarlierCopiesScreen) ----

/**
 * {kind: 'copy.restore', doc}: the wallet replaced by an earlier copy the server kept, as going back
 * to one does on the phone. The copy it replaces is filed among the earlier ones by the server as it
 * writes, so this can be undone from the same list. A copy the phone would refuse is refused here.
 */
registerEdit('copy.restore', (doc, edit) => {
  const problem = copyProblem(edit.doc)
  if (problem) refuse(problem)
  for (const k of Object.keys(doc)) delete doc[k]
  Object.assign(doc, JSON.parse(JSON.stringify(edit.doc)))
  return true
})

// ---- reminders (ui/Assist.kt's RemindersScreen and ReminderEditScreen) ----

addProblems({ reminder: 'Choose a time and how often it repeats' })

/**
 * {kind: 'reminder.save', id?, name?, minuteOfDay?, repeat?, title?, body?, enabled?, startEpochDay?,
 * today}: a new reminder, on and counting from [today]; or the fields given changed on one. Set to
 * repeat another way, it counts from [today], as a new one does; switched on or off, it keeps its day.
 * A [startEpochDay] given (the weekday or day of the month picked on the laptop) is the day it counts
 * from instead.
 */
registerEdit('reminder.save', (doc, edit) => {
  const fields = {}
  if (edit.name !== undefined || edit.id === undefined || edit.id === null) fields.name = nameOf(edit.name)
  for (const k of ['minuteOfDay', 'repeat', 'title', 'body', 'enabled']) if (edit[k] !== undefined) fields[k] = edit[k]
  if ('minuteOfDay' in fields && !(Number.isInteger(fields.minuteOfDay) && fields.minuteOfDay >= 0 && fields.minuteOfDay < 1440)) throw new EditProblem('reminder')
  if ('repeat' in fields && ![0, 1, 2].includes(fields.repeat)) throw new EditProblem('reminder')
  for (const k of ['title', 'body']) if (k in fields) fields[k] = String(fields[k])
  if ('enabled' in fields) fields.enabled = !!fields.enabled
  const start = edit.startEpochDay ?? null
  if (start !== null && !(Number.isInteger(start) && Math.abs(start) <= 365_000_000)) throw new EditProblem('reminder')
  const list = rows(doc, 'reminders')
  if (edit.id === undefined || edit.id === null) {
    const id = nextId(list)
    list.push({
      id,
      name: fields.name,
      minuteOfDay: fields.minuteOfDay ?? 1200,
      repeat: fields.repeat ?? 0,
      title: fields.title ?? 'Time to record your accounts',
      body: fields.body ?? 'Record one now',
      enabled: fields.enabled ?? true,
      startEpochDay: start ?? edit.today
    })
    byId(list)
    return id
  }
  const row = rowOf(list, edit.id)
  if (start !== null) fields.startEpochDay = start
  else if ('repeat' in fields) fields.startEpochDay = (row.repeat ?? 0) === fields.repeat ? row.startEpochDay ?? edit.today : edit.today
  Object.assign(row, fields)
  return row.id
})

/** {kind: 'reminder.delete', id}. */
registerEdit('reminder.delete', (doc, edit) => {
  remove(doc, 'reminders', edit.id)
  return edit.id
})

// ---- shops learned from banks' notices (ui/Notices.kt's ShopScreen) ----

/**
 * {kind: 'shop.save', id, changed}: what the shop's page changes, as it changes it. A name (trimmed);
 * a category, which is then its only one (Shop.under); the account on the other side, which makes it
 * a transfer, or none, an expense or income again; its tags; Counted in the budget; Record by itself,
 * which turned off by hand isn't offered again.
 */
registerEdit('shop.save', (doc, edit, ctx) => {
  const w = ctx.wallet()
  const shop = rowOf(rows(doc, 'shops'), edit.id)
  const c = edit.changed
  if ('name' in c) shop.name = nameOf(c.name)
  if ('categoryId' in c) {
    if (c.categoryId !== null && !w.categoryById.has(c.categoryId)) throw new EditProblem('gone')
    shop.recent = c.categoryId === null ? '' : String(c.categoryId)
  }
  if ('otherAccountId' in c) {
    if (c.otherAccountId !== null && !w.accountById.has(c.otherAccountId)) throw new EditProblem('gone')
    shop.type = c.otherAccountId === null ? (shop.out === false ? INCOME : EXPENSE) : TRANSFER
    shop.otherAccountId = c.otherAccountId
  }
  if ('tagIds' in c) shop.tagIds = [...new Set(c.tagIds)].filter(id => w.tagById.has(id)).join(',')
  if ('inBudget' in c) shop.inBudget = !!c.inBudget
  if ('byItself' in c) {
    shop.byItself = !!c.byItself
    shop.declined = !c.byItself
  }
  return shop.id
})

/** {kind: 'shop.delete', id}: the shop forgotten; its bills stay. */
registerEdit('shop.delete', (doc, edit) => {
  remove(doc, 'shops', edit.id)
  return edit.id
})
