// Accounts, ledgers, categories, tags and checklists: every edit checked against the phone's rules
// (Snapshot.correction and changeCurrency, Repository's deletes, the editors' sort places), and the
// Net Assets line's scale as ui/Charts.kt draws it.

process.env.TZ = 'Asia/Tokyo' // a zone with no summer time, so the expected moments are plain sums

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { applyEdit, EditProblem, PROBLEMS } from '../lib/doc.js'
import { accountColours, amountIn, billCount, canDeleteLedger, categoryInUse, categoryLists, changeCurrency, checklistOf, compact, correction, fixedAmountsIn, labelEvery, ledgerDeleteText, ledgerFigures, moved, picksLook, presetGroups, scaleSpan, scaleTop, tagBills } from '../lib/manage.js'
import { convert, moneyFormat } from '../lib/money.js'
import { dayOf } from '../lib/periods.js'
import { ACCOUNT_PRESETS, TAG_COLORS } from '../lib/seed.js'
import { CREDIT, SAVINGS, totals, Wallet } from '../lib/wallet.js'
import { at, isNewId, OFFSET, richDoc, sampleDoc } from './sample.mjs'

const TODAY = dayOf(2026, 12, 16)
const TOKYO = 9 * 3600
const NOW = at(TODAY, 15 * 60) // this afternoon, on the made-up phone's clock

const fresh = () => JSON.parse(JSON.stringify(sampleDoc(TODAY)))
const rich = () => JSON.parse(JSON.stringify(richDoc(TODAY)))
const run = (doc, edit, now = NOW) => applyEdit(doc, edit, now)
const refused = (doc, edit, code) => assert.throws(() => run(doc, edit), e => e instanceof EditProblem && e.code === code, code)

/** [after] equals [before] but for the tables named. */
function onlyChanged(before, after, keys) {
  for (const key of Object.keys(before)) if (!keys.includes(key)) assert.deepEqual(after[key], before[key], `${key} kept`)
  assert.deepEqual(Object.keys(after).filter(k => !keys.includes(k)), Object.keys(before).filter(k => !keys.includes(k)), 'no key added or lost')
}

const balanceOf = (doc, id) => {
  const w = new Wallet(doc)
  return w.balance(w.accountById.get(id))
}

// ---- corrections ----

test('a balance correction keeps the balance at its own moment, so later bills still count after it', () => {
  const before = fresh()
  // Next week's rent, already entered, on Everyday.
  before.bills.push({ ...before.bills[7], id: 14, atMillis: at(TODAY + 7, 9 * 60), amountCents: 50000, note: 'Rent ahead' })
  const w = new Wallet(before)
  const everyday = w.accountById.get(2)
  const current = w.balance(everyday)
  const wanted = current + 12345
  const later = -50000 // the rent ahead takes this off
  const c = correction(w, everyday, wanted, NOW)
  assert.deepEqual(c, { beforeCents: current - later, afterCents: wanted - later })
  const { doc, id } = run(before, { kind: 'adjustment.add', accountId: 2, wanted, at: NOW })
  assert.ok(isNewId(id))
  assert.deepEqual(doc.adjustments.at(-1), { id, accountId: 2, atMillis: NOW, beforeCents: current - later, afterCents: wanted - later, offsetSeconds: TOKYO })
  assert.equal(balanceOf(doc, 2), wanted, 'the balance reads what was typed')
  assert.equal(c.afterCents - c.beforeCents, wanted - current, 'the difference is the change typed')
  onlyChanged(before, doc, ['adjustments'])
})

test('a correction on an account in another currency is in its own currency, deposits after it counted', () => {
  const before = rich()
  // A deposit into the Holiday plan, out of Everyday, after the correction's moment.
  before.deposits.push({ id: 6, planId: 1, amountCents: 7000, atMillis: NOW + 3600_000, fromAccountId: 2 })
  const w = new Wallet(before)
  const dong = w.accountById.get(4)
  assert.equal(dong.currency, 'VND')
  const wanted = 250_000_000 // ₫2.500.000
  const { doc } = run(before, { kind: 'adjustment.add', accountId: 4, wanted, at: NOW })
  const added = doc.adjustments.at(-1)
  assert.deepEqual([added.accountId, added.beforeCents, added.afterCents], [4, w.balance(dong), wanted])
  assert.equal(balanceOf(doc, 4), wanted)
  // Everyday: the later deposit comes off after the correction too.
  const everyday = w.accountById.get(2)
  const c = correction(w, everyday, 100000, NOW)
  assert.equal(c.afterCents, 100000 + 7000)
  const { doc: doc2 } = run(before, { kind: 'adjustment.add', accountId: 2, wanted: 100000, at: NOW })
  assert.equal(balanceOf(doc2, 2), 100000)
})

