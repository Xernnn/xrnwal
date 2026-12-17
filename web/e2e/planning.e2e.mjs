// The Budget, Savings Plan and Recurring Transactions pages in headless Chromium against the real
// server on a throwaway folder, with the made-up wallet: making, changing and deleting one of each
// with the mouse and the keyboard, a deposit that asks for the account it comes out of, and the
// question a rule that starts in the past asks, checking the page and the copy stored after each.
//
//     node --test web/e2e/planning.e2e.mjs

import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { monthKey } from '../lib/planning.js'
import { monthOf } from '../lib/periods.js'
import { Wallet } from '../lib/wallet.js'
import { richDoc } from '../test/sample.mjs'
import { LOGIN, USER, startServer } from '../test/support.mjs'
import { launch } from './cdp.mjs'

// The made-up phone and the browser both at +10:00, with no summer time.
const ZONE = 'Pacific/Guam'
const OFFSET = 10 * 3600
const today = Math.floor((Date.now() + OFFSET * 1000) / 86400000)

let server
let browser
let page

before(async () => {
  server = await startServer()
  browser = await launch()
  await server.phonePut(richDoc(today))
  page = await browser.newPage()
  await page.zone(ZONE)
  await page.goto(server.base)
  await page.waitFor('document.querySelector("form.signin")', 'sign-in')
  await page.click('input[name=username]')
  await page.type(USER)
  await page.click('input[name=password]')
  await page.type(LOGIN)
  await page.press('Enter')
  await page.waitFor('document.querySelectorAll(".bill-row").length > 3', 'Home')
})

after(async () => {
  await browser?.close()
  await server?.stop()
})

const stored = () => server.stored().data
const text = selector => page.eval(`[...document.querySelectorAll(${JSON.stringify(selector)})].map(e => e.textContent)`)
const has = selector => page.eval(`!!document.querySelector(${JSON.stringify(selector)})`)
const visit = async (hash, selector) => {
  await page.eval(`location.hash = ${JSON.stringify(hash)}`)
  await page.waitFor(`document.querySelector(${JSON.stringify(selector)})`, hash)
}
/** Waits until the stored copy passes [check]. */
async function storedUntil(check, what) {
  const until = Date.now() + 10_000
  for (;;) {
    const doc = stored()
    if (check(doc)) return page.drawn().then(() => doc)
    if (Date.now() > until) throw new Error(`timed out waiting for the server's copy: ${what}`)
    await new Promise(r => setTimeout(r, 50))
  }
}
/** Clicks the first [selector] whose text includes [words], with the mouse. */
async function clickText(selector, words) {
  const found = await page.eval(`(() => {
    document.querySelectorAll('[data-e2e]').forEach(e => e.removeAttribute('data-e2e'))
    const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find(e => e.textContent.includes(${JSON.stringify(words)}))
    if (el) el.dataset.e2e = 'pick'
    return !!el
  })()`)
  assert.ok(found, `no ${selector} with ${words}`)
  await page.click('[data-e2e="pick"]')
}
/** Waits for [name] and the frame after it opens, when it puts the caret in its field. */
async function sheetOpen(name) {
  await page.waitFor(`document.querySelector(${JSON.stringify(name)})`, name)
  await page.eval('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))')
}
const sheetsClosed = () => page.waitFor('!document.querySelector(".sheet-veil")', 'the sheet to close')
const overall = doc => doc.budgets.find(b => b.categoryId === null)
const settingsOf = doc => JSON.parse(doc.settings)

test('Budget: the monthly amount is changed where it is shown, and Rollover goes off and on', async () => {
  await visit('#/budget', '.pl-month')
  const w = new Wallet(stored())
  const s = w.overall(monthOf(today, w.rules), today)
  assert.equal((await text('.budget-card .budget-value'))[0], w.plain(s.setCents))
  await page.click('.pl-budget-edit')
  await sheetOpen('.pl-amount-sheet')
  await page.type('2500.5')
  await page.press('Enter')
  let doc = await storedUntil(d => overall(d).amountCents === 250050, 'the monthly budget')
  await page.waitFor(`document.querySelector(".budget-card .budget-value").textContent === ${JSON.stringify(new Wallet(doc).plain(250050))}`, 'the new figure')

  // b opens it too; an empty field saves none, as the phone does.
  await page.press('b')
  await sheetOpen('.pl-amount-sheet')
  await page.press('Backspace')
  await page.press('Enter')
  doc = await storedUntil(d => overall(d).amountCents === 0, 'no monthly budget')
  await page.press('b')
  await sheetOpen('.pl-amount-sheet')
  await page.type('2000')
  await page.press('Enter')
  await storedUntil(d => overall(d).amountCents === 200000, 'the budget back')

  assert.equal(settingsOf(stored()).rolloverFrom, undefined)
  await page.click('.pl-row[data-row="rollover"] .switch')
  doc = await storedUntil(d => settingsOf(d).rolloverFrom !== undefined, 'Rollover on')
  assert.equal(settingsOf(doc).rolloverFrom, monthKey(monthOf(today, new Wallet(doc).rules)))
  await page.waitFor('document.querySelector(".pl-row[data-row=from]")', 'From')
  await page.click('.pl-row[data-row="rollover"] .switch')
  doc = await storedUntil(d => !('rolloverFrom' in settingsOf(d)), 'Rollover off')
  assert.equal(await has('.pl-row[data-row=from]'), false)
  assert.deepEqual(page.errors, [])
})

