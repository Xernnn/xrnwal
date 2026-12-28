// The settings pages in headless Chromium against the real server on a throwaway folder, with the
// made-up wallet: a preference changed and Home's figures following it, the look, the start of the
// month, rates added, reordered, refused and rebased, a CSV exported and read back in, an earlier
// copy gone back to and undone, reminders and shops, each checked against the copy stored.
//
//     node --test web/e2e/settings.e2e.mjs

process.env.TZ = 'Pacific/Guam'

import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { exportBills, exportQuery, writeBills } from '../lib/csv.js'
import { moneyFormat } from '../lib/money.js'
import { monthOf } from '../lib/periods.js'
import { converted, monthPreview, reminderStart } from '../lib/settings.js'
import { argb, Wallet } from '../lib/wallet.js'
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
})

after(async () => {
  await browser?.close()
  await server?.stop()
})

const stored = () => server.stored().data
const settingsOf = doc => JSON.parse(doc.settings)
const settle = () => new Promise(r => setTimeout(r, 150))
const open = async (hash, ready) => {
  await page.eval(`location.hash = ${JSON.stringify(hash)}`)
  await page.waitFor(ready, hash)
}
/** Clicks the first [selector] whose text holds [text], as a person would pick it from a list. */
const clickText = async (selector, text) => {
  const found = await page.eval(`(() => { const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find(e => e.textContent.includes(${JSON.stringify(text)})); if (!el) return false; el.click(); return true })()`)
  assert.ok(found, `${selector} "${text}"`)
}
const saved = async (check, what) => {
  const until = Date.now() + 5000
  for (;;) {
    try {
      if (check(stored())) return page.drawn()
    } catch {
      // Not written yet.
    }
    if (Date.now() > until) throw new Error(`timed out waiting for ${what}`)
    await new Promise(r => setTimeout(r, 50))
  }
}
const mainText = () => page.eval('document.querySelector(".main").innerText')
const toastText = () => page.waitFor('document.querySelector(".toast")?.textContent', 'a toast')

/** Home's Expenses, Income and Balance as the phone would show them for this copy. */
function homeFigures(doc) {
  const w = new Wallet(doc)
  const p = w.home(monthOf(today, w.rules), w.defaultLedger, today)
  return [w.money(p.expense), w.money(p.income), w.money(p.balance)]
}

test('signed in, the settings pages open from their addresses', async () => {
  await page.goto(server.base)
  await page.waitFor('document.querySelector("form.signin")', 'sign-in')
  await page.click('input[name=username]')
  await page.type(USER)
  await page.click('input[name=password]')
  await page.type(LOGIN)
  await page.press('Enter')
  await page.waitFor('document.querySelector(".side")', 'the page')
  // Downloads are caught here, never saved: each file's name and text is kept to be read.
  await page.eval(`{
    window.__files = []
    const made = new Map()
    const create = URL.createObjectURL.bind(URL)
    URL.createObjectURL = blob => { const url = create(blob); made.set(url, blob); return url }
    HTMLAnchorElement.prototype.click = function () { if (this.download) window.__files.push({ name: this.download, blob: made.get(this.href) }) }
  }`)
  for (const [hash, ready] of [['#/appearance', '.accents'], ['#/start-of-month', '.som-grid'], ['#/carryover', '.carry-figures'], ['#/preferences', '[data-row=separators]'],
    ['#/preferences/card-style', '.style-grid'], ['#/preferences/colors', '[data-slot]'], ['#/currencies', '.rate-row'], ['#/exchange', '.convert-input'], ['#/export', '[data-save]'],
    ['#/import', '[data-drop]'], ['#/sync', '.copy-list, .panel.empty'], ['#/reminders', '.reminder-row'], ['#/shops', '.shop-row']]) {
    await open(hash, `document.querySelector(${JSON.stringify(ready)})`)
  }
  assert.deepEqual(page.errors, [])
})

