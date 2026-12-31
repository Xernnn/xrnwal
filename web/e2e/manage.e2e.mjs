// Accounts, My Ledgers, Category, Tags and Checklist in headless Chromium against the real server on
// a throwaway folder, with the made-up wallet: each made, changed, reordered and deleted with the
// mouse and the keyboard, checking the page and the copy stored after each.
//
//     node --test web/e2e/manage.e2e.mjs

import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { totals, Wallet } from '../lib/wallet.js'
import { richDoc } from '../test/sample.mjs'
import { LOGIN, USER, startServer } from '../test/support.mjs'
import { launch } from './cdp.mjs'

// The made-up phone and the browser both at +10:00, with no summer time.
const ZONE = 'Pacific/Guam'
const today = Math.floor((Date.now() + 10 * 3600 * 1000) / 86400000)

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
const settingsOf = doc => (typeof doc.settings === 'string' ? JSON.parse(doc.settings) : doc.settings)
const q = selector => JSON.stringify(selector)
const text = selector => page.eval(`[...document.querySelectorAll(${q(selector)})].map(e => e.textContent)`)
const one = selector => page.eval(`document.querySelector(${q(selector)})?.textContent ?? null`)
const has = selector => page.eval(`!!document.querySelector(${q(selector)})`)
const pause = ms => new Promise(r => setTimeout(r, ms))

/** Waits until the stored copy passes [check], the page having written it. */
async function storedWhen(check, what) {
  const until = Date.now() + 10_000
  for (;;) {
    const doc = stored()
    if (check(doc)) return page.drawn().then(() => doc)
    if (Date.now() > until) throw new Error(`timed out waiting for the copy: ${what}`)
    await pause(50)
  }
}

async function open(hash, ready) {
  await page.eval(`location.hash = ${q(hash)}`)
  await page.waitFor(ready, hash)
}

/** The menu a right-click on [selector] opens, then its item [label]. */
async function fromMenu(selector, label) {
  await page.click(selector, { button: 'right' })
  await page.waitFor('document.querySelector(".menu")', 'the menu')
  await page.eval(`[...document.querySelectorAll('.menu .menu-item')].find(b => b.textContent === ${q(label)}).setAttribute('data-pick', '')`)
  await page.click('.menu-item[data-pick]')
}

/** A dialog's button [label]. */
async function inDialog(label) {
  await page.waitFor(`[...document.querySelectorAll('.sheet-foot button')].some(b => b.textContent === ${q(label)})`, label)
  await page.eval(`[...document.querySelectorAll('.sheet-foot button')].findLast(b => b.textContent === ${q(label)}).setAttribute('data-pick', '')`)
  await page.click('.sheet-foot button[data-pick]')
  await page.eval(`document.querySelector('[data-pick]')?.removeAttribute('data-pick')`)
}

/** Presses on [from], drags in small steps onto [to] and lets go there, as a hand would. */
async function drag(from, to) {
  const a = await page.box(from)
  const b = await page.box(to)
  const start = { x: a.x + a.w / 2, y: a.y + a.h / 2 }
  const end = { x: b.x + b.w / 2, y: b.y + b.h / 2 }
  await page.call('Input.dispatchMouseEvent', { type: 'mouseMoved', ...start })
  await page.call('Input.dispatchMouseEvent', { type: 'mousePressed', ...start, button: 'left', buttons: 1, clickCount: 1 })
  for (let i = 1; i <= 12; i++) {
    const x = start.x + ((end.x - start.x) * i) / 12
    const y = start.y + ((end.y - start.y) * i) / 12
    await page.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'left', buttons: 1 })
  }
  await page.call('Input.dispatchMouseEvent', { type: 'mouseReleased', ...end, button: 'left', buttons: 0, clickCount: 1 })
}

