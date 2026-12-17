// New rows never take an id something in the wallet still names. The phone leaves a deleted row's id
// where it was (a deleted account's savings plans, rules, templates and shops keep it, and read it as
// gone) and its own counter never gives an id out twice; a new row with that id would bring all of
// it back to life on itself.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { applyEdit } from '../lib/doc.js'
import { freshId, ID_EPOCH, ID_FLOOR, idMaker, newId } from '../lib/edits.js'
import { dayOf } from '../lib/periods.js'
import { due } from '../lib/schedule.js'
import { Wallet } from '../lib/wallet.js'
import { increasing, isNewId, richDoc, sampleDoc } from './sample.mjs'

const TODAY = dayOf(2026, 12, 17)
const NOW = Date.UTC(2026, 11, 17, 3, 0)
const run = (doc, edit) => applyEdit(doc, edit, NOW)

test("a new account never takes a deleted one's id while plans, rules or deposits still name it", () => {
  const doc = richDoc(TODAY)
  // Savings (6) receives the Holiday plan and Everyday (2) pays its deposits and the phone plan.
  const { doc: gone } = run(doc, { kind: 'account.delete', id: 6 })
  assert.ok(gone.plans.some(p => p.accountId === 6), 'the plan still names it, as on the phone')
  const { doc: after, id } = run(gone, { kind: 'account.save', name: 'Travel', balance: 0, currency: 'AUD', at: NOW })
  assert.notEqual(id, 6)
  const w = new Wallet(after)
  assert.equal(w.balance(w.accountById.get(id)), 0, 'no deposits of the old account land in it')
})

test('a rule left without its account stays paused when a new account is made', () => {
  const doc = richDoc(TODAY)
  const { doc: gone } = run(doc, { kind: 'account.delete', id: 2 })
  const { doc: after, id } = run(gone, { kind: 'account.save', name: 'Everyday 2', balance: 0, currency: 'AUD', at: NOW })
  assert.notEqual(id, 2)
  const w = new Wallet(after)
  const rule = { ...w.ruleById.get(1), generated: 0 }
  assert.deepEqual(due(rule, { day: TODAY, minutes: 600 }, new Set(w.ledgerById.keys()), new Set(w.accountById.keys())), [])
})

test('a new category or tag never takes the id a rule still names', () => {
  const doc = richDoc(TODAY)
  // The newest tag, Family (2), on the phone plan's rule; the newest category, Bills (9), is the rule's own.
  doc.recurring[0].tagIds = '2'
  doc.billTags = doc.billTags.filter(t => t.tagId !== 2)
  const tags = run(run(doc, { kind: 'tag.delete', id: 2 }).doc, { kind: 'tag.save', name: 'Tax', color: 0xff2196f3 })
  assert.notEqual(tags.id, 2)
  const d = structuredClone(doc)
  d.bills = d.bills.filter(b => b.categoryId !== 9)
  d.categories = d.categories.filter(c => c.id !== 9)
  const cat = run(d, { kind: 'category.save', name: 'Medical', icon: '💊', type: 0 })
  assert.notEqual(cat.id, 9)
  assert.equal(new Wallet(cat.doc).ruleById.get(1).categoryId, 9, 'the rule still names the gone one')
})

test('an id still named is never given again, even one from a clock running ahead', () => {
  const doc = sampleDoc(TODAY)
  const top = Math.max(...doc.tags.map(t => t.id))
  doc.tags = doc.tags.filter(t => t.id !== top)
  doc.billTags = doc.billTags.filter(t => t.tagId !== top)
  const id = freshId(doc, 'tags')
  assert.ok(isNewId(id) && id > top)
  // Made by a device whose clock runs a year ahead, and named only by a bill tag: the next is past it.
  const ahead = (Date.now() + 365 * 86400000 - ID_EPOCH) * 128
  assert.ok(freshId({ ...doc, bills: [], billTags: [{ billId: ahead, tagId: 1 }] }, 'bills') > ahead)
  // The rows of copy version 4 name rows too.
  const named = { ...doc, billParts: [{ billId: 1, categoryId: ahead + 5, amountCents: 1 }] }
  assert.ok(freshId(named, 'categories') > ahead + 5)
  assert.ok(freshId({ ...doc, billShares: [{ billId: 1, accountId: ahead + 9, amountCents: 1 }] }, 'accounts') > ahead + 9)
  assert.ok(freshId({ ...doc, lots: [{ id: 1, holdingId: ahead + 2, epochDay: 0, units: '1', cents: 1 }] }, 'holdings') > ahead + 2)
  assert.ok(freshId({ ...doc, subscriptions: [{ id: 1, key: 'k', name: 'n', recurringId: ahead + 3, cadence: 'MONTHLY', status: 0 }] }, 'recurring') > ahead + 3)
  // And every new id after them is past them too.
  assert.ok(newId() > ahead + 9)
})