test("a preference changed is stored as the phone's setting, and Home's figures follow it", async () => {
  await open('#/preferences', 'document.querySelector("[data-row=separators]")')
  await page.click('[data-row=separators]')
  await page.waitFor('document.querySelector(".choice")', 'the choices')
  await clickText('.choice', '$1.000,01')
  await saved(doc => settingsOf(doc).separators === 1, 'separators')
  await page.click('[data-switch="Show base currency symbol"]')
  await saved(doc => settingsOf(doc).showBaseSymbol === false, 'no symbol')
  await page.click('[data-row=card-style]')
  await page.waitFor('document.querySelector("[data-style=\'3\']")', 'the card styles')
  await page.click('[data-style="3"]')
  await saved(doc => settingsOf(doc).cardStyle === 3, 'style 3')
  const doc = stored()
  assert.deepEqual(settingsOf(doc).laterSetting ?? null, settingsOf(richDoc(today)).laterSetting ?? null, 'settings the page does not know stay')
  await open('#/', 'document.querySelectorAll(".bill-row").length > 3')
  const shown = await mainText()
  for (const figure of homeFigures(doc)) assert.ok(shown.includes(figure), `Home shows ${figure}`)
  assert.ok(homeFigures(doc).some(f => f.includes(',')), 'in the comma format')
  // The colours: one picked and confirmed, then all four back as they were.
  await open('#/preferences/colors', 'document.querySelector("[data-slot]")')
  await page.click('[data-slot=expenseColor]')
  await page.waitFor('document.querySelector(".colour-sheet")', 'the colour dialog')
  await page.click('.colour-sheet .swatch[aria-label="#6c9bef"]')
  await clickText('.colour-sheet .sheet-foot button', 'Confirm')
  await saved(doc => settingsOf(doc).expenseColor === 0xff6c9bef, 'the new colour')
  // The server stores it a moment before the page has its answer and draws it: waited for, not read at once.
  await page.waitFor(`getComputedStyle(document.documentElement).getPropertyValue("--expense").trim() === ${JSON.stringify(argb(0xff6c9bef))}`, 'the new colour on the page')
  await page.click('[aria-label="Reset colors"]')
  await saved(doc => settingsOf(doc).expenseColor === 0xffff3b30 && settingsOf(doc).incomeArrowColor === 0xff00d639, 'colours reset')
})

test("the look is this laptop's own; the accent is the wallet's", async () => {
  const phoneTheme = settingsOf(stored()).themeMode
  await open('#/appearance', 'document.querySelector(".accents")')
  await page.click('[data-theme-choice=light]')
  await page.waitFor('document.documentElement.dataset.theme === "light"', 'light')
  assert.equal(await page.eval('localStorage.getItem("xrnwal.theme")'), '"light"')
  await page.click('[data-theme-choice=system]')
  await page.waitFor('!document.documentElement.dataset.theme', 'the system look')
  await page.click('[data-accent="1"]')
  await saved(doc => settingsOf(doc).accent === 1, 'the accent')
  await page.waitFor('getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() === "#4F9DFF"', 'the accent on the page')
  assert.equal(settingsOf(stored()).themeMode, phoneTheme, "the phone's own look is left alone")
})

test('Start of Month: the day, weekend rule and month named, previewed as they place the months', async () => {
  await open('#/start-of-month', 'document.querySelector(".som-grid")')
  await page.click('[data-row=start-day]')
  await page.waitFor('document.querySelector(".day-grid")', 'the days')
  await clickText('.day-choice', '25')
  await saved(doc => settingsOf(doc).startDay === 25, 'start day 25')
  await page.click('[data-row=belonging]')
  await page.waitFor('document.querySelector(".choice")', 'the choices')
  await clickText('.choice', 'Start date next month')
  await saved(doc => settingsOf(doc).belonging === 1, 'next month')
  await settle()
  const want = monthPreview(settingsOf(stored()), today)
  assert.deepEqual(await page.eval('[...document.querySelectorAll(".som-range")].map(r => [r.querySelector(".som-range-name").textContent, r.querySelector(".som-range-days").textContent])'),
    want.map(m => [m.label, m.text]))
  await page.click('[data-row=start-day]')
  await page.waitFor('document.querySelector(".day-grid")', 'the days')
  await clickText('.day-choice', '1')
  await saved(doc => settingsOf(doc).startDay === 1, 'back to the 1st')
  await page.click('[data-row=belonging]')
  await page.waitFor('document.querySelector(".choice")', 'the choices')
  await clickText('.choice', 'Start date this month')
  await saved(doc => settingsOf(doc).belonging === 0, 'this month')
})