test('Accounts shows Net Assets over time; the arrow keys pick a month and say the change', async () => {
  await open('#/accounts', 'document.querySelector(".net-svg")')
  const w = new Wallet(stored())
  assert.equal(await one('.ticket-value'), w.money(w.netAssets().net))
  const last = await text('.net-figure .net-value')
  assert.equal(last[0], w.money(w.netAssets().net), 'the newest month is Net Assets now')
  await page.click('.net-plot')
  await page.press('End')
  await page.press('ArrowLeft')
  const picked = await text('.net-figure .net-value')
  assert.notEqual(picked[0], last[0])
  assert.match(await one('.net-figure:nth-child(2) .net-label'), /^vs /)
  // The eye hides the amounts and the line with them.
  await page.click('.topbar .icon-button')
  await page.waitFor('!document.querySelector(".net-card")', 'the line hidden')
  await page.click('.topbar .icon-button')
  await page.waitFor('document.querySelector(".net-card")', 'the line back')
  assert.deepEqual(page.errors, [])
})

test('N makes an account: a type, a name, a colour and a balance, saved with Enter', async () => {
  await open('#/accounts', 'document.querySelector(".account-row")')
  await page.press('n')
  await page.waitFor('location.hash === "#/accounts/new" && document.querySelector(".type-row")', 'the types')
  // Bank Card: it picks its colour.
  const bankCard = await page.eval(`[...document.querySelectorAll('.type-row')].find(r => r.textContent === 'Bank Card').dataset.preset`)
  await page.click(`.type-row[data-preset="${bankCard}"]`)
  await page.waitFor('document.activeElement?.dataset.focus === "account-name"', 'the name to have the cursor')
  await page.type('Travel card')
  await page.click('.account-form .swatch:nth-child(4)')
  const colour = await page.eval(`document.querySelector('.account-form .swatch.on').getAttribute('aria-label')`)
  await page.click('[data-focus="account-balance"]')
  await page.type('1250.5')
  assert.equal(await one('.preview-row .account-balance'), '$1,250.5')
  await page.press('Enter')
  await page.waitFor('location.hash === "#/accounts"', 'back on Accounts')
  const doc = await storedWhen(d => d.accounts.some(a => a.name === 'Travel card'), 'the account')
  const made = doc.accounts.find(a => a.name === 'Travel card')
  assert.equal(made.kind, 0)
  assert.equal(made.currency, 'AUD')
  assert.equal(`#${((made.color >>> 0) & 0xffffff).toString(16).padStart(6, '0')}`, colour)
  assert.equal(made.sort, 6, 'last, as the phone puts a new one')
  assert.equal(new Wallet(doc).balance(new Wallet(doc).accountById.get(made.id)), 125050)
  assert.equal(await one(`.account-row[data-account="${made.id}"] .account-balance`), '$1,250.5')
})

test('a Balance Correction from the right-click menu keeps the correction, and its Details delete it', async () => {
  await open('#/accounts', 'document.querySelector(".account-row")')
  const before = stored()
  await fromMenu('.account-row[data-account="2"]', 'Balance Correction')
  await page.waitFor('document.activeElement?.matches(".sheet input")', 'the dialog')
  await page.eval('document.querySelector(".sheet input").select()')
  await page.type('500')
  await page.press('Enter')
  const doc = await storedWhen(d => d.adjustments.length === before.adjustments.length + 1, 'the correction')
  const adj = doc.adjustments.at(-1)
  const w0 = new Wallet(before)
  assert.equal(adj.accountId, 2)
  // Bills dated later than now are in the balance and in neither figure of the correction (Snapshot.correction).
  const later = w0.bills.filter(b => b.atMillis > adj.atMillis).reduce((s, b) => s + w0.effectOn(b, w0.accountById.get(2)), 0)
  assert.equal(adj.beforeCents, w0.balance(w0.accountById.get(2)) - later)
  assert.equal(adj.afterCents, 50000 - later)
  await page.waitFor(`document.querySelector('.account-row[data-account="2"] .account-balance').textContent === '$500'`, 'the new balance')

  await open('#/accounts/2', 'document.querySelector(".account-card")')
  await page.click(`.bill-row.adjustment`)
  await page.waitFor('document.querySelector(".adjust-sheet")', 'Details')
  assert.equal(await one('.adjust-diff'), new Wallet(doc).signed(adj.afterCents - adj.beforeCents, 'AUD'))
  await inDialog('Delete')
  await page.waitFor(`[...document.querySelectorAll('.sheet-title')].at(-1)?.textContent === 'Delete this correction?'`, 'the question')
  await inDialog('Delete')
  await storedWhen(d => !d.adjustments.some(a => a.id === adj.id), 'the correction gone')
  await page.waitFor(`document.querySelector('.balance-row .row-value').textContent === ${q(w0.money(w0.balance(w0.accountById.get(2))))}`, 'the balance back')
})

