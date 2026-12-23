// The bill editor's own rules, as the phone has them: templates (data/Templates.kt), the other bills'
// times on a day and the bill saved last (data/BillTimes.kt), the ≈ base estimate (data/BaseEstimate.kt),
// a transfer's swap across currencies (data/Snapshot.kt's swapped), note recommendations and the
// amount's size (ui/BillEdit.kt), the minute stops (ui/Pickers.kt's minuteStops and hourOf), and a
// photo's size and name (ui/BillEdit.kt's savePhoto, data/Repository.kt's PhotoFiles). Nothing here
// touches the page, so the tests run it as it is.

import { foldText } from './analysis.js'
import { centsText, convert, scaled, sumCents, wholeUnits } from './money.js'
import { TAG_COLORS } from './seed.js'
import { billDay, billMinutes, TRANSFER } from './wallet.js'

// ---- templates (data/Templates.kt) ------------------------------------------------------------

/** A stored template row with the phone's defaults for any key it lacks. */
export function templateRow(row) {
  return {
    id: row.id ?? 0,
    type: row.type,
    categoryId: row.categoryId ?? null,
    accountId: row.accountId ?? null,
    toAccountId: row.toAccountId ?? null,
    amountCents: row.amountCents,
    currency: row.currency,
    feeCents: row.feeCents ?? 0,
    note: row.note ?? '',
    inBudget: row.inBudget ?? true,
    tagIds: row.tagIds ?? '',
    sort: row.sort ?? 0,
    name: row.name ?? '',
    icon: row.icon ?? ''
  }
}

/**
 * BillTemplate.of: [bill] as the add page would save it, with [tagIds], as a template at [sort]. It
 * keeps what the page holds but the date and the photo, which are the new bill's own, and the ledger,
 * which is the page's. A transfer keeps its receiving account and fee and has no category; the
 * others neither of the first two.
 */
export function templateOf(bill, tagIds = [], sort = 0) {
  const transfer = bill.type === TRANSFER
  return {
    type: bill.type,
    categoryId: transfer ? null : bill.categoryId ?? null,
    accountId: bill.accountId ?? null,
    toAccountId: transfer ? bill.toAccountId ?? null : null,
    amountCents: bill.amountCents,
    currency: bill.currency,
    feeCents: transfer ? bill.feeCents ?? 0 : 0,
    note: String(bill.note ?? '').trim(),
    inBudget: bill.inBudget ?? true,
    tagIds: [...new Set(tagIds)].join(','),
    sort
  }
}

const SAME_KEYS = ['type', 'categoryId', 'accountId', 'toAccountId', 'amountCents', 'currency', 'feeCents', 'note', 'inBudget', 'tagIds']

/** BillTemplate.sameAs: whether two would fill the add page the same way, whatever they are called. Saving the same bill twice keeps one. */
export function sameTemplate(a, b) {
  const x = templateRow(a)
  const y = templateRow(b)
  return SAME_KEYS.every(k => x[k] === y[k])
}

/** BillTemplate.tags: the ids in its comma-separated text, as Recurring.tagIds is read. */
export const templateTags = t => String(templateRow(t).tagIds).split(',').map(s => s.trim()).filter(s => /^[+-]?\d+$/.test(s)).map(Number)

/**
 * Snapshot.fill: what [template] puts on the add page, checked against the wallet as it is now. A
 * category deleted since, or of another type or put away, an account deleted or archived, and a tag
 * deleted are left out; the page then keeps its own choice for those.
 */
export function fill(w, template) {
  const t = templateRow(template)
  const open = id => {
    const a = id === null ? null : w.accountById.get(id)
    return a && !a.archived ? a.id : null
  }
  const c = t.categoryId === null ? null : w.categoryById.get(t.categoryId)
  const category = c && c.type === t.type && c.active ? c : null
  return {
    type: t.type,
    categoryId: category?.id ?? null,
    accountId: open(t.accountId),
    toAccountId: t.type === TRANSFER ? open(t.toAccountId) : null,
    amount: centsText(t.amountCents),
    currency: t.currency,
    feeCents: t.type === TRANSFER ? t.feeCents : 0,
    note: t.note,
    inBudget: t.inBudget,
    tagIds: templateTags(t).filter(id => w.tagById.has(id))
  }
}

/** Snapshot.accountName: a person by name too, "Deleted" for one that is gone, null for none. */
export function accountName(w, id) {
  if (id === null || id === undefined) return null
  return w.accountOrPerson(id)?.name?.trim() ?? 'Deleted'
}

/** What a template is called: the name it was given, else its note, else the accounts of a transfer, else its category. */
export function templateLabel(w, t) {
  const given = String(t.name ?? '').trim()
  if (given) return given
  const note = String(t.note ?? '')
  if (note.trim()) return note.trim()
  if (t.type === TRANSFER) return `${accountName(w, t.accountId ?? null) ?? '?'} » ${accountName(w, t.toAccountId ?? null) ?? '?'}`
  return w.categoryLabel(t.categoryId ?? null)
}