test('Budget: a category budget is added with N, changed, deleted from its menu, and Undo brings it back', async () => {
  await visit('#/budget', '.pl-month')
  await page.press('n')
  await sheetOpen('.choice-list')
  // Food has one already: only the others are offered.
  assert.deepEqual(await text('.choice-label'), ['Trans', 'Rent', 'Gaming', 'Gift', 'Bills'].filter(n => new Wallet(stored()).categories.some(c => c.name === n && c.type === 0 && c.parentId === null)))
  await clickText('.choice', 'Trans')
  await sheetOpen('.pl-amount-sheet')
  assert.equal(await page.eval('document.querySelector(".pl-amount-sheet .sheet-title").textContent'), 'Trans budget')
  await page.type('60')
  await page.press('Enter')
  let doc = await storedUntil(d => d.budgets.some(b => b.categoryId === 3), 'the Trans budget')
  assert.equal(doc.budgets.find(b => b.categoryId === 3).amountCents, 6000)
  await page.waitFor('document.querySelector(".pl-cb[data-budget=\\"3\\"]")', 'its card')

  await page.click('.pl-cb[data-budget="3"]')
  await sheetOpen('.pl-amount-sheet')
  await page.type('75')
  await page.press('Enter')
  doc = await storedUntil(d => d.budgets.find(b => b.categoryId === 3)?.amountCents === 7500, 'the changed amount')
  assert.equal(doc.budgets.filter(b => b.categoryId === 3).length, 1, 'changed in place')

  await page.click('.pl-cb[data-budget="3"]', { button: 'right' })
  await page.waitFor('document.querySelector(".menu")', 'its menu')
  await clickText('.menu-item', 'Delete')
  await storedUntil(d => !d.budgets.some(b => b.categoryId === 3), 'deleted')
  await page.waitFor('!document.querySelector(".pl-cb[data-budget=\\"3\\"]")', 'the card gone')
  await page.click('.toast-action')
  doc = await storedUntil(d => d.budgets.some(b => b.categoryId === 3), 'Undo')
  assert.equal(doc.budgets.find(b => b.categoryId === 3).amountCents, 7500)
  assert.deepEqual(page.errors, [])
})

test('Budget: switched off, the page says so and Home hides its card; switched on again', async () => {
  await visit('#/budget', '.pl-month')
  await page.click('.page-head .switch')
  await storedUntil(d => settingsOf(d).budgetEnabled === false, 'Budget off')
  await page.waitFor('document.querySelector(".pl-budget .empty") && !document.querySelector(".pl-month")', 'Budget is off')
  assert.match(await page.eval('document.querySelector(".pl-budget").textContent'), /Budget is off/)
  await visit('#/', '.summary')
  assert.equal(await has('.budget-link'), false)
  await visit('#/budget', '.page-head .switch')
  await page.click('.page-head .switch')
  await storedUntil(d => settingsOf(d).budgetEnabled === true, 'Budget on')
  await page.waitFor('document.querySelector(".pl-month")', 'the month')
  await visit('#/', '.summary')
  await page.waitFor('document.querySelector(".summary .budget-link")', "Home's budget card")
  assert.deepEqual(page.errors, [])
})

let planId
let depositId