test('E edits an account; a changed balance is kept as a correction, Archive and Delete ask the phone\'s way', async () => {
  await open('#/accounts/6', 'document.querySelector(".account-card")')
  await page.press('e')
  await page.waitFor('location.hash === "#/accounts/6/edit" && document.querySelector(".account-form")', 'Edit account')
  const before = stored()
  await page.eval('document.querySelector("[data-focus=account-name]").select()')
  await page.type('Rainy day')
  await page.eval('document.querySelector("[data-focus=account-balance]").select()')
  await page.click('[data-focus="account-balance"]')
  await page.eval('document.querySelector("[data-focus=account-balance]").select()')
  await page.type('2000')
  await page.click('[data-save]')
  await page.waitFor('location.hash === "#/accounts/6"', 'back on the account')
  const doc = await storedWhen(d => d.accounts.find(a => a.id === 6).name === 'Rainy day', 'the edit')
  assert.equal(doc.adjustments.length, before.adjustments.length + 1)
  assert.equal(doc.adjustments.at(-1).afterCents, 200000)
  assert.equal(await one('.balance-row .row-value'), '$2,000')

  await page.click('.page-head [aria-label="More"]')
  await page.waitFor('document.querySelector(".menu")', 'the menu')
  await page.eval(`[...document.querySelectorAll('.menu-item')].find(b => b.textContent === 'Archive').setAttribute('data-pick', '')`)
  await page.click('.menu-item[data-pick]')
  await storedWhen(d => d.accounts.find(a => a.id === 6).archived === true, 'archived')
  await page.waitFor(`[...document.querySelectorAll('.info-chip')].some(c => c.textContent === 'Archived')`, 'the Archived chip')

  await page.click('.page-head [aria-label="More"]')
  await page.eval(`[...document.querySelectorAll('.menu-item')].find(b => b.textContent === 'Delete').setAttribute('data-pick', '')`)
  await page.click('.menu-item[data-pick]')
  await page.waitFor(`document.querySelector('.sheet-title')?.textContent === 'Delete Rainy day?'`, 'the question')
  assert.equal(await one('.dialog-text'), 'Its bills stay, but they will no longer be linked to an account. This cannot be undone.')
  await inDialog('Delete')
  await page.waitFor('location.hash === "#/accounts"', 'back on Accounts')
  const gone = await storedWhen(d => !d.accounts.some(a => a.id === 6), 'deleted')
  assert.equal(gone.bills.filter(b => b.accountId === 6 || b.toAccountId === 6).length, 0)
  assert.equal(gone.bills.length, before.bills.length, 'its bills stay')
  assert.equal(gone.adjustments.filter(a => a.accountId === 6).length, 0)
})

test('accounts drag into another order, and Alt with an arrow key moves one', async () => {
  await open('#/accounts', 'document.querySelector(".account-row")')
  await drag('.account-row[data-account="4"]', '.account-row[data-account="1"]')
  await page.waitFor(`document.querySelector('.account-grid .account-row').dataset.account === '4'`, 'Dong wallet first')
  let doc = await storedWhen(d => d.accounts.find(a => a.id === 4).sort === 0, 'the order')
  const order = ids => ids.map(id => doc.accounts.find(a => a.id === id).sort)
  assert.deepEqual(order([4, 1, 2]), [0, 1, 2])
  await page.eval(`document.querySelector('.account-row[data-account="4"]').focus()`)
  await page.press('ArrowRight', ['Alt'])
  doc = await storedWhen(d => d.accounts.find(a => a.id === 4).sort === 1, 'moved one on')
  assert.deepEqual(order([1, 4, 2]), [0, 1, 2])
  assert.equal(await page.eval('document.activeElement.dataset.account'), '4', 'the moved one keeps the keyboard')
})