/** Snapshot.templateIcon: the icon it was given, else a transfer's coin or its category's. */
export function templateIcon(w, t) {
  if (t.icon) return t.icon
  return t.type === TRANSFER ? '🪙' : w.categoryById.get(t.categoryId)?.icon ?? '⭐'
}

/**
 * Snapshot.named: [t] as its sheet saves it. A name or icon that is only what it would show anyway
 * isn't kept, so it goes on following the note and the category.
 */
export function named(w, t, name, iconText, amountCents) {
  const plain = { ...t, name: '', icon: '' }
  const text = String(name).trim()
  return { ...plain, name: text === templateLabel(w, plain) ? '' : text, icon: iconText === templateIcon(w, plain) ? '' : iconText, amountCents }
}

/** BillTimes.billLabel: what a bill is called on a time chip, by the same rule as a template. */
export const billLabel = (w, bill) => templateLabel(w, bill)

// ---- times (data/BillTimes.kt, ui/Pickers.kt) ---------------------------------------------------

/**
 * Snapshot.timesOn: the times of the bills already on [day] in ledger [ledgerId], to the minute, for
 * one receipt entered as a bill per category: entered last first (the highest id), each minute once,
 * at most [limit]. The bill being edited, [except], is left out, and so are those a recurring rule
 * recorded, whose time is the rule's and not a purchase's. [{minutes, label}].
 */
export function timesOn(w, day, ledgerId, except = 0, limit = 4) {
  const out = []
  const seen = new Set()
  const bills = w.bills.filter(b => b.ledgerId === ledgerId && b.id !== except && b.recurringId === null && billDay(b) === day).sort((a, b) => b.id - a.id)
  for (const b of bills) {
    const minutes = billMinutes(b)
    if (seen.has(minutes)) continue
    seen.add(minutes)
    out.push({ minutes, label: billLabel(w, b) })
    if (out.length >= limit) break
  }
  return out
}

/** How long after a bill is saved the next one is offered its time. */
export const SAME_TIME_WINDOW_MILLIS = 5 * 60_000

/**
 * LastEntry.sameTimeFor: the time of the bill saved last ([last], {day, minutes, savedMillis}) for a
 * new bill opened at [nowMillis] whose time is [page] ({day, minutes}): only within five minutes of
 * that save, as the next part of the same receipt, and only when the page doesn't have that minute
 * already. Null otherwise.
 */
export function sameTimeFor(last, page, nowMillis) {
  if (!last) return null
  const since = nowMillis - last.savedMillis
  if (since < 0 || since > SAME_TIME_WINDOW_MILLIS) return null
  if (last.day === page.day && last.minutes === page.minutes) return null
  return { day: last.day, minutes: last.minutes }
}

/**
 * The minutes the phone's minute wheel stops at: the quarters, and [kept], the minute the time already
 * has, in its place among them, so a bill at 12:41 keeps 41 unless it is moved.
 */
export const minuteStops = kept => [...new Set([0, 15, 30, 45, kept])].sort((a, b) => a - b)

/** The stop after (dir 1) or before (dir -1) [minute] among [stops], round past the hour as the wheel turns. */
export function stepMinute(minute, stops, dir) {
  if (dir > 0) return stops.find(s => s > minute) ?? stops[0]
  return [...stops].reverse().find(s => s < minute) ?? stops[stops.length - 1]
}

/** The hour of the day, 0 to 23, for [twelve] o'clock (1 to 12) in the morning or, with [pm], after noon. */
export const hourOf = (twelve, pm) => (twelve % 12) + (pm ? 12 : 0)

/**
 * Minutes into the day for the hour and minute typed, as 24-hour or, with [h24] false, 1 to 12 with
 * [pm]; null for a time that can't be.
 */
export function typedMinutes(hourText, minuteText, { h24 = true, pm = false } = {}) {
  if (!/^\d{1,2}$/.test(String(hourText).trim()) || !/^\d{1,2}$/.test(String(minuteText).trim())) return null
  const hour = Number(hourText)
  const minute = Number(minuteText)
  if (minute > 59) return null
  if (h24) return hour <= 23 ? hour * 60 + minute : null
  return hour >= 1 && hour <= 12 ? hourOf(hour, pm) * 60 + minute : null
}

// ---- the amount (data/BaseEstimate.kt, ui/BillEdit.kt) ----------------------------------------

/**
 * baseEstimate: what [amount], as typed in [currency], is in the base at [rate], the rate the bill
 * will be saved at: "≈ A$97.71" under ₫1.700.000. Null in the base currency, without a rate, or before
 * an amount above nothing is typed. A sum not finished yet is worked out as far as it goes.
 */
