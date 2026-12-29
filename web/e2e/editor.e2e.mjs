// The bill editor in headless Chromium against the real server on a throwaway folder, with the
// made-up wallet: templates used, saved and deleted; a photo attached and stored; a tag made in
// place; a transfer swapped across currencies; Add again today with Undo; the keys; the times.
//
//     node --test web/e2e/editor.e2e.mjs

import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { swapped } from '../lib/editor.js'
import { TAG_COLORS } from '../lib/seed.js'
import { billDay, billMinutes, Wallet } from '../lib/wallet.js'
import { isNewId, receiptPng, richDoc } from '../test/sample.mjs'
import { LOGIN, USER, startServer } from '../test/support.mjs'
import { launch } from './cdp.mjs'

// The made-up phone and the browser both at +10:00, with no summer time.
const ZONE = 'Pacific/Guam'
const OFFSET = 10 * 3600
const today = Math.floor((Date.now() + OFFSET * 1000) / 86400000)

let server
let browser
let page
// The template saved first, which the next test deletes and brings back.
let template

before(async () => {
  server = await startServer()
  browser = await launch()
  await server.phonePut(richDoc(today, { settings: { noteSuggestions: true } }))
  await fetch(`${server.origin}/photos/receipt-1.png`, { method: 'PUT', headers: { Authorization: server.auth }, body: receiptPng() })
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
const lastBill = () => stored().bills.at(-1)
const opened = () => page.waitFor('document.querySelector(".editor")', 'the editor')
const closed = () => page.waitFor('!document.querySelector(".editor-veil")', 'the editor to close')
const settle = (ms = 120) => new Promise(r => setTimeout(r, ms))
const value = expression => page.eval(expression)
const toast = start => page.waitFor(`document.querySelector(".toast")?.textContent.startsWith(${JSON.stringify(start)})`, `the toast "${start}"`)
async function until(check, what, timeout = 5000) {
  for (const end = Date.now() + timeout; !check(); await settle(50)) if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
  await page.drawn()
}
const asked = title => page.waitFor(`document.querySelector(".sheet-title")?.textContent === ${JSON.stringify(title)}`, `"${title}"`)
const answered = () => page.waitFor('!document.querySelector(".sheet-veil")', 'the question gone')
/** Closes the editor on a bill not saved: Escape, then Discard. */
async function discard() {
  await page.press('Escape')
  await page.click('.sheet .danger-solid')
  await closed()
}
async function newBill() {
  await page.press('n')
  await opened()
  await settle()
}

/** A JPEG's width and height, from its frame header. */
function jpegSize(bytes) {
  assert.equal(bytes.readUInt16BE(0), 0xffd8, 'a JPEG')
  let at = 2
  while (at < bytes.length) {
    const marker = bytes.readUInt16BE(at)
    const length = bytes.readUInt16BE(at + 2)
    if (marker >= 0xffc0 && marker <= 0xffc3) return { height: bytes.readUInt16BE(at + 5), width: bytes.readUInt16BE(at + 7) }
    at += 2 + length
  }
  throw new Error('no frame header')
}

test('a template fills a new bill as the phone does, and is saved with its tags', async () => {
  await newBill()
  await page.click('.template-tile[data-template="2"]')
  assert.equal(await value('document.querySelector(".amount-text").textContent'), '5.4')
  assert.equal(await value('document.querySelector(".category.on").dataset.category'), '3')
  assert.equal(await value('document.querySelector(".tags-chip").getAttribute("aria-label")'), 'Tags: Work')
  await page.press('Enter')
  await closed()
  const bill = lastBill()
  assert.deepEqual([bill.type, bill.categoryId, bill.accountId, bill.amountCents, bill.currency, bill.note], [0, 3, 2, 540, 'AUD', ''])
  assert.deepEqual(stored().billTags.filter(t => t.billId === bill.id), [{ billId: bill.id, tagId: 1 }])
})

test('Save as template asks its name; the second time it opens to be changed', async () => {
  const before = stored().templates
  await newBill()
  await page.type('7')
  await page.click('.category[data-category="5"]')
  await page.click('.save-template')
  await page.waitFor('document.activeElement?.getAttribute("aria-label") === "Name"', 'its sheet')
  await page.type('Usual lunch')
  await page.press('Enter')
  await toast('Template saved')
  const kept = stored().templates
  assert.equal(kept.length, before.length + 1)
  template = kept.at(-1).id
  assert.ok(isNewId(template))
  assert.deepEqual(kept.at(-1), { id: template, type: 0, categoryId: 5, accountId: 2, toAccountId: null, amountCents: 700, currency: 'AUD', feeCents: 0, note: '', inBudget: true, tagIds: '', sort: 2, name: 'Usual lunch', icon: '' })
  await page.waitFor(`document.querySelector('.template-tile[data-template="${template}"]')`, 'its chip')
  await page.click('.save-template')
  await page.waitFor('document.querySelector(".template-sheet .sheet-title")?.textContent === "Edit template"', 'the same template')
  assert.equal(await value('document.querySelector(".template-sheet input[aria-label=Name]").value'), 'Usual lunch')
  await page.press('Escape')
  assert.deepEqual(stored().templates, kept)
  await discard()
})

test('a template deleted from its menu goes, and Undo brings it back as it was', async () => {
  const before = stored().templates
  await newBill()
  await page.click(`.template-tile[data-template="${template}"]`, { button: 'right' })
  await page.waitFor('document.querySelector(".menu-item")', 'the menu')
  await page.click('.menu-item.danger-text')
  await toast('Template deleted')
  assert.deepEqual(stored().templates.map(t => t.id), [1, 2])
  await page.waitFor(`!document.querySelector('.template-tile[data-template="${template}"]')`, 'its chip gone')
  await page.click('.toast-action')
  await page.waitFor(`document.querySelector('.template-tile[data-template="${template}"]')`, 'its chip back')
  assert.deepEqual(stored().templates, before)
  // And the Delete key on a chip.
  await page.eval(`document.querySelector('.template-tile[data-template="${template}"]').focus()`)
  await page.press('Delete')
  await toast('Template deleted')
  assert.deepEqual(stored().templates.map(t => t.id), [1, 2])
  await page.press('Escape')
  await closed()
})

test('the Templates page renames a template and puts them in order', async () => {
  await page.eval("location.hash = '#/templates'")
  await page.waitFor('document.querySelectorAll(".template-item").length === 2', 'the templates')
  await page.click('.template-item[data-template="2"]')
  await page.waitFor('document.activeElement?.getAttribute("aria-label") === "Name"', 'its sheet')
  await page.type('Coins')
  await page.press('Enter')
  await toast('Template saved')
  assert.equal(stored().templates.find(t => t.id === 2).name, 'Coins')
  await page.waitFor('[...document.querySelectorAll(".template-item .template-label")].some(e => e.textContent === "Coins")', 'its name')
  await page.eval("location.hash = '#/home'")
  await page.waitFor('document.querySelectorAll(".bill-row").length > 3', 'Home')
})

test('a pasted photo is turned JPEG, shrunk to 1600 on its long side, stored and named on the bill', async () => {
  await newBill()
  await page.type('12')
  await page.eval(`(async () => {
    const c = document.createElement('canvas')
    c.width = 2400
    c.height = 1200
    const g = c.getContext('2d')
    g.fillStyle = '#3a7'
    g.fillRect(0, 0, 2400, 1200)
    const blob = await new Promise(r => c.toBlob(r, 'image/png'))
    const data = new DataTransfer()
    data.items.add(new File([blob], 'Screenshot.png', { type: 'image/png' }))
    document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true }))
  })()`)
  await page.waitFor('document.querySelector(".editor .photo-thumb img")?.naturalWidth > 0', 'the photo on the bill', 20_000)
  await page.press('Enter')
  await closed()
  const bill = lastBill()
  assert.match(bill.photo, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.jpg$/)
  const file = join(server.data, 'users', USER, 'photos', bill.photo)
  assert.ok(existsSync(file), 'the server has it')
  assert.deepEqual(jpegSize(readFileSync(file)), { width: 1600, height: 800 })
})

test('a photo dropped on the editor replaces the one there; Remove photo takes it off', async () => {
  const id = lastBill().id
  const was = lastBill().photo
  await page.click(`.bill-row[data-bill="${id}"]`)
  await opened()
  await page.eval(`(async () => {
    const c = document.createElement('canvas')
    c.width = 300
    c.height = 900
    c.getContext('2d').fillRect(0, 0, 300, 900)
    const blob = await new Promise(r => c.toBlob(r, 'image/png'))
    const data = new DataTransfer()
    data.items.add(new File([blob], 'receipt.png', { type: 'image/png' }))
    const veil = document.querySelector('.editor-veil')
    for (const type of ['dragenter', 'dragover', 'drop']) veil.dispatchEvent(new DragEvent(type, { dataTransfer: data, bubbles: true, cancelable: true }))
  })()`)
  await page.waitFor(`document.querySelector(".editor .photo-thumb img")?.naturalHeight === 900`, 'the dropped photo')
  await page.press('Enter')
  await closed()
  const now = stored().bills.find(b => b.id === id)
  assert.notEqual(now.photo, was)
  assert.deepEqual(jpegSize(readFileSync(join(server.data, 'users', USER, 'photos', now.photo))), { width: 300, height: 900 }, 'small ones kept their size')

  await page.click(`.bill-row[data-bill="${id}"]`)
  await opened()
  await page.click('.editor .photo-thumb')
  await page.waitFor('document.querySelector(".photo-large")', 'the photo large')
  await page.eval('[...document.querySelectorAll(".sheet-foot button")].find(b => b.textContent === "Remove photo").click()')
  await page.waitFor('document.querySelector(".editor .photo-add")', 'no photo')
  await page.press('Enter')
  await closed()
  assert.equal(stored().bills.find(b => b.id === id).photo, null)
})

test('a tag made in place is kept with its colour and put on the bill', async () => {
  const tags = stored().tags
  await newBill()
  await page.type('3')
  await page.click('.tags-chip')
  await page.click('.tag-name')
  await page.type('Groceries')
  await page.press('Enter')
  await page.waitFor('document.querySelector(".tags-chip")?.getAttribute("aria-label") === "Tags: Groceries"', 'the tag on the bill')
  const made = stored().tags.find(t => t.name === 'Groceries')
  const used = new Set(tags.map(t => t.color >>> 0))
  assert.equal(made.color >>> 0, TAG_COLORS.find(c => !used.has(c >>> 0)) >>> 0)
  await page.press('Escape')
  await page.press('Enter')
  await closed()
  assert.deepEqual(stored().billTags.filter(t => t.billId === lastBill().id), [{ billId: lastBill().id, tagId: made.id }])
})

test('a transfer swapped across currencies keeps the amount that was fixed, as the phone swaps it', async () => {
  const w = new Wallet(stored())
  await newBill()
  await page.press('3', ['Alt'])
  await page.waitFor('document.querySelector(".tab.on")?.textContent === "Transfer"', 'Transfer')
  await page.click('.transfer-pick[data-focus="ed-from"]')
  await page.click('.account-card[data-account="2"]')
  await page.click('.transfer-pick[data-focus="ed-to"]')
  await page.click('.account-card[data-account="4"]')
  await page.type('100')
  await page.click('.swap')
  const turned = swapped(w, { type: 2, accountId: 2, toAccountId: 4, amountCents: 10000, currency: 'AUD', rate: 1, feeCents: 0, toAmountCents: null, categoryId: null })
  assert.equal(await value('document.querySelector(".currency-button").textContent'), 'VND')
  assert.equal(await value('document.querySelector(".transfer-lands").textContent'), `≈ ${w.money(10000, 'AUD')}`)
  await page.press('Enter')
  await closed()
  const bill = lastBill()
  assert.deepEqual([bill.type, bill.accountId, bill.toAccountId, bill.currency, bill.amountCents, bill.toAmountCents], [2, 4, 2, 'VND', turned.amountCents, 10000])
  assert.equal(bill.rate, turned.rate)
})

test('a stored transfer swapped back keeps what the first swap fixed', async () => {
  const stored0 = lastBill()
  assert.equal(stored0.currency, 'VND')
  await page.click(`.bill-row[data-bill="${stored0.id}"]`)
  await opened()
  assert.equal(await value('document.querySelector(".tab.on").textContent'), 'Transfer')
  await page.click('.swap')
  assert.equal(await value('document.querySelector(".currency-button").textContent'), 'AUD')
  assert.equal(await value('document.querySelector(".amount-text").textContent'), '100')
  await page.press('Enter')
  await closed()
  const bill = stored().bills.find(b => b.id === stored0.id)
  assert.deepEqual([bill.accountId, bill.toAccountId, bill.currency, bill.amountCents, bill.toAmountCents, bill.rate], [2, 4, 'AUD', 10000, stored0.amountCents, 1])
})

test('Edit on Income and + on Select Account ask before leaving a bill that holds something', async () => {
  await newBill()
  await page.press('2', ['Alt'])
  await page.type('9')
  await page.click('.edit-tile')
  await page.waitFor('document.querySelector(".sheet .danger-solid")?.textContent === "Discard"', 'the question')
  await page.press('Escape')
  await page.waitFor('!document.querySelector(".sheet")', 'the question gone')
  assert.ok(await value('!!document.querySelector(".editor")'), 'still on the bill')
  await page.click('.account-chip')
  await page.waitFor('document.querySelector(".account-sheet")', 'Select Account')
  await page.click('.account-sheet .sheet-head .icon-button[aria-label="New account"]')
  await page.waitFor('document.querySelector(".sheet .danger-solid")?.textContent === "Discard"', 'the question')
  await page.click('.sheet .danger-solid')
  await closed()
  await page.waitFor('location.hash === "#/accounts/new"', 'New account')
  await page.eval('location.hash = "#/"')
  await page.waitFor('document.querySelectorAll(".bill-row").length > 3', 'Home')
  // An empty bill goes straight there.
  await newBill()
  await page.press('2', ['Alt'])
  await page.click('.edit-tile')
  await closed()
  await page.waitFor('location.hash === "#/categories"', 'Categories')
  await page.eval('location.hash = "#/"')
  await page.waitFor('document.querySelectorAll(".bill-row").length > 3', 'Home')
})

test('a bill being typed is asked about however it is left, and stays as it was unless let go', async () => {
  const before = stored()
  const amount = () => value('document.querySelector(".amount-text").textContent')
  await newBill()
  await page.type('23.4')
  // Escape asks; a second one is Cancel, and leaves the keyboard where it was.
  await page.click('.note-input')
  await page.type('Corner shop')
  await page.press('Escape')
  await asked('Discard this bill?')
  await page.press('Escape')
  await answered()
  assert.equal(await value('document.activeElement.classList.contains("note-input")'), true)
  assert.deepEqual([await amount(), await value('document.querySelector(".note-input").value')], ['23.4', 'Corner shop'])
  // A click beside the editor, and its Close.
  await page.mouse(4, 4)
  await asked('Discard this bill?')
  await page.click('.sheet-foot .text-button')
  await answered()
  await page.click('.editor [aria-label=Close]')
  await asked('Discard this bill?')
  // A click beside the question is Cancel too, not a second way out.
  await page.mouse(4, 4)
  await answered()
  await settle()
  assert.equal(await amount(), '23.4')
  // Going back, or to another page from outside: the page under it stays until it is let go.
  await page.eval('location.hash = "#/calendar"')
  await asked('Discard this bill?')
  assert.equal(await value('document.title'), 'Home · xrnwal')
  assert.doesNotMatch(await value('location.hash'), /calendar/)
  await page.eval('location.hash = "#/reports"')
  await settle()
  assert.equal(await value('document.querySelectorAll(".sheet-veil").length'), 1, 'asked once')
  await page.click('.sheet-foot .text-button')
  await answered()
  assert.equal(await amount(), '23.4')
  await page.eval('location.hash = "#/calendar"')
  await asked('Discard this bill?')
  await page.click('.sheet .danger-solid')
  await closed()
  await page.waitFor('document.title === "Calendar · xrnwal"', 'the page asked for')
  await page.eval('location.hash = "#/"')
  await page.waitFor('document.querySelectorAll(".bill-row").length > 3', 'Home')
  // Escape, then Discard.
  await newBill()
  await page.type('5')
  await discard()
  assert.deepEqual(stored(), before)
})

test('a saved bill asks once something in it changed, and one just looked at closes at once', async () => {
  const before = stored()
  const id = before.bills.find(b => b.note === 'Lunch with team').id
  const open = async () => {
    await page.click(`.bill-row[data-bill="${id}"]`)
    await opened()
    await settle()
  }
  await open()
  await page.press('Escape')
  await closed()
  await open()
  await page.mouse(4, 4)
  await closed()
  await open()
  await page.press('9')
  await page.press('Escape')
  await asked('Discard changes?')
  await page.press('Escape')
  await answered()
  await page.click('.editor .again')
  await asked('Discard changes?')
  await page.press('Escape')
  await answered()
  await discard()
  assert.deepEqual(stored(), before)
})

test('a bill opened filled in closes at once until something in it is changed', async () => {
  const open = async () => {
    await page.eval('import("./editor.js").then(m => m.openEditor(null, { fill: { type: 2, accountId: 2, toAccountId: 1, amountCents: 1250 } }))')
    await opened()
    await settle()
  }
  await open()
  assert.equal(await value('document.querySelector(".amount-text").textContent'), '12.5')
  await page.press('Escape')
  await closed()
  await open()
  await page.click('.swap')
  await page.press('Escape')
  await asked('Discard this bill?')
  await page.click('.sheet .danger-solid')
  await closed()
})

test('a bill typed when the sign-in runs out is there again after signing in, and saves', async () => {
  const before = stored().bills.length
  await newBill()
  await page.type('31.7')
  await page.click('.note-input')
  await page.type('Garden shed')
  await page.call('Network.clearBrowserCookies')
  await page.press('Enter')
  await page.waitFor('document.querySelector("form.signin")', 'the sign-in')
  assert.equal(await value('!!document.querySelector(".editor-veil")'), false)
  assert.equal(await value('(() => { const e = new Event("beforeunload", { cancelable: true }); dispatchEvent(e); return e.defaultPrevented })()'), true, 'the window still asks before closing')
  await page.click('input[name=username]')
  await page.type(USER)
  await page.click('input[name=password]')
  await page.type(LOGIN)
  await page.press('Enter')
  await opened()
  assert.equal(await value('document.querySelector(".amount-text").textContent'), '31.7')
  assert.equal(await value('document.querySelector(".note-input").value'), 'Garden shed')
  assert.equal(stored().bills.length, before)
  await page.press('Enter')
  await closed()
  assert.deepEqual([stored().bills.length, lastBill().amountCents, lastBill().note], [before + 1, 3170, 'Garden shed'])
})

test('the fee needs a paying account first, then reads in the bill\'s currency', async () => {
  await newBill()
  await page.click('.account-chip')
  await page.waitFor('document.querySelector(".no-account")', 'Select Account')
  await page.click('.no-account')
  assert.equal(await value('document.querySelector(".account-chip .chip-text").textContent'), 'No account')
  await page.press('3', ['Alt'])
  await page.click('.fee-chip')
  await toast('Please select an account')
  await page.click('.transfer-pick[data-focus="ed-from"]')
  await page.click('.account-card[data-account="1"]')
  await page.click('.fee-chip')
  await page.waitFor('document.activeElement?.classList.contains("fee-field")', 'the fee field')
  await page.type('3')
  await page.press('Enter')
  assert.equal(await value('document.querySelector(".fee-chip").textContent'), 'Fee $3')
  await page.press('Escape')
  await closed()
})

test('Add again today copies the bill to today, and Undo takes the copy away', async () => {
  const before = stored()
  const source = before.bills.find(b => b.note === 'Lunch with team')
  await page.click(`.bill-row[data-bill="${source.id}"]`)
  await opened()
  await page.click('.editor .again')
  await closed()
  await toast('Added again for today')
  const copy = lastBill()
  assert.deepEqual([copy.categoryId, copy.amountCents, copy.note, copy.accountId], [source.categoryId, source.amountCents, source.note, source.accountId])
  assert.equal(billDay(copy), today)
  await page.click('.toast-action')
  await until(() => !stored().bills.some(b => b.id === copy.id), 'the copy gone')
  assert.deepEqual(stored().bills, before.bills)
})

test('Ctrl+Enter saves and opens the next bill; Alt+1/2/3 switch the tabs; Shift+Backspace and Delete clear', async () => {
  await newBill()
  await page.press('2', ['Alt'])
  await page.waitFor('document.querySelector(".tab.on")?.textContent === "Income"', 'Income')
  await page.type('55')
  await page.press('Backspace', ['Shift'])
  assert.equal(await value('document.querySelector(".amount-text").textContent'), '0')
  await page.type('66')
  await page.press('Delete')
  assert.equal(await value('document.querySelector(".amount-text").textContent'), '0')
  await page.type('77')
  await page.press('Enter', ['Control'])
  await page.waitFor(`document.querySelector(".editor") && document.querySelector(".amount-text").textContent === "0"`, 'the next bill')
  const saved = lastBill()
  assert.deepEqual([saved.type, saved.amountCents], [1, 7700])
  assert.equal(await value('document.querySelector(".tab.on").textContent'), 'Income', 'the next bill stays on its tab')
  await page.press('1', ['Control'])
  await page.waitFor('document.querySelector(".tab.on")?.textContent === "Expenses"', 'Expenses')
  await page.press('3', ['Alt'])
  await page.waitFor('document.querySelector(".tab.on")?.textContent === "Transfer"', 'Transfer')
  await page.press('Escape')
  await closed()
})

test('a bill whose answer is lost on the way back is saved once, however often Enter is pressed', async () => {
  const count = stored().bills.length
  await value(`(() => {
    const read = Response.prototype.text
    let lost = false
    Response.prototype.text = async function () {
      const text = await read.call(this)
      if (lost || !this.url.endsWith('/changes')) return text
      lost = true
      throw new TypeError('Failed to fetch')
    }
  })()`)
  await newBill()
  await page.click('.category[data-category="1"]')
  await page.type('18')
  await page.press('Enter')
  await until(() => stored().bills.length === count + 1, 'the bill on the server')
  await page.waitFor('document.querySelector(".editor .key-ok")?.disabled === false', 'the editor, still open')
  await page.press('Enter')
  await closed()
  assert.equal(stored().bills.length, count + 1)
  assert.equal(lastBill().amountCents, 1800)
})

test('Same time as last, the times of the day and the typed time set the bill\'s time', async () => {
  // A bill at 6:05 in the morning, then the next one offers it.
  await newBill()
  await page.type('4')
  await page.click('.time-field[aria-label=Hour]')
  await page.type('6')
  assert.equal(await value('document.activeElement.getAttribute("aria-label")'), 'Minute', 'on to the minutes')
  await page.type('05')
  if (await value('!!document.querySelector(".ampm")')) {
    await page.type('p')
    assert.equal(await value('document.querySelector(".ampm").textContent'), 'PM')
    await page.type('a')
  }
  await page.press('Enter')
  await closed()
  assert.equal(billMinutes(lastBill()), 6 * 60 + 5)
  await newBill()
  await page.waitFor('document.querySelector(".same-time")', 'Same time as last')
  const shown = await value('document.querySelector(".time-field[aria-label=Minute]").value')
  await page.click('.same-time')
  assert.equal(await value('document.querySelector(".time-field[aria-label=Minute]").value'), '05')
  assert.equal(await value('document.querySelector(".same-time").getAttribute("aria-pressed")'), 'true')
  await page.click('.same-time')
  assert.equal(await value('document.querySelector(".time-field[aria-label=Minute]").value'), shown, 'a second click puts it back')
  // The day's other bills, newest first, each minute once.
  const times = await value('[...document.querySelectorAll(".day-time")].map(b => b.dataset.minutes)')
  assert.ok(times.includes(String(6 * 60 + 5)))
  await page.click(`.day-time[data-minutes="${9 * 60 + 20}"]`)
  await page.type('9')
  await page.press('Enter')
  await closed()
  assert.equal(billMinutes(lastBill()), 9 * 60 + 20)
})

test('note recommendations offer the category\'s notes, narrowed as one is typed', async () => {
  await newBill()
  await page.click('.category[data-category="1"]')
  await page.click('.sub-row .pill[data-category="2"]')
  const notes = await value('[...document.querySelectorAll(".note-pick")].map(b => b.textContent)')
  assert.ok(notes.includes('Flat white'), notes.join())
  await page.click('.note-input')
  await page.type('lun')
  await page.waitFor('[...document.querySelectorAll(".note-pick")].map(b => b.textContent).join() === "Lunch with team"', 'narrowed')
  await page.click('.note-pick')
  assert.equal(await value('document.querySelector(".note-input").value'), 'Lunch with team')
  await discard()
  assert.deepEqual(page.errors, [])
})