test('a currency is added with its rate, dragged into order, refused when in use, and made the base', async () => {
  await open('#/currencies', 'document.querySelector(".rate-row")')
  await page.click('[data-add]')
  await page.waitFor('document.querySelector(".currency-sheet input")', 'the currency list')
  await page.click('.currency-sheet input')
  await page.type('euro')
  await page.press('Enter')
  await page.waitFor('document.activeElement?.classList.contains("rate-input")', 'the rate')
  assert.equal(await page.eval('document.querySelector(".rate-sheet .field-problem").textContent'), '', 'the Enter that picked the currency is not taken for the rate')
  await page.type('1,65')
  await page.press('Enter')
  await saved(doc => doc.rates.some(r => r.code === 'EUR' && r.rate === 1.65 && r.sort === 2), 'EUR at 1.65, last')
  await page.waitFor('document.querySelectorAll(".rate-row").length === 3', 'three rows')
  // Alt+Down moves USD down one; a drag by its handle puts EUR first.
  await page.eval('document.querySelector(".rate-row[data-key=USD] .rate-main").focus()')
  await page.press('ArrowDown', ['Alt'])
  await saved(doc => new Wallet(doc).rates.map(r => r.code).join() === 'VND,USD,EUR', 'USD moved down')
  await page.waitFor('document.querySelector(".rate-row").dataset.key === "VND"', 'the list redrawn')
  const grip = await page.box('.rate-row[data-key=EUR] .drag-handle')
  const top = await page.box('.rate-row[data-key=VND]')
  const x = grip.x + grip.w / 2
  await page.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y: grip.y + grip.h / 2 })
  await page.call('Input.dispatchMouseEvent', { type: 'mousePressed', x, y: grip.y + grip.h / 2, button: 'left', buttons: 1, clickCount: 1 })
  for (const y of [grip.y - 20, top.y + 20, top.y + 4]) await page.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'left', buttons: 1 })
  await page.call('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y: top.y + 4, button: 'left', buttons: 0, clickCount: 1 })
  await saved(doc => new Wallet(doc).rates.map(r => r.code).join() === 'EUR,VND,USD', 'EUR dragged first')
  // The dong wallet is kept in VND: the phone's words, and nothing changes.
  await page.waitFor('document.querySelector(".rate-row").dataset.key === "EUR"', 'the list redrawn')
  await page.click('.rate-row[data-key=VND] .row-more')
  await page.waitFor('document.querySelector(".menu")', 'the menu')
  await clickText('.menu-item', 'Remove')
  assert.equal(await toastText(), 'VND is in use, so it cannot be removed')
  assert.ok(stored().rates.some(r => r.code === 'VND'))
  // Converted as the phone's converter does.
  await page.eval('{ const i = document.querySelector(".convert-input[data-code=USD]"); i.value = "250"; i.dispatchEvent(new Event("input")) }')
  const w = new Wallet(stored())
  const f = moneyFormat(w.settings.separators, w.settings.decimals)
  assert.equal(await page.eval('document.querySelector(".convert-input[data-code=EUR]").value'), converted('250', 'USD', 'EUR', c => w.rate(c), f))
  // A new base, through the phone's question; every rate and bill rebased.
  const before = stored()
  await page.click('[data-row=base]')
  await page.waitFor('document.querySelector(".currency-sheet input")', 'the currency list')
  await page.click('.currency-sheet input')
  await page.type('USD')
  await page.press('Enter')
  await page.waitFor('document.querySelector(".sheet-title")?.textContent === "Change base currency to USD?"', 'the question')
  await settle()
  assert.equal(settingsOf(stored()).baseCurrency, 'AUD', 'asked, not yet answered')
  await clickText('.sheet-foot button', 'Change')
  await saved(doc => settingsOf(doc).baseCurrency === 'USD', 'USD the base')
  const after = stored()
  assert.deepEqual(after.rates.map(r => r.code).sort(), ['AUD', 'EUR', 'VND'])
  assert.equal(after.rates.find(r => r.code === 'AUD').rate, 1.0 / 1.52)
  assert.ok(after.bills.every((b, i) => b.rate === (b.currency === 'USD' ? 1.0 : before.bills[i].rate / 1.52)))
  // And back, so the rest runs in dollars of home.
  await page.waitFor('document.querySelector("[data-row=base]")?.textContent.includes("USD")', 'the page redrawn')
  await page.click('[data-row=base]')
  await page.waitFor('document.querySelector(".currency-sheet input")', 'the currency list')
  await page.click('.currency-sheet input')
  await page.type('AUD')
  await page.press('Enter')
  await page.waitFor('document.querySelector(".sheet-title")?.textContent === "Change base currency to AUD?"', 'the question')
  await clickText('.sheet-foot button', 'Change')
  await saved(doc => settingsOf(doc).baseCurrency === 'AUD', 'AUD again')
})