test('a correction to the balance it already has changes nothing; one for a deleted account is refused', () => {
  const before = fresh()
  const current = balanceOf(before, 2)
  const { doc, id } = run(before, { kind: 'adjustment.add', accountId: 2, wanted: current, at: NOW })
  assert.equal(id, undefined)
  assert.deepEqual(doc, before)
  refused(before, { kind: 'adjustment.add', accountId: 99, wanted: 1, at: NOW }, 'gone')
  refused(before, { kind: 'adjustment.add', accountId: 2, wanted: 2 ** 60, at: NOW }, 'large')
})

test('a correction deleted takes the balance back to what it was without it', () => {
  const before = fresh()
  const { doc } = run(before, { kind: 'adjustment.delete', id: 1 })
  assert.deepEqual(doc.adjustments, [])
  const w = new Wallet(doc)
  const cash = w.accountById.get(1)
  assert.equal(w.balance(cash), cash.openingCents + w.bills.reduce((s, b) => s + w.effectOn(b, cash), 0))
  onlyChanged(before, doc, ['adjustments'])
  refused(doc, { kind: 'adjustment.delete', id: 1 }, 'gone')
})

// ---- accounts ----

test('a new account opens at its balance, last, with every field the phone writes', () => {
  const before = fresh()
  const { doc, id } = run(before, { kind: 'account.save', name: '  Travel card ', accountKind: SAVINGS, icon: '💳', color: 0xff7c83fd, currency: 'USD', note: ' euro trip ', includeInTotal: false, balance: 52050, corrected: true, at: NOW })
  assert.ok(isNewId(id))
  const row = doc.accounts.at(-1)
  assert.deepEqual(row, { id, name: 'Travel card', kind: 0, icon: '💳', color: 0xff7c83fd, currency: 'USD', openingCents: 52050, note: 'euro trip', includeInTotal: false, archived: false, sort: 5 })
  assert.deepEqual(Object.keys(row), ['id', 'name', 'kind', 'icon', 'color', 'currency', 'openingCents', 'note', 'includeInTotal', 'archived', 'sort'])
  assert.equal(balanceOf(doc, id), 52050)
  onlyChanged(before, doc, ['accounts'])
  refused(before, { kind: 'account.save', name: ' ', balance: 0 }, 'name')
})

test('changing Current balance under Edit keeps a correction, as the phone does; the rest is just saved', () => {
  const before = fresh()
  const current = balanceOf(before, 2)
  const edit = { kind: 'account.save', id: 2, name: 'Everyday spending', accountKind: SAVINGS, icon: '💳', color: 0xff7c83fd, currency: 'AUD', note: 'Main', includeInTotal: true, balance: current - 2000, corrected: true, at: NOW }
  const { doc } = run(before, edit)
  assert.deepEqual(doc.accounts[1], { ...before.accounts[1], name: 'Everyday spending', note: 'Main' })
  assert.deepEqual(doc.adjustments.at(-1), { id: doc.adjustments.at(-1).id, accountId: 2, atMillis: NOW, beforeCents: current, afterCents: current - 2000, offsetSeconds: TOKYO })
  assert.ok(isNewId(doc.adjustments.at(-1).id))
  assert.equal(balanceOf(doc, 2), current - 2000)
  onlyChanged(before, doc, ['accounts', 'adjustments'])
  // The balance field left as it was: no correction, even if the phone changed the balance meanwhile.
  const { doc: plain } = run(before, { ...edit, balance: 1, corrected: false })
  assert.deepEqual(plain.adjustments, before.adjustments)
  // Typed again to what it already is: no correction either.
  const { doc: same } = run(before, { ...edit, balance: current, corrected: true })
  assert.deepEqual(same.adjustments, before.adjustments)
})