test('Savings: a Flexible plan into an account is made with N; its first deposit asks where the money comes from', async () => {
  await visit('#/savings', '.pl-plan')
  await page.press('n')
  await page.waitFor('document.querySelector(".pl-editor[data-editor=savings]")', 'the editor')
  await clickText('.pl-tabs .segment', 'Flexible')
  await page.click('.pl-name')
  await page.type('Rainy day')
  await page.click('.pl-amount-input')
  await page.type('500')
  await page.click('.pl-row[data-row="receive"]')
  await sheetOpen('.pl-account-sheet')
  await page.click('.pl-account[data-account="6"]')
  await sheetsClosed()
  await page.click('.pl-name')
  await page.press('Enter')
  const doc = await storedUntil(d => d.plans.some(p => p.name === 'Rainy day'), 'the new plan')
  const plan = doc.plans.find(p => p.name === 'Rainy day')
  planId = plan.id
  assert.equal(plan.type, 'FLEXIBLE')
  assert.equal(plan.targetCents, 50000)
  assert.equal(plan.accountId, 6)
  assert.equal(plan.fromAccountId, null)
  await page.waitFor(`location.hash === "#/savings" && !!document.querySelector('.pl-plan[data-plan="${planId}"]')`, 'its card')

  await page.click(`.pl-plan[data-plan="${planId}"]`)
  await page.waitFor('document.querySelector(".pl-progress")', 'its page')
  const balance = d => { const w = new Wallet(d); return w.balance(w.accountById.get(2)) }
  const everyday = balance(stored())
  await page.press('d')
  await sheetOpen('.pl-deposit-sheet')
  await page.type('120')
  await page.press('Enter')
  // Into Savings with nothing to pay from: the account is asked for, never Savings itself.
  await sheetOpen('.pl-account-sheet')
  assert.equal(await has('.pl-account[data-account="6"]'), false)
  assert.equal(await has('.pl-account[data-account="none"]'), false)
  await page.click('.pl-account[data-account="2"]')
  const after = await storedUntil(d => d.deposits.some(x => x.planId === planId), 'the deposit')
  const deposit = after.deposits.find(x => x.planId === planId)
  depositId = deposit.id
  assert.equal(deposit.amountCents, 12000)
  assert.equal(deposit.fromAccountId, 2)
  assert.equal(after.plans.find(p => p.id === planId).fromAccountId, 2)
  assert.equal(balance(after), everyday - 12000)
  const w = new Wallet(after)
  await page.waitFor(`[...document.querySelectorAll(".pl-progress .budget-value")].map(e => e.textContent).join("|") === ${JSON.stringify([w.money(50000), w.money(12000), w.money(38000)].join('|'))}`, 'Target, Saved and Left')
  assert.equal((await text('.pl-row[data-row="paying"] .pl-row-value'))[0], 'Everyday')

  // The next asks nothing: it comes out of Everyday too.
  await page.press('d')
  await sheetOpen('.pl-deposit-sheet')
  await page.type('30')
  await page.press('Enter')
  await sheetsClosed()
  const third = await storedUntil(d => d.deposits.filter(x => x.planId === planId).length === 2, 'the second deposit')
  assert.deepEqual(third.deposits.filter(x => x.planId === planId).map(x => x.fromAccountId), [2, 2])
  await page.waitFor('document.querySelectorAll(".pl-deposit").length === 2', 'both deposits')
  assert.deepEqual(page.errors, [])
})

test('Savings: a deposit is deleted with Undo, the plan changed with E, and deleted with its deposits', async () => {
  await visit(`#/savings/${planId}`, '.pl-deposit')
  await page.click(`.pl-deposit[data-deposit="${depositId}"] .pl-deposit-delete`)
  await storedUntil(d => !d.deposits.some(x => x.id === depositId), 'the deposit deleted')
  await page.click('.toast-action')
  await storedUntil(d => d.deposits.some(x => x.id === depositId), 'Undo')

  await page.press('e')
  await page.waitFor('document.querySelector(".pl-editor[data-editor=savings]")', 'the editor')
  // It has deposits: its currency and receive account stay.
  assert.equal(await page.eval('document.querySelector(".pl-row[data-row=receive]").tagName'), 'DIV')
  await page.click('.pl-name')
  await page.press('End')
  await page.type('s')
  await page.press('Enter')
  const doc = await storedUntil(d => d.plans.find(p => p.id === planId)?.name === 'Rainy days', 'the new name')
  assert.equal(doc.plans.find(p => p.id === planId).accountId, 6)
  await page.waitFor(`location.hash === "#/savings/${planId}"`, 'back on its page')

  await page.click('.page-head .icon-button.danger')
  await sheetOpen('.sheet')
  assert.match(await page.eval('document.querySelector(".sheet").textContent'), /Its deposits go with it/)
  await page.click('.sheet-foot .danger-solid')
  const gone = await storedUntil(d => !d.plans.some(p => p.id === planId), 'the plan deleted')
  assert.equal(gone.deposits.some(x => x.planId === planId), false)
  await page.waitFor('location.hash === "#/savings"', 'My Plans')
  assert.deepEqual(page.errors, [])
})

