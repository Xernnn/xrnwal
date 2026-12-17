// Each day's exchange rates in the copy (docs/next.md part 2), as the phone's data/Rates.kt writes
// them: the daily update, a rate typed by hand, and a currency given back to the server. See
// lib/edits.js for how a handler works; rate.save, rate.delete and the rest are in edits/settings.js.

import { EditProblem, handlerOf, putSettings, registerEdit, rows } from '../edits.js'
import { manualRates, updatedRates, withManual } from '../rates.js'

const positive = v => typeof v === 'number' && Number.isFinite(v) && v > 0

/**
 * {kind: 'rates.update', rates: {code: rate}, at}: the server's rates of the day put in the copy
 * (Rates.update), but for the currencies kept by hand, which stay as typed; ratesUpdatedAt becomes
 * [at], so the other device knows the day's update is done. Worked out on the copy as it stands, so a
 * rate typed meanwhile on the phone is kept. Returns how many rates changed.
 */
registerEdit('rates.update', (doc, edit, ctx) => {
  if (!edit.rates || typeof edit.rates !== 'object' || !Number.isSafeInteger(edit.at)) throw new EditProblem('rate')
  const manual = manualRates(ctx.wallet().settings)
  const { rows: next, changed } = updatedRates(rows(doc, 'rates'), edit.rates, manual)
  doc.rates = next
  putSettings(doc, { ratesUpdatedAt: edit.at })
  return changed.length
})

/**
 * {kind: 'rate.typed', code, rate}: a rate typed on the Currencies page, which rate.save keeps, and
 * [code] kept by hand from now on (ratesManual), so the daily update leaves it alone.
 */
registerEdit('rate.typed', (doc, edit, ctx) => {
  const code = handlerOf('rate.save')(doc, { kind: 'rate.save', code: edit.code, rate: edit.rate }, ctx)
  putSettings(doc, { ratesManual: withManual(ctx.wallet().settings.ratesManual, code, true) })
  return code
})

/**
 * {kind: 'rate.auto', code, rate?}: [code] follows the server again (out of ratesManual), with the
 * server's [rate] of today when the page has it (made, for a currency added at the rate the server
 * offered); without one it changes at the next update. ratesManual is written only when [code] was
 * in it, so a copy is never marked version 4 for nothing.
 */
registerEdit('rate.auto', (doc, edit, ctx) => {
  const code = String(edit.code ?? '')
  const settings = ctx.wallet().settings
  if (manualRates(settings).has(code)) putSettings(doc, { ratesManual: withManual(settings.ratesManual, code, false) })
  if (positive(edit.rate)) handlerOf('rate.save')(doc, { kind: 'rate.save', code, rate: edit.rate }, ctx)
  return code
})