test('an account moved to another currency reads the balance typed there, its fixed amounts converted', () => {
  const before = fresh()
  // An expense in AUD on the dong wallet, its amount there fixed when saved, and one in USD.
  before.bills.push(
    { ...before.bills[10], id: 14, currency: 'AUD', rate: 1, amountCents: 2000, toAmountCents: 34_000_000 },
    { ...before.bills[10], id: 15, currency: 'USD', rate: 1.52, amountCents: 1000, toAmountCents: 25_850_000 })
  const w = new Wallet(before)
  const dong = w.accountById.get(4)
  const refixed = fixedAmountsIn(w, dong, 'USD')
  assert.deepEqual(refixed.map(b => [b.id, b.toAmountCents]).sort((a, b) => a[0] - b[0]), [[14, convert(34_000_000, 0.0000588 / 1.52)], [15, null]])
  const wanted = 6000
  const { doc } = run(before, { kind: 'account.save', id: 4, name: 'Dong wallet', accountKind: SAVINGS, icon: '🪙', color: 0xffffc107, currency: 'USD', note: '', includeInTotal: true, balance: wanted, corrected: false, at: NOW })
  const row = doc.accounts[3]
  assert.equal(row.currency, 'USD')
  assert.deepEqual([doc.bills.find(b => b.id === 14).toAmountCents, doc.bills.find(b => b.id === 15).toAmountCents], [convert(34_000_000, 0.0000588 / 1.52), null])
  assert.equal(balanceOf(doc, 4), wanted, 'no correction: the opening balance makes it read so')
  assert.deepEqual(doc.adjustments, before.adjustments)
  const change = changeCurrency(w, dong, 'USD', wanted, NOW)
  assert.equal(row.openingCents, change.account.openingCents)
  onlyChanged(before, doc, ['accounts', 'bills'])
})

test('an account with corrections moved to another currency has them converted, and one more when needed', () => {
  const before = fresh()
  const w = new Wallet(before)
  const cash = w.accountById.get(1)
  const factor = 1 / 1.52
  // The balance the conversion alone gives: no correction needed.
  const kept = changeCurrency(w, cash, 'USD', 0, NOW)
  const after = new Wallet(before).withOnly({ adjustments: kept.adjustments })
  const converted = after.balance(kept.account)
  const { doc } = run(before, { kind: 'account.save', id: 1, name: 'Cash', accountKind: SAVINGS, icon: '💵', color: 0xff4caf50, currency: 'USD', note: '', includeInTotal: true, balance: converted, corrected: false, at: NOW })
  assert.deepEqual(doc.adjustments, [{ ...before.adjustments[0], beforeCents: convert(20000, factor), afterCents: convert(18000, factor) }])
  assert.equal(doc.accounts[0].openingCents, convert(15000, factor))
  assert.equal(balanceOf(doc, 1), converted)
  // Another figure typed: a correction now makes it read that.
  const { doc: more } = run(before, { kind: 'account.save', id: 1, name: 'Cash', accountKind: SAVINGS, icon: '💵', color: 0xff4caf50, currency: 'USD', note: '', includeInTotal: true, balance: 9000, corrected: true, at: NOW })
  assert.equal(more.adjustments.length, 2)
  assert.ok(isNewId(more.adjustments[1].id))
  assert.deepEqual(more.adjustments[1], { id: more.adjustments[1].id, accountId: 1, atMillis: NOW, ...correction(after, kept.account, 9000, NOW), offsetSeconds: TOKYO })
  assert.equal(balanceOf(more, 1), 9000)
})

test('archiving moves an account out of the totals and back', () => {
  const before = fresh()
  const { doc } = run(before, { kind: 'account.archive', id: 2, archived: true })
  assert.deepEqual(doc.accounts[1], { ...before.accounts[1], archived: true })
  const w = new Wallet(doc)
  assert.deepEqual(w.accountGroups().map(([t, l]) => [t, l.map(a => a.id)]), [['Savings Account', [1, 4]], ['Credit Account', [3]], ['Archived', [2, 5]]])
  assert.equal(w.netAssets().net, new Wallet(before).netAssets().net - new Wallet(before).balance(w.accountById.get(2)))
  assert.deepEqual(run(doc, { kind: 'account.archive', id: 2, archived: false }).doc, before)
  onlyChanged(before, doc, ['accounts'])
})

