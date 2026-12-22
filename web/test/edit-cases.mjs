// One edit of every kind the page makes, on the made-up version 4 wallet (sample.mjs nextDoc): for the
// tests that check each kind goes to the server as changes and comes back the same copy.

import { snapshotOf } from '../lib/bulk.js'
import { keyOfRow, compareKeys } from '../lib/changes.js'
import { readBills, writeBills } from '../lib/csv.js'
import { templateOf } from '../lib/editor.js'
import { Wallet } from '../lib/wallet.js'
import { at, nextDoc, richDoc } from './sample.mjs'

/** The built-in kinds lib/doc.js does itself, beside those registered in lib/edits.js. */
export const BUILT_IN = ['add', 'update', 'delete', 'restore', 'batch']

/**
 * nextDoc(today) with rollover on, and every table in key order, as the phone writes it (richDoc adds a
 * category out of order, which a change to the table would put back in order).
 */
export function caseDoc(today) {
  const doc = nextDoc(today, { settings: { rolloverFrom: '2026-10' } })
  for (const [name, list] of Object.entries(doc)) {
    if (Array.isArray(list) && list.every(r => keyOfRow(name, r))) list.sort((a, b) => compareKeys(keyOfRow(name, a), keyOfRow(name, b)))
  }
  return doc
}

/**
 * [{name, kind, kinds, edit, whole}] for the wallet caseDoc(today) gives, each one edit that changes
 * it. A kind may come more than once (a split bill, a person's share); [kinds] are every kind it does;
 * [whole] marks an edit changes can't say, which goes as the whole copy.
 */