test('an export is the file the phone writes, and read back in it adds only what is missing', async () => {
  await open('#/export', 'document.querySelector("[data-save]")')
  await page.click('[data-save]')
  await page.waitFor('window.__files.length === 1', 'the file')
  // Read as bytes: Blob.text() would drop the byte-order mark the phone writes.
  const [name, text] = await page.eval('(async () => [window.__files[0].name, new TextDecoder("utf-8", { ignoreBOM: true }).decode(await window.__files[0].blob.arrayBuffer())])()')
  const w = new Wallet(stored())
  assert.equal(name, `xrnwal-${new Date(today * 86400000).toISOString().slice(0, 10)}.csv`)
  assert.equal(text, writeBills(w, exportBills(w, exportQuery(w, today))))
  assert.ok(text.startsWith('\uFEFFDate,Time,Type,Category'))
  // The phone deletes three bills meanwhile; the file read back adds those three and no others.
  const full = stored()
  const gone = full.bills.slice(0, 3).map(b => b.id)
  await server.phonePut({ ...full, bills: full.bills.slice(3), billTags: full.billTags.filter(t => !gone.includes(t.billId)) })
  await open('#/import', 'document.querySelector("[data-drop]")')
  await page.eval(`{
    const dt = new DataTransfer()
    dt.items.add(new File([${JSON.stringify(text)}], 'xrnwal.csv', { type: 'text/csv' }))
    document.querySelector('[data-drop]').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }))
  }`)
  await page.waitFor('document.querySelector("[data-import]")', 'the import button')
  const count = w.bills.filter(b => Math.floor((b.atMillis + b.offsetSeconds * 1000) / 86400000) <= today).length
  assert.equal(await page.eval('document.querySelector("[data-figure=found] .row-value").textContent'), String(count))
  await page.click('[data-import]')
  await page.waitFor('document.querySelector("[data-finished]")', 'the import')
  assert.equal(await page.eval('document.querySelector("[data-finished]").textContent'), `Added 3 bills. ${count - 3} were already here.`)
  const back = stored()
  assert.equal(back.bills.length, full.bills.length)
  const key = b => `${b.atMillis}|${b.amountCents}|${b.note}|${b.type}|${b.currency}|${b.rate}`
  assert.deepEqual(back.bills.map(key).sort(), full.bills.map(key).sort())
  // The template comes down as the phone's.
  await page.click('[data-template]')
  await page.waitFor('window.__files.length === 2', 'the template')
  assert.equal(await page.eval('window.__files[1].name'), 'xrnwal-template.csv')
})