test('a deleted account leaves its bills, unlinked, and takes its corrections', () => {
  const before = fresh()
  before.adjustments.push({ id: 2, accountId: 2, atMillis: NOW - 1000, beforeCents: 1, afterCents: 2, offsetSeconds: OFFSET })
  const { doc } = run(before, { kind: 'account.delete', id: 1 })
  assert.deepEqual(doc.accounts.map(a => a.id), [2, 3, 4, 5])
  assert.deepEqual(doc.adjustments.map(a => a.id), [2])
  for (const b of before.bills) {
    const now = doc.bills.find(x => x.id === b.id)
    assert.deepEqual(now, { ...b, accountId: b.accountId === 1 ? null : b.accountId, toAccountId: b.toAccountId === 1 ? null : b.toAccountId })
  }
  // The transfer into Cash still leaves Everyday as it did.
  assert.equal(doc.bills.find(b => b.id === 9).toAccountId, null)
  assert.equal(balanceOf(doc, 2), balanceOf(before, 2) - 2 + 2)
  onlyChanged(before, doc, ['accounts', 'bills', 'adjustments'])
  refused(doc, { kind: 'account.delete', id: 1 }, 'gone')
})

test('accounts dragged within a group take the places 0, 1, 2 and the others keep theirs', () => {
  const before = fresh()
  const { doc } = run(before, { kind: 'account.reorder', ids: [4, 1, 2] })
  assert.deepEqual(doc.accounts.map(a => [a.id, a.sort]), [[1, 1], [2, 2], [3, 2], [4, 0], [5, 4]])
  assert.deepEqual(new Wallet(doc).accountGroups()[0][1].map(a => a.id), [4, 1, 2])
  onlyChanged(before, doc, ['accounts'])
  refused(before, { kind: 'account.reorder', ids: ['1'] }, 'kind')
})

// ---- ledgers ----

test('a ledger is made last and changed in place', () => {
  const before = fresh()
  const { doc, id } = run(before, { kind: 'ledger.save', name: ' Home ', cover: 2, currency: 'VND' })
  assert.ok(isNewId(id))
  assert.deepEqual(doc.ledgers.at(-1), { id, name: 'Home', cover: 2, currency: 'VND', sort: 2, archived: false })
  const { doc: changed } = run(doc, { kind: 'ledger.save', id, name: 'House', cover: 5, currency: 'AUD' })
  assert.deepEqual(changed.ledgers.at(-1), { id, name: 'House', cover: 5, currency: 'AUD', sort: 2, archived: false })
  onlyChanged(before, changed, ['ledgers'])
  refused(before, { kind: 'ledger.save', name: '' }, 'name')
})

test('a deleted ledger takes its bills, their tags and its recurring items; the last one stays', () => {
  const before = rich()
  before.bills.find(b => b.id === 12).ledgerId = 2
  before.recurring[1].ledgerId = 2
  before.settings = JSON.stringify({ ...JSON.parse(before.settings), homeLedger: 2 })
  const w = new Wallet(before)
  assert.equal(canDeleteLedger(w, 2), true)
  assert.equal(ledgerDeleteText(w, 2), 'All 1 bills in this ledger, and the recurring item that records into it, will be deleted too. This cannot be undone.')
  const { doc } = run(before, { kind: 'ledger.delete', id: 2 })
  assert.deepEqual(doc.ledgers.map(l => l.id), [1])
  assert.equal(doc.bills.find(b => b.id === 12), undefined)
  assert.deepEqual(doc.bills, before.bills.filter(b => b.id !== 12))
  assert.deepEqual(doc.billTags, before.billTags.filter(t => t.billId !== 12))
  assert.deepEqual(doc.recurring.map(r => r.id), [1])
  // The settings stay as they were: homeLedger, which older phones wrote, is no one's to keep up now
  // (docs/default-ledger.md), and Home goes to the default ledger by itself.
  assert.equal(doc.settings, before.settings)
  assert.equal(JSON.parse(doc.settings).homeLedger, 2)
  onlyChanged(before, doc, ['ledgers', 'bills', 'billTags', 'recurring'])
  // The last ledger.
  assert.equal(canDeleteLedger(new Wallet(doc), 1), false)
  refused(doc, { kind: 'ledger.delete', id: 1 }, 'lastLedger')
  assert.equal(PROBLEMS.lastLedger, "The last ledger can't be deleted")
  refused(doc, { kind: 'ledger.delete', id: 2 }, 'gone')
})