export function editCases(today) {
  const doc = caseDoc(today)
  const w = new Wallet(doc)
  const noon = at(today, 12 * 60)
  const bill = note => doc.bills.find(b => b.note === note)
  const person = name => doc.accounts.find(a => a.name === name).id
  const household = doc.categories.find(c => c.name === 'Household').id
  const charity = doc.categories.find(c => c.name === 'Charity').id
  const tax = doc.taxKinds.map(t => t.id)
  const holding = name => doc.holdings.find(x => x.name === name).id
  const groceries = bill('Groceries')
  const dinner = bill('Dinner')
  const lunch = bill('Lunch with team')
  const form = fields => ({ type: 0, categoryId: 1, accountId: 2, toAccountId: null, amountCents: 10000, currency: 'AUD', feeCents: 0, note: 'Made', ledgerId: 1, inBudget: true, photo: null, when: null, tagIds: [1], ...fields })
  const { id: _, generated, ...rule } = doc.recurring.find(r => r.id === 1)
  const plan = { type: 'FIXED', name: 'Car', icon: '🚗', targetCents: 600000, startCents: 600000, currency: 'AUD', startEpochDay: today, repeatKind: 'MONTHLY', repeatValue: 17, repetitions: 12, accountId: 6, fromAccountId: 2, note: '' }
  const earlier = caseDoc(today)
  earlier.bills = earlier.bills.filter(b => b.id !== lunch.id)
  earlier.billTags = earlier.billTags.filter(t => t.billId !== lunch.id)
  // The copy as it was before a bulk change: what its Undo puts back.
  const moved = caseDoc(today)
  moved.bills.find(b => b.id === lunch.id).note = 'Before'
  moved.billTags = moved.billTags.filter(t => t.billId !== lunch.id)
  const imported = readBills(writeBills(new Wallet(richDoc(today)), new Wallet(richDoc(today)).bills.slice(0, 3)), 'AUD').rows.map(r => ({ ...r, note: `${r.note} again`, amountCents: r.amountCents + 1 }))
  const cases = [
    ['a new bill', { kind: 'add', form: form(), at: noon }],
    ['a new split and shared bill', { kind: 'add', form: form({ parts: [[1, 4000], [household, 6000]], shares: [[person('Sam'), 2500]] }), at: noon }],
    ['a bill changed', { kind: 'update', id: lunch.id, changed: { amountCents: 1999, note: 'Lunch', tagIds: [2] } }],
    ['a split placed again', { kind: 'update', id: groceries.id, changed: { amountCents: 7000, parts: [[1, 5000], [household, 2000]] } }],
    ["a share changed", { kind: 'update', id: dinner.id, changed: { shares: [[person('Sam'), 4500]] } }],
    ['a bill deleted with its parts', { kind: 'delete', id: groceries.id }],
    ['a deleted bill put back', { kind: 'restore', row: { ...lunch, id: lunch.id + 1000 }, tagIds: [1, 2], parts: [], shares: [] }],
    ['two at once', { kind: 'batch', edits: [{ kind: 'update', id: lunch.id, changed: { note: 'One' } }, { kind: 'tag.save', name: 'Two', color: 0xff2196f3 }] }],
    ['budget.save', { kind: 'budget.save', categoryId: 3, amountCents: 8000 }],
    ['budget.delete', { kind: 'budget.delete', categoryId: 1 }],
    ['plan.save', { kind: 'plan.save', plan }],
    ['plan.payFrom', { kind: 'plan.payFrom', id: 1, fromAccountId: 1 }],
    ['plan.delete', { kind: 'plan.delete', id: 1 }],
    ['deposit.add', { kind: 'deposit.add', planId: 1, amountCents: 25000, atMillis: noon }],
    ['deposit.delete', { kind: 'deposit.delete', id: 2 }],
    ['deposit.restore', { kind: 'deposit.restore', row: { ...doc.deposits[0], id: 99 } }],
    ['recurring.save', { kind: 'recurring.save', id: 1, rule: { ...rule, amountCents: 4900 }, at: noon }],
    ['recurring.delete', { kind: 'recurring.delete', id: 2 }],
    ['bill.again', { kind: 'bill.again', id: dinner.id, at: noon }],
    ['template.save', { kind: 'template.save', template: templateOf(bill('Rent'), [], 0) }],
    ['a template named', { kind: 'template.save', template: { ...doc.templates[0], name: 'Morning cup', icon: '☕', amountCents: 0 } }],
    ['template.reorder', { kind: 'template.reorder', ids: doc.templates.map(t => t.id).reverse() }],
    ['template.delete', { kind: 'template.delete', id: 1 }],
    ['template.restore', { kind: 'template.restore', row: { ...doc.templates[0], id: 9, note: 'Tea', amountCents: 520 } }],
    ['bill.basis', { kind: 'batch', edits: [{ kind: 'update', id: lunch.id, changed: { currency: 'USD' } }, { kind: 'bill.basis', id: lunch.id, basis: { type: 0, currency: 'USD', rate: 1.6, accountId: 2, toAccountId: null, amountCents: 1450, toAmountCents: null } }] }],
    ['view.save', { kind: 'view.save', name: 'Trips', spec: '{}' }],
    ['view.delete', { kind: 'view.delete', id: doc.views[0].id }],
    ['view.restore', { kind: 'view.restore', row: { ...doc.views[0], id: doc.views[0].id + 1 } }],
    ['view.reorder', { kind: 'batch', edits: [{ kind: 'view.save', name: 'Second', spec: '{}' }, { kind: 'view.reorder', ids: [doc.views[0].id] }] }],
    ['bills.bulk', { kind: 'bills.bulk', ids: [lunch.id, dinner.id], change: { addTags: [2], removeTags: [1], taxId: doc.taxKinds[0].id } }],
    ['bills.restore', { kind: 'bills.restore', snapshot: snapshotOf(moved, [lunch.id, groceries.id]), gone: [groceries.id] }],
    ['bills.merge', { kind: 'bills.merge', keep: lunch.id, drop: bill('Noodles').id }],
    ['account.save', { kind: 'account.save', id: 1, name: 'Wallet', icon: '👛', color: 0xff4caf50, currency: 'AUD', balance: 12345, corrected: true, note: 'Pocket', includeInTotal: true, at: noon }],
    ['account.archive', { kind: 'account.archive', id: 2, archived: true }],
    ['account.delete', { kind: 'account.delete', id: 1 }],
    ['account.reorder', { kind: 'account.reorder', ids: [4, 1, 2] }],
    ['adjustment.add', { kind: 'adjustment.add', accountId: 2, wanted: w.balance(w.accountById.get(2)) + 12345, at: noon }],
    ['adjustment.delete', { kind: 'adjustment.delete', id: 1 }],
    ['ledger.save', { kind: 'ledger.save', name: 'Side', currency: 'AUD', cover: 2 }],
    ['ledger.delete', { kind: 'ledger.delete', id: 2 }],
    ['ledger.reorder', { kind: 'ledger.reorder', ids: [2, 1] }],
    // Archive makes the copy version 5 (docs/archived.md); Unarchive leaves the field false.
    ['ledger.archive', { kind: 'ledger.archive', id: 2, archived: true }],
    ['a ledger archived and unarchived', { kind: 'batch', edits: [{ kind: 'ledger.archive', id: 2, archived: true }, { kind: 'ledger.archive', id: 2, archived: false }] }],
    ['category.save', { kind: 'category.save', name: 'Medical', icon: '💊', type: 0 }],
    ['category.active', { kind: 'category.active', id: 5, active: false }],
    ['category.reorder', { kind: 'category.reorder', ids: [7, 5, 4, 3, 1] }],
    ['category.delete', { kind: 'category.delete', id: 8 }],
    ['tag.save', { kind: 'tag.save', name: 'Tax', color: 0xff2196f3 }],
    ['tag.delete', { kind: 'tag.delete', id: 1 }],
    ['tag.reorder', { kind: 'tag.reorder', ids: [2, 1] }],
    ['checklist.save', { kind: 'checklist.save', name: 'Moving' }],
    ['checklist.delete', { kind: 'checklist.delete', id: 1 }],
    ['checklist.reorder', { kind: 'checklist.reorder', ids: [2, 1] }],
    ['checklistItem.save', { kind: 'checklistItem.save', checklistId: 2, text: 'Passport' }],
    ['checklistItem.toggle', { kind: 'checklistItem.toggle', id: 1, done: true }],
    ['checklistItem.delete', { kind: 'checklistItem.delete', id: 3 }],
    ['checklist.reorderItems', { kind: 'checklist.reorderItems', checklistId: 1, ids: [3, 2, 1] }],
    ['settings', { kind: 'settings', changed: { nickname: 'Alex', cardStyle: 3 } }],
    ['a setting taken out', { kind: 'settings', changed: { rolloverFrom: undefined } }],
    ['rate.save', { kind: 'rate.save', code: 'EUR', rate: 1.65 }],
    ['rate.delete', { kind: 'rate.delete', code: 'USD' }],
    ['rate.reorder', { kind: 'rate.reorder', codes: ['VND', 'USD'] }],
    ['base.change', { kind: 'base.change', code: 'USD' }],
    ['import.rows', { kind: 'import.rows', rows: imported }],
    ['copy.restore', { kind: 'copy.restore', doc: earlier }],
    ['reminder.save', { kind: 'reminder.save', name: 'Morning', minuteOfDay: 480, repeat: 1, title: 'Morning', body: 'Coffee?', today }],
    ['reminder.delete', { kind: 'reminder.delete', id: 1 }],
    ['shop.save', { kind: 'shop.save', id: 1, changed: { name: 'The Corner', categoryId: 3 } }],
    ['shop.delete', { kind: 'shop.delete', id: 1 }],
    ['person.save', { kind: 'person.save', name: 'Jo' }],
    ['person.archive', { kind: 'person.archive', id: person('Riley'), archived: true }],
    ['person.delete', { kind: 'person.delete', id: person('Sam') }],
    ['taxKind.save', { kind: 'taxKind.save', name: 'Rental' }],
    ['taxKind.reorder', { kind: 'taxKind.reorder', ids: [tax[2], tax[0], tax[1]] }],
    // Its bills and category lose the label, written null: changes say that.
    ['taxKind.delete', { kind: 'taxKind.delete', id: tax[2] }],
    ['category.tax', { kind: 'category.tax', id: 3, taxId: tax[0] }],
    ['category.tax taken off', { kind: 'category.tax', id: charity, taxId: null }],
    ["a bill's tax label taken off", { kind: 'update', id: bill('Online course').id, changed: { taxId: null } }],
    ['subscription.decide', { kind: 'subscription.decide', subscription: { key: 'flat white', name: 'Flat white', categoryId: 2, cadence: 'WEEKLY' }, status: 0 }],
    ['subscription.undecide', { kind: 'subscription.undecide', key: 'music' }],
    ['subscription.recurring', { kind: 'subscription.recurring', subscription: { key: 'music', name: 'Music', categoryId: 9, cadence: 'MONTHLY' }, rule: { ...rule, categoryId: 9, amountCents: 1299, note: 'Music', startEpochDay: today + 5, repeatValue: 5, times: 0 } }],
    ['holding.save', { kind: 'holding.save', holding: { name: 'Bank shares', kind: 0, symbol: 'cba.ax', currency: 'AUD', includeInTotal: true, note: '' } }],
    ['a valued holding made with its value', { kind: 'holding.save', holding: { name: 'Boat', kind: 4, symbol: '', currency: 'AUD', includeInTotal: true, note: '' }, value: { epochDay: today, valueCents: 900000 } }],
    ['holding.archive', { kind: 'holding.archive', id: holding('Watch'), archived: true }],
    ['holding.reorder', { kind: 'holding.reorder', ids: [holding('Car'), holding('Index fund')] }],
    ['holding.delete', { kind: 'holding.delete', id: holding('Index fund') }],
    ['lot.save', { kind: 'lot.save', holdingId: holding('Index fund'), sale: false, epochDay: today - 1, units: '2.5', cents: 25000, accountId: 2, at: noon }],
    // Each day's exchange rates (lib/edits/rates.js): the update leaves VND, kept by hand, as it is.
    ['rates.update', { kind: 'rates.update', rates: { USD: 1.49, VND: 0.00007 }, at: noon }],
    ['rate.typed', { kind: 'rate.typed', code: 'USD', rate: 1.6 }],
    ['rate.auto', { kind: 'rate.auto', code: 'VND', rate: 0.000061 }],
    ['a bill at its own rate', { kind: 'update', id: bill('Pho').id, changed: { rate: 0.0000601 } }],
    ['lot.delete', { kind: 'lot.delete', id: doc.lots[0].id }],
    ['valuation.save', { kind: 'valuation.save', holdingId: holding('Car'), epochDay: today, valueCents: 1500000 }],
    ['valuation.delete', { kind: 'valuation.delete', holdingId: holding('Car'), epochDay: doc.valuations.find(v => v.holdingId === holding('Car')).epochDay }]
  ]
  return cases.map(([name, edit, { whole = false } = {}]) => ({ name, kind: edit.kind, edit, kinds: kindsIn(edit), whole }))
}

const kindsIn = edit => (edit.kind === 'batch' ? ['batch', ...edit.edits.flatMap(kindsIn)] : [edit.kind])