test('My Ledgers: N makes one with a cover, its page shows its figures, and Delete takes its bills', async () => {
  await open('#/ledgers', 'document.querySelector(".ledger-card")')
  await page.press('n')
  await page.waitFor('location.hash === "#/ledgers/new" && document.activeElement?.dataset.focus === "ledger-name"', 'New ledger')
  await page.type('House')
  await page.click('.cover-choice:nth-child(3)')
  await page.press('Enter')
  await page.waitFor('location.hash === "#/ledgers"', 'back on My Ledgers')
  let doc = await storedWhen(d => d.ledgers.some(l => l.name === 'House'), 'the ledger')
  const made = doc.ledgers.find(l => l.name === 'House')
  assert.equal(made.cover, 2)
  assert.equal(made.currency, 'AUD')
  assert.equal(made.sort, 2)

  await drag(`.ledger-card[data-ledger="${made.id}"]`, '.ledger-card[data-ledger="1"]')
  doc = await storedWhen(d => d.ledgers.find(l => l.id === made.id).sort === 0, 'the order')
  assert.deepEqual(await page.eval(`[...document.querySelectorAll('.ledger-card')].map(c => c.dataset.ledger)`), [String(made.id), '1', '2'])

  await page.click('.ledger-card[data-ledger="1"]')
  await page.waitFor('document.querySelector(".ledger-side")', 'the ledger')
  const w = new Wallet(doc)
  const bills = doc.bills.filter(b => b.ledgerId === 1)
  assert.equal((await text('.ledger-side .row-value'))[3], String(bills.length))
  assert.equal((await text('.ledger-side .row-value'))[0], w.money(totals(w.bills.filter(b => b.ledgerId === 1)).expense))

  await open('#/ledgers/2', 'document.querySelector(".ledger-side")')
  await page.click('.page-head [aria-label="Delete ledger"]')
  await page.waitFor(`document.querySelector('.sheet-title')?.textContent === 'Delete Trip?'`, 'the question')
  await inDialog('Delete')
  await page.waitFor('location.hash === "#/ledgers"', 'back on My Ledgers')
  doc = await storedWhen(d => !d.ledgers.some(l => l.id === 2), 'deleted')
  assert.equal(doc.bills.filter(b => b.ledgerId === 2).length, 0)
  assert.equal(doc.recurring.filter(r => r.ledgerId === 2).length, 0)
})

test('My Ledgers: Archive puts a ledger last under Archived, never the last in use, and Unarchive brings it back', async () => {
  await open('#/ledgers', 'document.querySelector(".ledger-card")')
  const house = stored().ledgers.find(l => l.name === 'House')
  assert.ok((stored().version ?? 3) < 5)
  await fromMenu(`.ledger-card[data-ledger="${house.id}"]`, 'Archive')
  let doc = await storedWhen(d => d.ledgers.find(l => l.id === house.id).archived === true, 'archived')
  assert.equal(doc.version, 5, 'a copy with an archived ledger is version 5')
  assert.equal(doc.ledgers.find(l => l.id === 1).archived ?? false, false)
  await page.waitFor('document.querySelector(\'.ledger-grid[data-group="archived"]\')', 'the Archived group')
  assert.deepEqual(await page.eval(`[...document.querySelectorAll('.ledger-grid:not([data-group]) .ledger-card')].map(c => c.dataset.ledger)`), ['1'])
  assert.deepEqual(await page.eval(`[...document.querySelectorAll('.ledger-grid[data-group="archived"] .ledger-card')].map(c => c.dataset.ledger)`), [String(house.id)])
  assert.deepEqual(await text('.manage-ledgers .section-title'), ['Archived'])
  // Daily is the last in use: its Archive can't be picked.
  await page.click('.ledger-card[data-ledger="1"]', { button: 'right' })
  await page.waitFor('document.querySelector(".menu")', 'the menu')
  assert.equal(await page.eval(`[...document.querySelectorAll('.menu .menu-item')].find(b => b.textContent === 'Archive').disabled`), true)
  await page.press('Escape')
  await page.waitFor('!document.querySelector(".menu")', 'the menu to close')
  // Home's ledgers are those in use.
  await open('#/', 'document.querySelector(".ledger-pick")')
  await page.click('.ledger-pick')
  await page.waitFor('document.querySelector(".ledger-list")', 'the ledgers')
  assert.deepEqual(await page.eval(`[...document.querySelectorAll('.ledger-list [data-ledger]')].map(c => c.dataset.ledger)`), ['0', '1'])
  await page.press('Escape')
  await page.waitFor('!document.querySelector(".ledger-list")', 'the list to close')
  // Its page says so, and its menu brings it back.
  await open(`#/ledgers/${house.id}`, 'document.querySelector(".ledger-side")')
  assert.ok((await text('.ledger-side .info-chip')).includes('Archived'))
  await page.click('.page-head [aria-label="More"]')
  await page.waitFor('document.querySelector(".menu")', 'the menu')
  await page.eval(`[...document.querySelectorAll('.menu .menu-item')].find(b => b.textContent === 'Unarchive').setAttribute('data-pick', '')`)
  await page.click('.menu-item[data-pick]')
  doc = await storedWhen(d => d.ledgers.find(l => l.id === house.id).archived === false, 'unarchived')
  assert.equal(doc.version, 5, 'never lowered')
  await page.waitFor('!document.querySelector(".ledger-side .info-chip:nth-child(2)")', 'the chip to go')
  await open('#/ledgers', '!document.querySelector(\'.ledger-grid[data-group="archived"]\')')
  assert.deepEqual(await page.eval(`[...document.querySelectorAll('.ledger-card')].map(c => c.dataset.ledger)`), [String(house.id), '1'])
  assert.deepEqual(page.errors, [])
})