test("a ledger's figures are its bills' in the base currency, and ledgers reorder", () => {
  const doc = fresh()
  const w = new Wallet(doc)
  const f = ledgerFigures(w, 1)
  const t = totals(w.bills)
  assert.deepEqual([f.expense, f.income, f.balance, f.count], [t.expense, t.income, t.income - t.expense, 13])
  assert.deepEqual([ledgerFigures(w, 2).count, ledgerFigures(w, 2).balance], [0, 0])
  assert.equal(ledgerDeleteText(new Wallet(rich()), 1).startsWith('All '), true)
  const { doc: re } = run(doc, { kind: 'ledger.reorder', ids: [2, 1] })
  assert.deepEqual(new Wallet(re).ledgers.map(l => l.id), [2, 1])
})

// ---- categories ----

test('categories are made last, a subcategory with its parent type, and changed only in name and icon', () => {
  const before = fresh()
  const { doc, id } = run(before, { kind: 'category.save', type: 1, name: 'Interest', icon: '📈' })
  assert.ok(isNewId(id))
  assert.deepEqual(doc.categories.at(-1), { id, type: 1, name: 'Interest', icon: '📈', parentId: null, active: true, sort: 11 })
  const { doc: sub, id: subId } = run(before, { kind: 'category.save', type: 1, name: 'Bakery', icon: '🍰', parentId: 1 })
  assert.ok(subId > id)
  assert.deepEqual(sub.categories.at(-1), { id: subId, type: 0, name: 'Bakery', icon: '🍰', parentId: 1, active: true, sort: 11 })
  refused(before, { kind: 'category.save', name: 'Deeper', icon: '⭐', parentId: 2 }, 'kind')
  const { doc: changed } = run(before, { kind: 'category.save', id: 3, type: 1, name: 'Transport', icon: '🚇' })
  assert.deepEqual(changed.categories[2], { ...before.categories[2], name: 'Transport', icon: '🚇' })
  onlyChanged(before, changed, ['categories'])
  refused(before, { kind: 'category.save', type: 0, name: '  ', icon: '⭐' }, 'name')
})

test('the badge moves only the category itself between In use and Not used', () => {
  const before = fresh()
  const { doc } = run(before, { kind: 'category.active', id: 1, active: false })
  assert.deepEqual(doc.categories.map(c => c.active), before.categories.map(c => c.id !== 1 && c.active))
  assert.equal(doc.categories.find(c => c.id === 2).active, true, 'Coffee, under Food, keeps its own')
  const lists = categoryLists(new Wallet(doc), 0)
  assert.deepEqual([lists.inUse.map(c => c.id), lists.notUsed.map(c => c.id)], [[3, 4, 5, 7], [1, 8]])
  assert.deepEqual(run(doc, { kind: 'category.active', id: 1, active: true }).doc, before)
  const { doc: re } = run(before, { kind: 'category.reorder', ids: [7, 5, 4, 3, 1] })
  assert.deepEqual(categoryLists(new Wallet(re), 0).inUse.map(c => c.id), [7, 5, 4, 3, 1])
  assert.equal(re.categories.find(c => c.id === 8).sort, 5, 'Not used kept its place')
})