test('a file with a currency the wallet has no rate for is held until the rate is added', async () => {
  await open('#/import', 'document.querySelector("[data-drop]")')
  const file = 'Date,Amount,Currency,Note,Category\r\n2026-11-08,-1200,JPY,Ramen,Travel\r\n'
  await page.eval(`{
    const dt = new DataTransfer()
    dt.items.add(new File([${JSON.stringify(file)}], 'yen.csv', { type: 'text/csv' }))
    document.querySelector('[data-drop]').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }))
  }`)
  await page.waitFor('document.querySelector("[data-figure=no-rate]")', 'the missing rate')
  assert.equal(await page.eval('!!document.querySelector("[data-import]")'), false, 'no import without a rate')
  await page.click('[data-figure=no-rate]')
  await page.waitFor('document.activeElement?.classList.contains("rate-input")', 'the rate')
  await page.type('0.0102')
  await page.press('Enter')
  await saved(doc => doc.rates.some(r => r.code === 'JPY' && r.rate === 0.0102), 'the yen rate')
  await page.waitFor('document.querySelector("[data-import]")', 'the import button')
  await page.click('[data-import]')
  await saved(doc => doc.bills.some(b => b.note === 'Ramen' && b.currency === 'JPY' && b.rate === 0.0102 && b.amountCents === 120000), 'the yen bill')
  const doc = stored()
  assert.ok(doc.categories.some(c => c.name === 'Travel' && c.type === 0 && c.parentId === null), 'its new category')
})

test('the wallet goes back to an earlier copy, which the server keeps the replaced one of, and Undo returns it', async () => {
  await open('#/sync', 'document.querySelector(".copy-list")')
  const now = stored()
  // The copy the phone wrote with three bills fewer.
  const kept = await (await fetch(`${server.origin}/versions`, { headers: { Authorization: server.auth } })).json()
  const id = kept.find(c => c.by === 'Phone' && c.bills < now.bills.length - 1)?.id ?? null
  assert.ok(id, 'the smaller copy is kept')
  const earlier = await (await fetch(`${server.origin}/versions/${id}`, { headers: { Authorization: server.auth } })).json()
  await page.click(`[data-copy="${id}"]`)
  await page.waitFor('document.querySelector("[data-go-back]") && !document.querySelector("[data-go-back]").disabled', 'the copy read')
  await page.click('[data-go-back]')
  await page.waitFor('document.querySelector(".sheet-title")?.textContent === "Go back to this copy?"', 'the question')
  await clickText('.sheet-foot button', 'Go back')
  await saved(doc => doc.bills.length === earlier.bills.length, 'the earlier copy')
  assert.deepEqual(stored(), earlier)
  assert.equal(await toastText(), 'Copy restoredUndo')
  const list = await (await fetch(`${server.origin}/versions`, { headers: { Authorization: server.auth } })).json()
  assert.ok(list.some(c => c.bills === now.bills.length && c.by === 'Laptop'), 'what it held is kept under Earlier copies')
  await page.eval('[...document.querySelectorAll(".toast-action")].find(b => b.textContent === "Undo").click()')
  await saved(doc => doc.bills.length === now.bills.length, 'back as it was')
  assert.deepEqual(stored(), now)
})