test('Category: a click opens the subcategories, the badge moves one to Not used, and in-use ones refuse Delete', async () => {
  await open('#/categories', 'document.querySelector(".cat-tile")')
  await page.click('.cat-tile[data-category="1"] .cat-main')
  await page.waitFor('document.querySelector(".sub-panel")', 'the panel')
  assert.deepEqual(await text('.sub-panel .cat-name'), ['Food', 'Coffee', 'Noodles', 'Subcategory'])
  // The panel sits after the last tile of Food's row.
  assert.equal(await page.eval(`(() => { const p = document.querySelector('.sub-panel'); const prev = p.previousElementSibling; const next = p.nextElementSibling; return prev.offsetTop === document.querySelector('.cat-tile[data-category="1"]').offsetTop && (!next || next.offsetTop > prev.offsetTop) })()`), true)

  await page.click('.cat-tile[data-category="5"] .cat-badge')
  await storedWhen(d => d.categories.find(c => c.id === 5).active === false, 'Gaming not used')
  await page.waitFor(`[...document.querySelectorAll('.cat-panel')][1]?.querySelector('[data-category="5"]')`, 'Gaming under Not used')
  await page.click('.cat-tile[data-category="5"] .cat-badge')
  await storedWhen(d => d.categories.find(c => c.id === 5).active === true, 'Gaming in use')

  await fromMenu('.cat-tile[data-category="3"]', 'Delete')
  await page.waitFor(`document.querySelector('.sheet-title')?.textContent === 'In use'`, 'refused')
  await inDialog('Cancel')

  await page.press('n')
  await page.waitFor('document.activeElement?.matches(".category-sheet .cat-name-input")', 'the editor')
  await page.type('Pets')
  await page.press('Enter')
  let doc = await storedWhen(d => d.categories.some(c => c.name === 'Pets'), 'Pets')
  const pets = doc.categories.find(c => c.name === 'Pets')
  assert.equal(pets.type, 0)
  assert.equal(pets.parentId ?? null, null)
  await page.waitFor(`document.querySelector('.cat-tile[data-category="${pets.id}"]')`, 'its tile')

  await page.click('.sub-tile.add')
  await page.waitFor('document.activeElement?.matches(".category-sheet .cat-name-input")', 'Add subcategory')
  await page.type('Snacks')
  await page.press('Enter')
  doc = await storedWhen(d => d.categories.some(c => c.name === 'Snacks'), 'Snacks')
  assert.equal(doc.categories.find(c => c.name === 'Snacks').parentId, 1)

  await page.eval(`document.querySelector('.cat-tile[data-category="${pets.id}"] .cat-main').focus()`)
  await page.press('ArrowLeft', ['Alt'])
  doc = await storedWhen(d => d.categories.find(c => c.id === pets.id).sort < d.categories.find(c => c.id === 9).sort, 'Pets before Bills')

  await fromMenu(`.cat-tile[data-category="${pets.id}"]`, 'Delete')
  await page.waitFor(`document.querySelector('.sheet-title')?.textContent === 'Delete Pets?'`, 'the question')
  await inDialog('Delete')
  await storedWhen(d => !d.categories.some(c => c.id === pets.id), 'Pets gone')
})