export function baseEstimate(amount, currency, base, rate) {
  if (currency === base || rate === null || rate === undefined) return null
  const cents = sumCents(amount) ?? sumCents(amount.replace(/[+\-×÷]+$/, ''))
  if (cents === null) return null
  return cents > 0 ? convert(cents, rate) : null
}

/** fittingSize: the largest whole size from [largest] down to [smallest] that [fits], or [smallest]. */
export function fittingSize(largest, smallest, fits) {
  for (let size = largest; size >= smallest; size--) if (fits(size)) return size
  return smallest
}

/**
 * The notes offered under the chips with Enable note recommendations on (BillEdit.kt): those of the
 * bills in [categoryId] of the ledgers in use, newest first, each once, three of them. Typing narrows them, as on the
 * phone (data/NoteSuggestions.kt): then any of the category's notes holding what is typed, in any case and with or
 * without accents, but not the very note typed.
 */
export function noteSuggestions(w, categoryId, typed = '', count = 3) {
  const notes = []
  for (const b of w.billsInUse) if (b.categoryId === categoryId && b.note !== '' && !notes.includes(b.note)) notes.push(b.note)
  const own = String(typed).normalize('NFC').trim()
  if (!own) return notes.slice(0, count)
  const words = foldText(own)
  return notes.filter(n => foldText(n).includes(words) && n.normalize('NFC').trim() !== own).slice(0, count)
}

// ---- a transfer swapped (Snapshot.swapped) ----------------------------------------------------

/** Money.roundedToUnits: cents to whole units, half away from zero, as cents again. */
export function roundedToUnits(cents) {
  const neg = cents < 0
  const a = Math.abs(cents)
  let q = Math.floor(a / 100)
  if (a % 100 >= 50) q++
  return (neg ? -q : q) * 100
}

/**
 * [bill], a transfer, with its two accounts swapped. A transfer is typed in its paying account's
 * currency and only what reaches the receiving account is fixed. So when the bill is in its paying
 * account's currency, or has no paying account yet, and the receiving account has another, the
 * currency moves with the accounts: the amount becomes what the receiving account got (as fixed, or
 * at today's rates), what was paid becomes the fixed amount, and the fee and the bill's value in the
 * base go across at that same exchange. Swapped back, it is the bill it was. Any other transfer has
 * just its accounts swapped.
 */
export function swapped(w, bill) {
  const from = w.accountOrPerson(bill.accountId)
  const to = w.accountOrPerson(bill.toAccountId)
  if (!to || to.currency === bill.currency || (from && from.currency !== bill.currency)) {
    const plain = { ...bill, accountId: bill.toAccountId, toAccountId: bill.accountId, toAmountCents: null }
    return { ...plain, toAmountCents: w.fixedAmount(plain) }
  }
  const units = cents => (wholeUnits(to.currency) ? roundedToUnits(cents) : cents)
  const paid = Math.max(bill.amountCents, 0)
  const amount = units(paid > 0 ? w.landed(bill, to) : 0)
  const across = cents => units(paid > 0 ? scaled(cents, amount, paid) : w.inAccountCurrency(bill, to, cents))
  return {
    ...bill,
    accountId: to.id,
    toAccountId: from?.id ?? null,
    currency: to.currency,
    amountCents: amount,
    feeCents: across(bill.feeCents),
    rate: to.currency === w.base ? 1 : amount > 0 ? (bill.rate * paid) / amount : w.rate(to.currency),
    toAmountCents: from && paid > 0 ? paid : null
  }
}

// ---- photos (BillEdit.kt's savePhoto, PhotoFiles) -----------------------------------------------

/** The longest side a bill's photo is kept at: receipts stay readable, backups a sensible size. */
export const PHOTO_LONG_EDGE = 1600

/** The size a picture of [width] by [height] is kept at: its longest side brought down to 1600, never up. */
export function photoSize(width, height) {
  const scale = Math.min(1, PHOTO_LONG_EDGE / Math.max(width, height, 1))
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

/** A version-4 UUID from 16 random [bytes], as java.util.UUID.randomUUID writes one. */
export function uuid4(bytes) {
  const b = [...bytes].slice(0, 16)
  b[6] = (b[6] & 0x0f) | 0x40
  b[8] = (b[8] & 0x3f) | 0x80
  const hex = b.map(x => x.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/** The file name a new photo takes, as the phone names its own: "<uuid>.jpg". */
export const photoFileName = (bytes = globalThis.crypto.getRandomValues(new Uint8Array(16))) => `${uuid4(bytes)}.jpg`

// ---- tags ---------------------------------------------------------------------------------------

/** The colour a tag made on the add page starts with: the first of the phone's twelve no tag has yet. */
export function newTagColour(tags) {
  const used = new Set(tags.map(t => Number(t.color) >>> 0))
  return TAG_COLORS.find(c => !used.has(c >>> 0)) ?? TAG_COLORS[tags.length % TAG_COLORS.length]
}