test('an earlier copy that cannot be read says so and is asked for once, until it is chosen again', async () => {
  await open('#/sync', 'document.querySelectorAll("[data-copy]").length > 2 && document.querySelector("[data-go-back]")')
  const cut = offline => page.call('Network.emulateNetworkConditions', { offline, latency: 0, downloadThroughput: -1, uploadThroughput: -1 })
  const last = await page.eval('[...document.querySelectorAll("[data-copy]")].at(-1).dataset.copy')
  await page.eval(`window.asks = 0; new PerformanceObserver(l => { window.asks += l.getEntries().filter(e => e.name.includes('/versions/')).length }).observe({ type: 'resource' })`)
  await page.call('Network.enable')
  await cut(true)
  try {
    await page.eval(`document.querySelector('[data-copy="${last}"]').click()`)
    await page.waitFor('document.querySelector(".copy-head + .muted")?.textContent === "Can\'t reach the server"', 'why it is not there')
    await new Promise(r => setTimeout(r, 500))
    assert.ok(await page.eval('window.asks') <= 1, `asked ${await page.eval('window.asks')} times`)
  } finally {
    await cut(false)
  }
  await page.eval(`document.querySelector('[data-copy="${last}"]').click()`)
  await page.waitFor('document.querySelector(".compare")', 'the copy read')
  assert.deepEqual(page.errors, [])
})

test('a reminder is made on a picked weekday, switched off, and deleted from its menu', async () => {
  await open('#/reminders/new', 'document.querySelector(".reminder-form")')
  await page.click('[data-focus=reminder-name]')
  await page.type('Week ahead')
  await clickText('.reminder-form .segment', 'Weekly')
  await page.waitFor('document.querySelector(".weekday-pick")', 'the weekdays')
  await clickText('.weekday-pick .segment', 'Mon')
  await clickText('.preset-line .pill', 'Check your budget')
  await page.click('[data-save]')
  await saved(doc => doc.reminders.some(r => r.name === 'Week ahead'), 'the reminder')
  const made = stored().reminders.find(r => r.name === 'Week ahead')
  assert.deepEqual({ ...made, id: 0 }, { id: 0, name: 'Week ahead', minuteOfDay: 1200, repeat: 1, title: 'Check your budget', body: 'See how this month is going', enabled: true, startEpochDay: reminderStart(1, 1, today) })
  await page.waitFor(`document.querySelector('[data-reminder="${made.id}"] .switch')`, 'its row')
  await page.click(`[data-reminder="${made.id}"] .switch`)
  await saved(doc => doc.reminders.find(r => r.id === made.id)?.enabled === false, 'off')
  await page.click(`[data-reminder="${made.id}"] .reminder-time`, { button: 'right' })
  await page.waitFor('document.querySelector(".menu")', 'the menu')
  await clickText('.menu-item', 'Delete')
  await saved(doc => !doc.reminders.some(r => r.id === made.id), 'deleted')
  // Escape leaves an edit unsaved.
  await open('#/reminders/1', 'document.querySelector(".reminder-form")')
  await page.click('[data-focus=reminder-name]')
  await page.type(' later')
  await page.press('Escape')
  await page.waitFor('!document.querySelector(".reminder-form")', 'the editor closed')
  assert.equal(stored().reminders.find(r => r.id === 1).name, 'Evening')
})

test("a shop's name, switches and account change as on the phone", async () => {
  await open('#/shops/1', 'document.querySelector(".shop-head")')
  await page.click('[data-switch="Record by itself"]')
  await saved(doc => doc.shops[0].byItself === true && doc.shops[0].declined === false, 'by itself')
  await page.click('[data-switch="Counted in the budget"]')
  await saved(doc => doc.shops[0].inBudget === false, 'not in the budget')
  await page.eval('{ const i = document.querySelector(".shop-name"); i.focus(); i.select() }')
  await page.type('The Corner')
  await page.press('Enter')
  await saved(doc => doc.shops[0].name === 'The Corner' && doc.shops[0].key === 'corner cafe', 'renamed')
  await page.click('[data-row=account]')
  await page.waitFor('document.querySelector(".choice")', 'the accounts')
  await clickText('.choice', 'Savings')
  await saved(doc => doc.shops[0].type === 2 && doc.shops[0].otherAccountId === 6, 'a transfer')
  await page.waitFor('!document.querySelector("[data-row=category]")', 'no category for a transfer')
  assert.deepEqual(page.errors, [])
})