test('Tags: Show on bill card, a new tag in a colour, drag, and Delete takes it off its bills', async () => {
  await open('#/tags', 'document.querySelector(".tag-item")')
  const was = new Wallet(stored()).settings.showTagsOnCard
  await page.click('.switch-list .switch')
  await storedWhen(d => settingsOf(d).showTagsOnCard === !was, 'the setting')

  await page.press('n')
  await page.waitFor('document.activeElement?.matches(".tag-sheet input")', 'the editor')
  assert.equal(await page.eval(`[...document.querySelectorAll('.sheet-foot button')].find(b => b.textContent === 'Save').disabled`), true, 'no name, no Save')
  await page.type('Holiday')
  await page.click('.tag-sheet .swatch:nth-child(9)')
  await page.press('Enter')
  let doc = await storedWhen(d => d.tags.some(t => t.name === 'Holiday'), 'the tag')
  const made = doc.tags.find(t => t.name === 'Holiday')
  assert.equal(made.sort, 2)

  await drag(`.tag-item[data-tag="${made.id}"]`, '.tag-item[data-tag="1"]')
  doc = await storedWhen(d => d.tags.find(t => t.id === made.id).sort === 0, 'the order')
  assert.deepEqual(doc.tags.map(t => [t.id, t.sort]).sort((a, b) => a[1] - b[1]).map(x => x[0]), [made.id, 1, 2])

  const linked = doc.billTags.filter(l => l.tagId === 1).length
  await fromMenu('.tag-item[data-tag="1"]', 'Delete')
  await page.waitFor(`document.querySelector('.dialog-text')?.textContent === ${q(`It comes off ${linked} bill${linked === 1 ? '' : 's'}. This cannot be undone.`)}`, 'the question')
  await inDialog('Delete')
  doc = await storedWhen(d => !d.tags.some(t => t.id === 1), 'Work gone')
  assert.equal(doc.billTags.filter(l => l.tagId === 1).length, 0)
})