test('a category in use, or with a subcategory in use, cannot be deleted; one unused goes with its subcategories and budget', () => {
  const before = rich()
  const w = new Wallet(before)
  // Food has no bill of its own here but Coffee, under it, has.
  assert.equal(categoryInUse(w, w.categoryById.get(1)), true)
  refused(before, { kind: 'category.delete', id: 1 }, 'categoryInUse')
  // Bills: a recurring rule uses it.
  before.bills = before.bills.filter(b => b.categoryId !== 9)
  assert.equal(categoryInUse(new Wallet(before), w.categoryById.get(9)), true)
  refused(before, { kind: 'category.delete', id: 9 }, 'categoryInUse')
  // Gift with a subcategory of its own and a budget, used by nothing.
  before.categories.push({ id: 40, type: 0, name: 'Cards', icon: '✏️', parentId: 7, active: true, sort: 0 })
  before.budgets.push({ id: 3, categoryId: 7, amountCents: 5000 }, { id: 4, categoryId: 40, amountCents: 100 })
  const { doc } = run(before, { kind: 'category.delete', id: 7 })
  assert.deepEqual(doc.categories.map(c => c.id), before.categories.map(c => c.id).filter(id => id !== 7 && id !== 40))
  assert.deepEqual(doc.budgets.map(b => b.id), [1, 2, 4], 'its own budget only, as deleteCategoryBudget')
  onlyChanged(before, doc, ['categories', 'budgets'])
})

// ---- tags ----

test('tags are made last, changed, reordered and deleted off their bills', () => {
  const before = fresh()
  const { doc, id } = run(before, { kind: 'tag.save', name: ' Holiday ', color: TAG_COLORS[3] })
  assert.ok(isNewId(id))
  assert.deepEqual(doc.tags.at(-1), { id, name: 'Holiday', color: TAG_COLORS[3], sort: 2 })
  assert.deepEqual(Object.keys(doc.tags.at(-1)), ['id', 'name', 'color', 'sort'])
  const { doc: changed } = run(doc, { kind: 'tag.save', id: 1, name: 'Office', color: TAG_COLORS[0] })
  assert.deepEqual(changed.tags[0], { id: 1, name: 'Office', color: TAG_COLORS[0], sort: 0 })
  const { doc: re } = run(changed, { kind: 'tag.reorder', ids: [id, 2, 1] })
  assert.deepEqual(new Wallet(re).tags.map(t => t.id), [id, 2, 1])
  assert.equal(tagBills(new Wallet(before), 1), 1)
  const { doc: gone } = run(before, { kind: 'tag.delete', id: 1 })
  assert.deepEqual(gone.tags.map(t => t.id), [2])
  assert.deepEqual(gone.billTags, [{ billId: 12, tagId: 2 }])
  assert.deepEqual(gone.bills, before.bills, 'the bills stay')
  onlyChanged(before, gone, ['tags', 'billTags'])
})

// ---- checklists ----

test('checklists: lists made, renamed and deleted with their items', () => {
  const before = rich()
  const { doc, id } = run(before, { kind: 'checklist.save', name: ' Moving ' })
  assert.ok(isNewId(id))
  assert.deepEqual(doc.checklists.at(-1), { id, name: 'Moving', sort: 2 })
  const { doc: renamed } = run(doc, { kind: 'checklist.save', id: 1, name: 'Shopping' })
  assert.equal(renamed.checklists[0].name, 'Shopping')
  const { doc: gone } = run(before, { kind: 'checklist.delete', id: 1 })
  assert.deepEqual(gone.checklists.map(c => c.id), [2])
  assert.deepEqual(gone.checklistItems.map(i => i.id), [4, 5])
  onlyChanged(before, gone, ['checklists', 'checklistItems'])
  const { doc: re } = run(before, { kind: 'checklist.reorder', ids: [2, 1] })
  assert.deepEqual(new Wallet(re).checklists.map(c => c.id), [2, 1])
  refused(before, { kind: 'checklist.save', name: '' }, 'name')
})