test('Savings: a Fixed plan from its tile works out each deposit as its repetitions are typed, and goes from its menu', async () => {
  await visit('#/savings', '.pl-kind')
  await page.click('.pl-kind[data-kind="FIXED"]')
  await page.waitFor('document.querySelector(".pl-reps")', 'the editor')
  await page.click('.pl-name')
  await page.type('Bike')
  await page.click('.pl-amount-input')
  await page.type('1000')
  await page.click('.pl-reps')
  await page.press('End')
  await page.press('Backspace')
  await page.press('Backspace')
  await page.type('10')
  const per = () => page.eval('document.querySelector("[data-row=per] .pl-row-value").textContent')
  const w = new Wallet(stored())
  assert.equal(await per(), w.money(10000))
  await page.press('ArrowUp')
  assert.equal(await page.eval('document.querySelector(".pl-reps").value'), '11')
  assert.equal(await page.eval('document.activeElement.className'), 'field-input pl-reps', 'still typing in it')
  assert.equal(await per(), w.money(9091))
  await page.press('Enter')
  const doc = await storedUntil(d => d.plans.some(p => p.name === 'Bike'), 'the plan')
  const plan = doc.plans.find(p => p.name === 'Bike')
  assert.deepEqual([plan.type, plan.targetCents, plan.startCents, plan.repetitions, plan.repeatKind, plan.startEpochDay], ['FIXED', 100000, 100000, 11, 'WEEKLY', today])

  await page.waitFor(`!!document.querySelector('.pl-plan[data-plan="${plan.id}"]')`, 'its card')
  await page.click(`.pl-plan[data-plan="${plan.id}"]`, { button: 'right' })
  await page.waitFor('document.querySelector(".menu")', 'its menu')
  await clickText('.menu-item', 'Delete')
  await sheetOpen('.sheet')
  assert.match(await page.eval('document.querySelector(".sheet").textContent'), /Its deposit history goes with it/)
  await page.click('.sheet-foot .danger-solid')
  await storedUntil(d => !d.plans.some(p => p.id === plan.id), 'deleted')
  assert.deepEqual(page.errors, [])
})

let ruleId

test('Recurring: a rule that starts in the past asks first; closing saves nothing, Record records the bills', async () => {
  await visit('#/recurring', '.pl-rule')
  await page.press('n')
  await page.waitFor('document.querySelector(".pl-editor[data-editor=recurring]")', 'the editor')
  await page.click('.pl-pick-category')
  await sheetOpen('.pl-category-sheet')
  await page.click('.pl-category[data-category="7"]')
  await sheetsClosed()
  await page.click('.pl-amount-input')
  await page.type('20')
  await page.click('.pl-row[data-row="account"]')
  await sheetOpen('.pl-account-sheet')
  await page.click('.pl-account[data-account="2"]')
  await sheetsClosed()
  await page.click('.pl-row[data-row="start"]')
  await page.waitFor('document.querySelector(".date-picker")', 'the date picker')
  await page.click('.dp-head .icon-button[aria-label="Previous month"]')
  await page.click('.dp-day[aria-label$="-01"]')
  await page.waitFor('document.querySelector(".pl-grid-cell.on").textContent === "1"', 'the 1st')
  const rules = stored().recurring.length

  await page.click('.pl-save')
  await sheetOpen('.pl-past')
  const title = await page.eval('document.querySelector(".pl-past .sheet-title").textContent')
  const n = Number(/^(\d+) past dates?$/.exec(title)?.[1])
  assert.ok(n >= 1, title)
  await page.press('Escape')
  await sheetsClosed()
  assert.equal(stored().recurring.length, rules, 'closed: nothing saved')

  await page.click('.pl-save')
  await sheetOpen('.pl-past')
  await clickText('.pl-past .sheet-foot button', 'Record')
  const doc = await storedUntil(d => d.recurring.length === rules + 1, 'the rule')
  const rule = doc.recurring.at(-1)
  ruleId = rule.id
  assert.equal(rule.categoryId, 7)
  assert.equal(rule.accountId, 2)
  assert.equal(rule.amountCents, 2000)
  assert.equal(rule.repeatKind, 'MONTHLY')
  assert.equal(rule.repeatValue, 1)
  assert.equal(rule.generated, n)
  const bills = doc.bills.filter(b => b.recurringId === ruleId)
  assert.equal(bills.length, n)
  assert.ok(bills.every(b => b.amountCents === 2000 && b.categoryId === 7 && b.accountId === 2))
  await page.waitFor(`location.hash === "#/recurring" && !!document.querySelector('.pl-rule[data-rule="${ruleId}"]')`, 'its card')
  assert.deepEqual(page.errors, [])
})

