// How one bill counts towards your own spending or income by category, and towards what people owe:
// the rule of docs/cases/allocation.json, which the phone, this page and xrnhub all run against the
// same cases. A bill may be shared out over categories (billParts) and with people (billShares, a
// person being an account of kind 2); without either it is one part of its own category, all yours.
// Pure: the grid on the laptop's Analysis page sums with it, and so will every other sum by category.

import { EXPENSE, INCOME } from './wallet.js'

/** An account of this kind is a person: what they owe you, or you owe them. */
export const PERSON = 2

/** round(cents * rate), half away from zero, as the shared rule converts (and Math.round would not for -0.5). */
export function toBase(cents, rate) {
  const v = cents * rate
  return v < 0 ? -Math.round(-v) : Math.round(v)
}

const floorDiv = (a, b) => {
  const q = a / b
  return a % b !== 0n && (a < 0n) !== (b < 0n) ? q - 1n : q
}

/**
 * [bill] ({type, amountCents, rate, categoryId, accountId}) with its [parts] ([[categoryId, cents]])
 * and [shares] ([[personAccountId, cents]]), as it counts: {byCategory, people, own, ownBase}.
 *
 * - Only expenses and incomes count; a transfer gives nothing.
 * - No parts is one part, the bill's own category with the whole amount; so are parts that can't be
 *   trusted (trustedParts): the totals stay right where the split can't be.
 * - Shares count only on an expense paid from one of your own accounts: own = amount - shares, in
 *   the bill's currency; ownBase = round(own * rate), once.
 * - ownBase is shared out over the parts in proportion: each takes floor(ownBase * part / amount),
 *   and the cents left go one each to the parts with the largest remainders (a tie: the larger part,
 *   then the lower categoryId). byCategory is in categoryId order (null, uncategorised, first), with
 *   parts of 0 left out.
 * - people: + round(share * rate) for each share; - round(amount * rate) to the person the bill was
 *   paid from, when [isPerson] says its account is one. In account id order.
 */
export function allocate(bill, parts = [], shares = [], isPerson = () => false) {
  const none = { byCategory: [], people: [], own: 0, ownBase: 0 }
  if (bill.type !== EXPENSE && bill.type !== INCOME) return none
  const amount = bill.amountCents
  const rate = bill.rate ?? 1
  const paidByPerson = bill.accountId !== null && bill.accountId !== undefined && isPerson(bill.accountId)
  const counted = bill.type === EXPENSE && !paidByPerson ? shares.filter(([, cents]) => cents !== 0) : []
  const own = amount - counted.reduce((s, [, cents]) => s + cents, 0)
  const ownBase = toBase(own, rate)

  const list = trustedParts(parts, amount) ?? [[bill.categoryId ?? null, amount]]
  let byCategory
  if (amount === 0) {
    byCategory = list.map(([id]) => [id, 0])
  } else {
    const total = BigInt(ownBase)
    const whole = BigInt(amount)
    const shared = list.map(([id, cents], i) => {
      const n = total * BigInt(cents)
      const take = floorDiv(n, whole)
      return { id, cents, i, take, rest: n - take * whole }
    })
    let left = total - shared.reduce((s, p) => s + p.take, 0n)
    const order = [...shared].sort((a, b) => (b.rest > a.rest ? 1 : b.rest < a.rest ? -1 : 0) || b.cents - a.cents || lowerId(a.id, b.id))
    for (const p of order) {
      if (left <= 0n) break
      p.take += 1n
      left -= 1n
    }
    byCategory = shared.map(p => [p.id, Number(p.take)])
  }
  byCategory = byCategory.filter(([, cents]) => cents !== 0).sort((a, b) => lowerId(a[0], b[0]))

  const people = new Map()
  const add = (id, cents) => people.set(id, (people.get(id) ?? 0) + cents)
  for (const [id, cents] of counted) add(id, toBase(cents, rate))
  if (paidByPerson) add(bill.accountId, -toBase(amount, rate))
  return { byCategory, people: [...people].sort((a, b) => a[0] - b[0]), own, ownBase }
}

/**
 * [parts] with the same category merged, or null when they can't be trusted to share out [amount]: none
 * at all, a part that isn't a whole number of cents or is below 0, parts that don't add up to the bill,
 * or a bill of nothing or less. The bill then counts whole in its own category, as xrnhub's
 * allocation.py counts a copy damaged on the way, so the totals stay right where the split can't be.
 */
function trustedParts(parts, amount) {
  if (!parts.length || !(amount > 0)) return null
  const merged = new Map()
  let sum = 0
  for (const [id, cents] of parts) {
    if (!Number.isSafeInteger(cents) || cents < 0) return null
    const key = id ?? null
    merged.set(key, (merged.get(key) ?? 0) + cents)
    sum += cents
  }
  return sum === amount ? [...merged] : null
}

/** null (no category) before every id, then ids in order. */
function lowerId(a, b) {
  if (a === b) return 0
  if (a === null || a === undefined) return -1
  if (b === null || b === undefined) return 1
  return a - b
}

/**
 * The parts and shares of every bill in [doc] (copy version 4's billParts and billShares; an older
 * copy has none), and which accounts are people: what allocate needs, looked up by bill.
 */
export function allocationIndex(doc) {
  const parts = new Map()
  const shares = new Map()
  const push = (map, id, entry) => {
    if (!map.has(id)) map.set(id, [])
    map.get(id).push(entry)
  }
  for (const p of Array.isArray(doc?.billParts) ? doc.billParts : []) push(parts, p.billId, [p.categoryId ?? null, p.amountCents])
  for (const s of Array.isArray(doc?.billShares) ? doc.billShares : []) push(shares, s.billId, [s.accountId, s.amountCents])
  const persons = new Set((Array.isArray(doc?.accounts) ? doc.accounts : []).filter(a => a.kind === PERSON).map(a => a.id))
  const isPerson = id => persons.has(id)
  const cache = new Map()
  return {
    persons,
    isPerson,
    partsOf: id => parts.get(id) ?? [],
    sharesOf: id => shares.get(id) ?? [],
    hasParts: id => parts.has(id),
    hasShares: id => shares.has(id),
    /** allocate() for [bill], worked out once per bill. */
    of(bill) {
      let a = cache.get(bill.id)
      if (!a) {
        a = allocate(bill, parts.get(bill.id) ?? [], shares.get(bill.id) ?? [], isPerson)
        cache.set(bill.id, a)
      }
      return a
    }
  }
}