test("checklists: items added after the list's others, changed, ticked, reordered and deleted", () => {
  const before = rich()
  const { doc, id } = run(before, { kind: 'checklistItem.save', checklistId: 2, text: ' Passport ' })
  assert.ok(isNewId(id))
  assert.deepEqual(doc.checklistItems.at(-1), { id, checklistId: 2, text: 'Passport', done: false, sort: 2 })
  refused(before, { kind: 'checklistItem.save', checklistId: 9, text: 'x' }, 'gone')
  refused(before, { kind: 'checklistItem.save', checklistId: 2, text: '  ' }, 'item')
  const { doc: edited } = run(doc, { kind: 'checklistItem.save', id, checklistId: 2, text: 'Passports' })
  assert.equal(edited.checklistItems.at(-1).text, 'Passports')
  const { doc: ticked } = run(edited, { kind: 'checklistItem.toggle', id, done: true })
  assert.equal(ticked.checklistItems.at(-1).done, true)
  assert.deepEqual(run(ticked, { kind: 'checklistItem.toggle', id, done: true }).doc, ticked, 'done twice is done')
  const w = new Wallet(ticked)
  assert.deepEqual(checklistOf(w, 2), { items: w.checklistItems.filter(i => i.checklistId === 2), done: 1, total: 3 })
  // Another list's item named in a reorder is left alone.
  const { doc: re } = run(ticked, { kind: 'checklist.reorderItems', checklistId: 2, ids: [id, 1, 4, 5] })
  assert.deepEqual(checklistOf(new Wallet(re), 2).items.map(i => i.id), [id, 4, 5])
  assert.equal(re.checklistItems.find(i => i.id === 1).sort, 0)
  const { doc: gone } = run(ticked, { kind: 'checklistItem.delete', id })
  assert.deepEqual(gone.checklistItems, before.checklistItems)
})

// ---- the pieces the pages read ----

test('the presets, colours and amounts Create account works with', () => {
  assert.deepEqual(presetGroups().map(([t, l]) => [t, l.map(p => p.name)]), [
    ['Savings Account', ['PayPal', 'Google Wallet', 'Amazon Pay', 'Cash', 'Apple Card', 'Bank Card', 'Other']],
    ['Credit Account', ['Apple Card', 'Debt', 'Credit Card', 'Other']]
  ])
  assert.deepEqual(ACCOUNT_PRESETS.filter(picksLook).map(p => [p.name, p.kind]), [['Bank Card', SAVINGS], ['Credit Card', CREDIT]])
  assert.equal(accountColours(0xff7c83fd, TAG_COLORS).length, 13)
  assert.equal(accountColours(TAG_COLORS[0], TAG_COLORS).length, 12)
  const dot = moneyFormat(0)
  const comma = moneyFormat(1)
  assert.equal(amountIn('', 'AUD', dot), 0)
  assert.equal(amountIn('1,234.50', 'AUD', dot), 123450)
  assert.equal(amountIn('1.234,5', 'AUD', comma), 123450)
  assert.equal(amountIn('-420', 'AUD', dot), -42000)
  assert.equal(amountIn('2.500', 'VND', dot), 250000, 'thousands in a currency without cents')
  assert.equal(amountIn('abc', 'AUD', dot), null)
  assert.equal(billCount(1), '1 bill')
  assert.deepEqual(moved([1, 2, 3, 4], 0, 2), [2, 3, 1, 4])
  assert.deepEqual(moved([1, 2, 3, 4], 3, 0), [4, 1, 2, 3])
})

test("the Net Assets line's scale and figures, as the phone's chart draws them", () => {
  assert.equal(scaleTop(0), 10000)
  assert.equal(scaleTop(1_000_000), 1_000_000)
  assert.equal(scaleTop(700_000), 800_000)
  assert.deepEqual(scaleSpan(1_000_000, 1_500_000), [1_000_000, 1_500_000, 250_000])
  // A flat line still gets a scale a tenth of its size.
  assert.deepEqual(scaleSpan(5_000_000, 5_000_000), [5_000_000, 5_250_000, 250_000])
  // Below zero too.
  assert.deepEqual(scaleSpan(-120_000, 80_000), [-200_000, 100_000, 100_000])
  assert.equal(compact(95_000), '950')
  assert.equal(compact(123_456), '1.2k')
  // 1.15 is a little under as a double, and BigDecimal(double) rounds what it is: 1.1.
  assert.equal(compact(115_000), '1.1k')
  assert.equal(compact(125_000), '1.3k')
  assert.equal(compact(-15_000_000), '-150k')
  assert.equal(compact(250_000_000), '2.5m')
  assert.equal(compact(300_000), '3k')
  assert.equal(compact(0), '0')
  assert.equal(labelEvery(12, 300), 2)
  assert.equal(labelEvery(12, 600), 1)
})
