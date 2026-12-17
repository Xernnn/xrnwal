// New rows never take an id something in the wallet still names. The phone leaves a deleted row's id
// where it was (a deleted account's savings plans, rules, templates and shops keep it, and read it as
// gone) and its own counter never gives an id out twice; a new row with that id would bring all of
// it back to life on itself.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { applyEdit } from '../lib/doc.js'
import { freshId } from '../lib/edits.js'
import { dayOf } from '../lib/periods.js'
import { due } from '../lib/schedule.js'
import { Wallet } from '../lib/wallet.js'
import { richDoc, sampleDoc } from './sample.mjs'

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

test('an id that nothing names any more may be given again, as the largest plus one', () => {
  const doc = sampleDoc(TODAY)
  const top = Math.max(...doc.tags.map(t => t.id))
  doc.tags = doc.tags.filter(t => t.id !== top)
  doc.billTags = doc.billTags.filter(t => t.tagId !== top)
  assert.equal(freshId(doc, 'tags'), top)
  assert.equal(freshId({ ...doc, bills: [] , billTags: [{ billId: 400, tagId: 1 }] }, 'bills'), 401)
})
