// Holdings, their lots and their values (docs/next.md part 6), as the phone's Repository and
// ui/Holdings.kt save them. A lot bought or sold through an account saves its transfer with it in the
// same edit (lib/holdings.js, lotBillFields). See lib/edits.js for how a handler works.

import { billRow } from '../bills.js'
import { addProblems, byId, EditProblem, freshId, nameOf, nextSort, registerEdit, remove, removeWhere, reorder, rowOf, rows, safeCents } from '../edits.js'
import { cleanSymbol, lotBillFields, parseUnits, priced, unitsText, validSymbol } from '../holdings.js'
import { browserMillis, browserOffset, localDay, localMinutes } from '../periods.js'
import { ALL_LEDGERS, billOf } from '../wallet.js'

addProblems({
  'holding.symbol': 'Please enter a symbol',
  'holding.kind': "That can't be changed now",
  'holding.units': 'Please enter the units',
  'holding.day': 'Please choose a date',
  'holding.value': 'Please enter the value'
})

const isDay = v => Number.isSafeInteger(v) && v > -719162 && v < 2932897 // within the calendar (Entities.kt's CALENDAR)
const text = v => String(v ?? '').trim()

/** Bill [id] and the rows that hang on it, as the phone's Repository.deleteBillNow takes them. */
function deleteBill(doc, id) {
  remove(doc, 'bills', id)
  removeWhere(doc, 'billTags', r => r.billId === id)
  removeWhere(doc, 'billParts', r => r.billId === id)
  removeWhere(doc, 'billShares', r => r.billId === id)
}

// ---- holdings (HoldingEditScreen, HoldingDetailScreen's menu) ----

/**
 * {kind: 'holding.save', id?, holding: {name, kind, symbol, currency, includeInTotal, note}, value?:
 * {epochDay, valueCents}}: a holding made (last in its list) or changed. A priced one needs a symbol,
 * kept in capitals; a valued one keeps none. A holding with lots stays priced and one with values
 * stays valued, as what it holds means nothing as the other. A new valued one can come with its first
 * value.
 */
registerEdit('holding.save', (doc, edit) => {
  const h = edit.holding ?? {}
  const kind = h.kind
  if (!Number.isInteger(kind) || kind < 0 || kind > 5) throw new EditProblem('kind')
  const symbol = priced(kind) ? cleanSymbol(h.symbol) : ''
  if (priced(kind) && !validSymbol(symbol)) throw new EditProblem('holding.symbol')
  if (typeof h.currency !== 'string' || !/^[A-Z]{3}$/.test(h.currency)) throw new EditProblem('kind')
  const fields = {
    name: nameOf(h.name),
    kind,
    symbol,
    currency: h.currency,
    includeInTotal: h.includeInTotal !== false,
    note: text(h.note)
  }
  if (edit.id !== undefined && edit.id !== null) {
    const row = rowOf(rows(doc, 'holdings'), edit.id)
    const hasLots = rows(doc, 'lots').some(l => l.holdingId === row.id)
    const hasValues = rows(doc, 'valuations').some(v => v.holdingId === row.id)
    if ((hasLots && !priced(kind)) || (hasValues && priced(kind))) throw new EditProblem('holding.kind')
    Object.assign(row, fields)
    return row.id
  }
  // As the phone writes a holding: the id first, then its fields in the entity's order.
  const list = rows(doc, 'holdings')
  const id = freshId(doc, 'holdings')
  const { name, symbol: sym, currency, includeInTotal, note } = fields
  list.push({ id, name, kind, symbol: sym, currency, includeInTotal, archived: false, sort: nextSort(list), note })
  byId(list)
  if (edit.value && !priced(kind)) putValue(doc, id, edit.value.epochDay, edit.value.valueCents)
  return id
})

/** {kind: 'holding.archive', id, archived}. */
registerEdit('holding.archive', (doc, edit) => {
  const row = rowOf(rows(doc, 'holdings'), edit.id)
  row.archived = !!edit.archived
  return row.id
})

/** {kind: 'holding.reorder', ids}: the holdings in their new order. */
registerEdit('holding.reorder', (doc, edit) => {
  if (!Array.isArray(edit.ids) || !edit.ids.every(Number.isSafeInteger)) throw new EditProblem('kind')
  reorder(rows(doc, 'holdings'), edit.ids)
})

/** {kind: 'holding.delete', id}: the holding, its lots with the transfers they recorded, and its values (Repository.deleteHolding). */
registerEdit('holding.delete', (doc, edit) => {
  rowOf(rows(doc, 'holdings'), edit.id)
  for (const lot of rows(doc, 'lots').filter(l => l.holdingId === edit.id)) {
    if (lot.billId !== null && lot.billId !== undefined) deleteBill(doc, lot.billId)
  }
  removeWhere(doc, 'lots', l => l.holdingId === edit.id)
  removeWhere(doc, 'valuations', v => v.holdingId === edit.id)
  remove(doc, 'holdings', edit.id)
  return edit.id
})

// ---- lots (LotEditScreen; Repository.saveLot and deleteLot) ----

/**
 * The ledger a lot's new bill goes in, as a new bill starts (docs/default-ledger.md): [shown], the
 * ledger Home shows, while it is one in use, else the default ledger.
 */
function ledgerFor(wallet, shown) {
  const id = wallet.newBillLedger(shown ?? ALL_LEDGERS)
  if (!wallet.ledgerInUse(id)) throw new EditProblem('ledger')
  return id
}