test('Recurring: the rule is changed with E without asking again, and deleted with its bills kept', async () => {
  await page.click(`.pl-rule[data-rule="${ruleId}"]`)
  await page.waitFor('location.hash === "#/recurring/' + ruleId + '"', 'its page')
  const before = stored()
  const n = before.bills.filter(b => b.recurringId === ruleId).length
  await page.waitFor(`document.querySelectorAll(".pl-bills .bill-row").length === ${n}`, 'its bills')

  await page.press('e')
  await page.waitFor('document.querySelector(".pl-editor[data-editor=recurring]")', 'the editor')
  await page.click('.pl-editor input[data-focus="rule-note"]')
  await page.type('Birthday')
  await page.press('Enter')
  const doc = await storedUntil(d => d.recurring.find(r => r.id === ruleId)?.note === 'Birthday', 'the note')
  assert.equal(await has('.pl-past'), false, 'nothing new has passed')
  assert.equal(doc.recurring.find(r => r.id === ruleId).generated, n)
  assert.equal(doc.bills.length, before.bills.length)
  await page.waitFor(`location.hash === "#/recurring/${ruleId}"`, 'back on its page')

  await page.click('.page-head .icon-button.danger')
  await sheetOpen('.sheet')
  assert.match(await page.eval('document.querySelector(".sheet").textContent'), /Bills it already recorded stay/)
  await page.click('.sheet-foot .danger-solid')
  const gone = await storedUntil(d => !d.recurring.some(r => r.id === ruleId), 'the rule deleted')
  assert.equal(gone.bills.filter(b => b.recurringId === ruleId).length, n)
  await page.waitFor('location.hash === "#/recurring"', 'the list')
  assert.deepEqual(page.errors, [])
})

test('Recurring: a transfer between two accounts, skipping its past dates, is deleted from its card\'s menu', async () => {
  await visit('#/recurring/new', '.pl-editor')
  await clickText('.pl-tabs .segment', 'Transfer')
  await page.click('.pl-end[data-end="Payment account"]')
  await sheetOpen('.pl-account-sheet')
  await page.click('.pl-account[data-account="1"]')
  await sheetsClosed()
  await page.click('.pl-end[data-end="Receive account"]')
  await sheetOpen('.pl-account-sheet')
  await page.click('.pl-account[data-account="1"]')
  await sheetsClosed()
  await page.click('.pl-amount-input')
  await page.type('15')
  await page.click('.pl-save')
  await page.waitFor('[...document.querySelectorAll(".toast")].some(t => t.textContent.includes("Choose two different accounts"))', 'the same account refused')
  await page.click('.pl-end[data-end="Receive account"]')
  await sheetOpen('.pl-account-sheet')
  await page.click('.pl-account[data-account="6"]')
  await sheetsClosed()
  await page.click('.pl-swap')
  await page.waitFor('document.querySelector(".pl-end[data-end=\\"Payment account\\"]").textContent === "Savings"', 'swapped')
  await page.click('.pl-swap')
  await clickText('.pl-units .segment', 'Weeks')
  await page.click('.pl-row[data-row="start"]')
  await page.waitFor('document.querySelector(".date-picker")', 'the date picker')
  await page.click('.dp-head .icon-button[aria-label="Previous month"]')
  await page.click('.dp-day[aria-label$="-01"]')
  const bills = stored().bills.length
  await page.click('.pl-save')
  await sheetOpen('.pl-past')
  await clickText('.pl-past .sheet-foot button', 'Skip')
  const doc = await storedUntil(d => d.recurring.some(r => r.type === 2 && r.accountId === 1 && r.toAccountId === 6), 'the transfer')
  const rule = doc.recurring.find(r => r.type === 2 && r.accountId === 1 && r.toAccountId === 6)
  assert.equal(rule.repeatKind, 'WEEKLY')
  assert.ok(rule.generated > 0)
  assert.equal(doc.bills.length, bills, 'skipped: nothing recorded')

  await page.waitFor(`!!document.querySelector('.pl-rule[data-rule="${rule.id}"]')`, 'its card')
  await page.click(`.pl-rule[data-rule="${rule.id}"]`, { button: 'right' })
  await page.waitFor('document.querySelector(".menu")', 'its menu')
  await clickText('.menu-item', 'Delete')
  await sheetOpen('.sheet')
  await page.click('.sheet-foot .danger-solid')
  await storedUntil(d => !d.recurring.some(r => r.id === rule.id), 'deleted')
  assert.deepEqual(page.errors, [])
})