test('an id is the milliseconds since 2026 times 128 plus a random 0 to 127', () => {
  assert.equal(ID_EPOCH, Date.parse('2026-01-01T00:00:00Z'))
  const day = 86400000
  assert.equal(idMaker(() => ID_EPOCH + day, () => 5 / 128).next(), day * 128 + 5)
  assert.equal(idMaker(() => NOW, () => 0.999).next(), (NOW - ID_EPOCH) * 128 + 127)
  // As the phone's Ids: the same rule gives the same number for the same moment and random part.
  assert.equal(idMaker(() => Date.parse('2026-12-17T03:00:00Z'), () => 77 / 128).next(), (Date.parse('2026-12-17T03:00:00Z') - ID_EPOCH) * 128 + 77)
})

test('ids are unique and keep their order, within one millisecond and when the clock goes back', () => {
  let now = NOW
  let r = 127 / 128
  const ids = idMaker(() => now, () => r)
  const first = ids.next()
  r = 0
  assert.equal(ids.next(), first + 1, 'the same millisecond with a smaller random part: one past the last')
  now -= 60000
  r = 0.5
  assert.equal(ids.next(), first + 2, 'a clock set back gives no id given before')
  now += 3600000
  r = 3 / 128
  assert.equal(ids.next(), (now - ID_EPOCH) * 128 + 3)
  const many = Array.from({ length: 10000 }, () => ids.next())
  assert.equal(new Set(many).size, many.length)
  assert.ok(increasing(many))
  const real = idMaker()
  const made = Array.from({ length: 5000 }, () => real.next())
  assert.equal(new Set(made).size, made.length)
  assert.ok(increasing(made))
})

test('a century of ids stays below 2^49, which JavaScript and the phone both keep exactly', () => {
  const id = idMaker(() => Date.parse('2126-01-01T00:00:00Z'), () => 0.999).next()
  assert.ok(id < 2 ** 49)
  assert.ok(Number.isSafeInteger(id))
})

test('no id ever meets one the phone counted up to before, even with a clock before 2026', () => {
  const wrong = idMaker(() => Date.parse('2001-01-01T00:00:00Z'), () => 0.1)
  const made = Array.from({ length: 1000 }, () => wrong.next())
  assert.ok(made.every(id => id >= ID_FLOOR))
  assert.equal(new Set(made).size, made.length)
  assert.ok(ID_FLOOR > 4_000_000_000)
  assert.ok(isNewId(newId()))
})

test('every new row of every table the page makes takes a new id', () => {
  const doc = richDoc(TODAY)
  const before = new Set(Object.values(doc).filter(Array.isArray).flatMap(list => list.map(r => r?.id)).filter(Number.isInteger))
  const edits = [
    { kind: 'account.save', name: 'Travel', balance: 0, currency: 'AUD', at: NOW },
    { kind: 'category.save', name: 'Medical', icon: '💊', type: 0 },
    { kind: 'tag.save', name: 'Tax', color: 0xff2196f3 },
    { kind: 'ledger.save', name: 'Side', currency: 'AUD', cover: 0 },
    { kind: 'checklist.save', name: 'Packing' },
    { kind: 'reminder.save', name: 'Morning', today: TODAY },
    { kind: 'add', at: NOW, form: { type: 0, categoryId: 1, accountId: 1, toAccountId: null, amountCents: 100, currency: 'AUD', feeCents: 0, note: '', ledgerId: 1, inBudget: true, when: null, tagIds: [] } }
  ]
  const made = edits.map(e => run(doc, e).id)
  assert.ok(made.every(isNewId), JSON.stringify(made))
  assert.ok(made.every(id => !before.has(id)))
  assert.ok(increasing(made))
})