test('Checklist: a new list, items added one after another, ticked, changed in place, reordered and removed', async () => {
  await open('#/checklists', 'document.querySelector(".checklist-row")')
  // The made-up copy never set it, so it reads as the phone's default, on; the switch turns it off.
  await page.waitFor('document.querySelector(".switch-list .switch")?.getAttribute("aria-checked") === "true"', 'the switch on')
  await page.click('.switch-list .switch')
  await storedWhen(d => settingsOf(d).checklistOnHome === false, 'Show incomplete lists on homepage')

  await page.press('n')
  await page.waitFor('document.activeElement?.matches(".sheet input")', 'New list')
  await page.type('Moving day')
  await page.press('Enter')
  let doc = await storedWhen(d => d.checklists.some(c => c.name === 'Moving day'), 'the list')
  const list = doc.checklists.find(c => c.name === 'Moving day')
  await page.waitFor(`location.hash === '#/checklists/${list.id}' && document.querySelector('.checklist-panel[data-list="${list.id}"]')`, 'the list open')

  await page.press('n')
  await page.waitFor('document.activeElement?.dataset.focus === "add-item"', 'the add field')
  await page.type('Boxes\nTape\nKeys\n')
  doc = await storedWhen(d => d.checklistItems.filter(i => i.checklistId === list.id).length === 3, 'three items')
  const items = doc.checklistItems.filter(i => i.checklistId === list.id).sort((a, b) => a.sort - b.sort)
  assert.deepEqual(items.map(i => i.text), ['Boxes', 'Tape', 'Keys'])
  assert.equal(await page.eval('document.activeElement?.dataset.focus'), 'add-item', 'the field keeps the cursor for the next')
  await page.waitFor(`document.querySelectorAll('.item-row').length === 3`, 'three rows')

  // Not saved, an item's words are back in the field to send again.
  await page.call('Network.enable')
  await page.call('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 })
  await page.click('.item-add-input')
  await page.type('Rope\n')
  await page.waitFor('document.querySelector(".toast")?.textContent === "Not saved. Check the connection."', 'the refusal')
  assert.equal(await page.eval('document.querySelector(".item-add-input").value'), 'Rope')
  await page.call('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 })
  for (let i = 0; i < 4; i++) await page.press('Backspace')

  await page.click(`.item-row[data-item="${items[1].id}"] .item-box`)
  await storedWhen(d => d.checklistItems.find(i => i.id === items[1].id).done === true, 'ticked')
  assert.equal(await one(`.checklist-row[data-checklist="${list.id}"] .row-value`), '1/3')

  await page.click(`.item-row[data-item="${items[0].id}"] .item-text`)
  await page.waitFor(`document.activeElement?.dataset.focus === 'item-edit-${items[0].id}'`, 'editing')
  await page.type('Big boxes')
  await page.press('Enter')
  await storedWhen(d => d.checklistItems.find(i => i.id === items[0].id).text === 'Big boxes', 'changed')

  await page.click(`.item-row[data-item="${items[2].id}"] .item-text`)
  await page.waitFor(`document.activeElement?.matches('.item-edit')`, 'editing')
  await page.type('Lost')
  await page.press('Escape')
  await page.waitFor(`!document.querySelector('.item-edit')`, 'left as it was')
  assert.equal(stored().checklistItems.find(i => i.id === items[2].id).text, 'Keys')
  assert.equal(await page.eval('location.hash'), `#/checklists/${list.id}`, 'Escape in the field stays on the list')

  await drag(`.item-row[data-item="${items[2].id}"] .grip`, `.item-row[data-item="${items[0].id}"]`)
  doc = await storedWhen(d => d.checklistItems.find(i => i.id === items[2].id).sort === 0, 'Keys first')
  assert.deepEqual(doc.checklistItems.filter(i => i.checklistId === list.id).sort((a, b) => a.sort - b.sort).map(i => i.text), ['Keys', 'Big boxes', 'Tape'])

  await page.eval(`document.querySelector('.item-row[data-item="${items[1].id}"]').focus()`)
  await page.press('Delete')
  await storedWhen(d => !d.checklistItems.some(i => i.id === items[1].id), 'Tape gone')

  await page.click('.checklist-panel [aria-label="Delete list"]')
  await page.waitFor(`document.querySelector('.sheet-title')?.textContent === 'Delete Moving day?'`, 'the question')
  await inDialog('Delete')
  doc = await storedWhen(d => !d.checklists.some(c => c.id === list.id), 'the list gone')
  assert.equal(doc.checklistItems.filter(i => i.checklistId === list.id).length, 0)
  assert.deepEqual(page.errors, [])
})

test("an account's and a ledger's days are drawn as they are scrolled to", async () => {
  const doc = stored()
  const like = doc.bills.find(b => b.type === 0 && b.accountId === 1)
  const top = Math.max(...doc.bills.map(b => b.id))
  for (let i = 1; i <= 100; i++) doc.bills.push({ ...like, id: top + i, note: `Day ${i}`, atMillis: like.atMillis - i * 86400000 })
  await server.phonePut(doc)
  const { bills } = new Wallet(doc)
  for (const [hash, list, count] of [
    ['#/accounts/1', '.account-history', bills.filter(b => b.accountId === 1 || b.toAccountId === 1).length],
    [`#/ledgers/${like.ledgerId}`, '.ledger-history', bills.filter(b => b.ledgerId === like.ledgerId).length],
    ['#/accounts/1', '.account-history', null] // another page before it: from the top again
  ]) {
    await open(hash, `document.querySelectorAll(${q(`${list} .day`)}).length > 30`)
    assert.equal((await text(`${list} .day`)).length, 40)
    if (count === null) break
    for (let i = 0; i < 20 && await has('.lazy-more'); i++) {
      await page.eval('document.querySelector(".main").scrollTop = 1e6')
      await pause(100)
    }
    assert.equal((await text(`${list} .bill-row[data-bill]`)).length, count)
  }
  assert.deepEqual(page.errors, [])
})