/**
 * {kind: 'lot.save', id?, holdingId, sale, epochDay, units, cents, accountId, at, rate?, shown?}: units bought (or
 * sold, with [sale]) on [epochDay], [units] the text typed (above 0, at most 10 places) and [cents]
 * what they cost or made, in the holding's currency (0 or more). With [accountId], the money moves
 * through that account in the same step: a transfer out of it to no account for a purchase, into it
 * from none for a sale, kept in step with the lot (its amount, day, account and side) and named by the
 * lot's billId. With none, or nothing paid, the lot's bill, if it had one, goes. A new bill is dated at
 * [at]'s time of day, in the ledger Home shows ([shown]) or else the default ledger.
 */
registerEdit('lot.save', (doc, edit, ctx) => {
  const holding = rowOf(rows(doc, 'holdings'), edit.holdingId)
  if (!priced(holding.kind)) throw new EditProblem('holding.kind')
  if (!isDay(edit.epochDay)) throw new EditProblem('holding.day')
  const typed = parseUnits(edit.units)
  if (!typed) throw new EditProblem('holding.units')
  const cents = safeCents(edit.cents)
  if (cents < 0) throw new EditProblem('amount')
  const sale = !!edit.sale
  const lotFields = {
    holdingId: holding.id,
    epochDay: edit.epochDay,
    units: (sale ? '-' : '') + unitsText(typed),
    cents: sale ? -cents : cents
  }
  const lots = rows(doc, 'lots')
  const existing = edit.id !== undefined && edit.id !== null ? rowOf(lots, edit.id) : null
  const wallet = ctx.wallet()
  const accountId = edit.accountId ?? null
  if (accountId !== null && !wallet.accountById.has(accountId)) throw new EditProblem('gone')
  const bills = rows(doc, 'bills')
  const had = existing?.billId ?? null
  const beforeRow = had === null ? null : bills.find(b => b.id === had) ?? null
  const before = beforeRow ? billOf(beforeRow) : null
  let billId = null
  // [rate]: the bill's rate as the page worked it out (the lot day's: web/rates.js lotRate), so a replay gives the same.
  const rate = typeof edit.rate === 'number' && Number.isFinite(edit.rate) && edit.rate > 0 ? edit.rate : null
  const fields = accountId === null ? null : lotBillFields(wallet, lotFields, holding, accountId, ledgerFor(wallet, edit.shown), 0, before, rate)
  if (fields) {
    if (before) {
      // The bill it had, moved to the lot's day at its own time of day when the day changed.
      const sameDay = localDay(before.atMillis, before.offsetSeconds) === edit.epochDay
      const atMillis = sameDay ? before.atMillis : browserMillis(edit.epochDay, localMinutes(before.atMillis, before.offsetSeconds))
      const row = { ...beforeRow, ...fields, atMillis, offsetSeconds: sameDay ? before.offsetSeconds : browserOffset(atMillis) }
      row.toAmountCents = wallet.fixedAmount(billOf(row), before)
      if (!Number.isSafeInteger(row.amountCents)) throw new EditProblem('large')
      Object.assign(beforeRow, row)
      billId = had
    } else {
      const at = edit.at ?? ctx.now
      const atMillis = browserMillis(edit.epochDay, localMinutes(at, browserOffset(at)))
      billId = freshId(doc, 'bills')
      const row = billRow(wallet, { ...fields, atMillis }, billId)
      if (row.toAmountCents !== null && !Number.isSafeInteger(row.toAmountCents)) throw new EditProblem('large')
      bills.push(row)
      byId(bills)
    }
  }
  if (had !== null && had !== billId) deleteBill(doc, had)
  if (existing) {
    Object.assign(existing, lotFields, { billId })
    return existing.id
  }
  const id = freshId(doc, 'lots')
  lots.push({ id, ...lotFields, billId })
  byId(lots)
  return id
})

/** {kind: 'lot.delete', id}: the lot and the transfer it recorded. */
registerEdit('lot.delete', (doc, edit) => {
  const lot = rowOf(rows(doc, 'lots'), edit.id)
  if (lot.billId !== null && lot.billId !== undefined) deleteBill(doc, lot.billId)
  remove(doc, 'lots', edit.id)
  return edit.id
})

// ---- values (ValueEditScreen; Repository.saveValuation and deleteValuation) ----

/** A holding's value on a day, in place of any it had that day, the list in holding then day order. */
function putValue(doc, holdingId, epochDay, valueCents) {
  if (!isDay(epochDay)) throw new EditProblem('holding.day')
  if (!Number.isSafeInteger(valueCents)) throw new EditProblem('holding.value')
  const list = rows(doc, 'valuations').filter(v => !(v.holdingId === holdingId && v.epochDay === epochDay))
  list.push({ holdingId, epochDay, valueCents })
  list.sort((a, b) => a.holdingId - b.holdingId || a.epochDay - b.epochDay)
  doc.valuations = list
}

/**
 * {kind: 'valuation.save', holdingId, epochDay, valueCents, was?}: a valued holding's value from
 * [epochDay]; [was], the day of the value being changed, is taken off when the day moved.
 */
registerEdit('valuation.save', (doc, edit) => {
  const holding = rowOf(rows(doc, 'holdings'), edit.holdingId)
  if (priced(holding.kind)) throw new EditProblem('holding.kind')
  if (edit.was !== undefined && edit.was !== null && edit.was !== edit.epochDay) {
    removeWhere(doc, 'valuations', v => v.holdingId === holding.id && v.epochDay === edit.was)
  }
  putValue(doc, holding.id, edit.epochDay, edit.valueCents)
  return holding.id
})

/** {kind: 'valuation.delete', holdingId, epochDay}. */
registerEdit('valuation.delete', (doc, edit) => {
  const list = rows(doc, 'valuations')
  if (!list.some(v => v.holdingId === edit.holdingId && v.epochDay === edit.epochDay)) throw new EditProblem('gone')
  removeWhere(doc, 'valuations', v => v.holdingId === edit.holdingId && v.epochDay === edit.epochDay)
  return edit.holdingId
})
