// Each day's exchange rate on the laptop page (docs/next.md part 2), in headless Chromium against the
// real server on a throwaway folder that fetches nothing (--no-fetch), with a year of made-up rates
// written where its daily job keeps them: the page putting today's rates in the copy but for the one
// typed by hand, a new bill in dollars taking its own day's rate, a typed rate staying through a
// change of day, Manual and Automatic, and a currency's page with its chart.
//
//     node --test web/e2e/rates.e2e.mjs

process.env.TZ = 'Pacific/Guam'

import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { isoDay } from '../lib/periods.js'
import { rateText } from '../lib/settings.js'
import { Wallet } from '../lib/wallet.js'
import { richDoc } from '../test/sample.mjs'
import { LOGIN, USER, startServer } from '../test/support.mjs'
import { launch } from './cdp.mjs'

// The made-up phone and the browser both at +10:00, with no summer time.
const ZONE = 'Pacific/Guam'
const today = Math.floor((Date.now() + 10 * 3600 * 1000) / 86400000)

/** Made-up units per US dollar on [day]: the dollar drifts between A$1.45 and A$1.55. */
const usdOn = day => ({ USD: 1, AUD: Number((1.5 + 0.05 * Math.sin(day / 9)).toFixed(4)), EUR: 0.92, VND: 25000, JPY: 150 })
/** One unit of [code] in AUD on [day], as the server works it out (to 10 significant digits). */
const audOf = (code, day) => Number((usdOn(day).AUD / usdOn(day)[code]).toPrecision(10))

let server
let browser
let page

before(async () => {
  server = await startServer()
  // A year and a month of rates, but for a day with none (a gap the server fills from the day before).
  for (let day = today - 400; day <= today; day++) if (day !== today - 6) server.rates(isoDay(day), usdOn(day))
  const doc = richDoc(today, { settings: { ratesAuto: true, ratesManual: 'VND', ratesUpdatedAt: 0 } })
  await server.phonePut(doc)
  browser = await launch()
  page = await browser.newPage()
  await page.zone(ZONE)
})

after(async () => {
  await browser?.close()
  await server?.stop()
})

const stored = () => server.stored().data
const settingsOf = doc => JSON.parse(doc.settings)
const rateOf = (doc, code) => doc.rates.find(r => r.code === code)?.rate
const settle = (ms = 150) => new Promise(r => setTimeout(r, ms))
const saved = async (check, what) => {
  const until = Date.now() + 6000
  for (;;) {
    try {
      if (check(stored())) return page.drawn()
    } catch {
      // Not written yet.
    }
    if (Date.now() > until) throw new Error(`timed out waiting for ${what}`)
    await settle(50)
  }
}
const open = async (hash, ready) => {
  await page.eval(`location.hash = ${JSON.stringify(hash)}`)
  await page.waitFor(ready, hash)
}
const clickText = async (selector, text) => {
  const found = await page.eval(`(() => { const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find(e => e.textContent.includes(${JSON.stringify(text)})); if (!el) return false; el.click(); return true })()`)
  assert.ok(found, `${selector} "${text}"`)
}
/** "≈ $72.77": what [cents] of a foreign bill come to in the base at [rate], as the editor shows it. */
const estimateOf = (cents, rate) => `≈ ${new Wallet(stored()).money(Math.round(cents * rate))}`
const toastText = () => page.waitFor('document.querySelector(".toast")?.textContent', 'a toast')

test("signed in, the page puts today's rates in the copy, but not over the one typed by hand", async () => {
  const before = stored()
  assert.equal(rateOf(before, 'USD'), 1.52)
  await page.goto(server.base)
  await page.waitFor('document.querySelector("form.signin")', 'sign-in')
  await page.click('input[name=username]')
  await page.type(USER)
  await page.click('input[name=password]')
  await page.type(LOGIN)
  await page.press('Enter')
  await page.waitFor('document.querySelector(".side")', 'the page')
  await saved(doc => settingsOf(doc).ratesUpdatedAt > 0, 'the daily update')
  const after = stored()
  assert.equal(rateOf(after, 'USD'), audOf('USD', today))
  assert.equal(rateOf(after, 'VND'), 0.0000588, 'kept by hand: as typed')
  assert.deepEqual(after.bills.map(b => b.rate), before.bills.map(b => b.rate), 'saved bills keep their own rates')
  // Done for the day: opening the page again writes nothing.
  const stamp = settingsOf(after).ratesUpdatedAt
  await page.eval('location.reload()')
  await page.waitFor('document.querySelector(".side")', 'the page again')
  await settle(600)
  assert.equal(settingsOf(stored()).ratesUpdatedAt, stamp)
})

test("a new bill in dollars takes its own day's rate, and a day's the server lacks takes the day before's", async () => {
  await open('#/', 'document.querySelector(".bill-row")')
  const count = stored().bills.length
  await page.press('n')
  await page.waitFor('document.querySelector(".editor")', 'the editor')
  await page.click('.currency-button')
  await page.waitFor('document.querySelector(".choice[data-currency=USD]")', 'the currencies')
  await page.click('.choice[data-currency=USD]')
  await page.type('50')
  // Four days back, in the date picker (the month before, if it starts there).
  const day = today - 4
  await page.click('.key-date')
  await page.waitFor('document.querySelector(".date-picker")', 'the date picker')
  if (!(await page.eval(`!!document.querySelector('.dp-day[aria-label="${isoDay(day)}"]')`))) await page.click('.date-picker [aria-label="Previous month"]')
  await page.click(`.dp-day[aria-label="${isoDay(day)}"]`)
  const estimate = estimateOf(5000, audOf('USD', day))
  await page.waitFor(`document.querySelector(".editor .estimate")?.textContent === ${JSON.stringify(estimate)}`, `the estimate ${estimate}`)
  await page.press('Enter')
  await saved(doc => doc.bills.length === count + 1, 'the bill')
  const bill = stored().bills.at(-1)
  assert.deepEqual([bill.currency, bill.amountCents, bill.rate], ['USD', 5000, audOf('USD', day)])
  // Moved to the day without rates, it takes the day before's.
  await page.waitFor('!document.querySelector(".editor-veil")', 'the editor to close')
  await page.eval(`location.hash = '#/bill/${bill.id}'`)
  await page.waitFor('document.querySelector(".editor")', 'the bill')
  await page.click('.key-date')
  await page.waitFor('document.querySelector(".date-picker")', 'the date picker')
  const gap = today - 6
  if (!(await page.eval(`!!document.querySelector('.dp-day[aria-label="${isoDay(gap)}"]')`))) await page.click('.date-picker [aria-label="Previous month"]')
  await page.click(`.dp-day[aria-label="${isoDay(gap)}"]`)
  await settle(400)
  await page.press('Enter')
  await saved(doc => doc.bills.find(b => b.id === bill.id).rate === audOf('USD', gap - 1), "the day before's rate")
})

test('a rate typed for a bill stays through a change of day, and Day\'s rate takes it back', async () => {
  await page.waitFor('!document.querySelector(".editor-veil")', 'the editor to close')
  const count = stored().bills.length
  await page.press('n')
  await page.waitFor('document.querySelector(".editor")', 'the editor')
  await page.click('.currency-button')
  await page.waitFor('document.querySelector(".choice[data-currency=USD]")', 'the currencies')
  await page.click('.choice[data-currency=USD]')
  await page.type('20')
  await page.waitFor('!document.querySelector(".editor .estimate").hidden', 'the estimate')
  await page.click('.editor .estimate')
  await page.waitFor('document.activeElement?.classList.contains("bill-rate-input")', 'the rate field')
  assert.equal(await page.eval('document.querySelector(".rate-pop .tag-head").textContent'), '1 USD in AUD')
  await page.type('1,6')
  await page.press('Enter')
  await page.waitFor(`document.querySelector(".editor .estimate").textContent === ${JSON.stringify(estimateOf(2000, 1.6))}`, 'the typed rate')
  await page.click('.key-date')
  await page.waitFor('document.querySelector(".date-picker")', 'the date picker')
  const day = today - 2
  if (!(await page.eval(`!!document.querySelector('.dp-day[aria-label="${isoDay(day)}"]')`))) await page.click('.date-picker [aria-label="Previous month"]')
  await page.click(`.dp-day[aria-label="${isoDay(day)}"]`)
  await settle(300)
  assert.equal(await page.eval('document.querySelector(".editor .estimate").textContent'), estimateOf(2000, 1.6), 'kept through the change of day')
  // Day's rate gives the bill its day's again.
  await page.click('.editor .estimate')
  await page.waitFor('document.querySelector(".rate-pop .day-rate")', "Day's rate")
  await page.click('.rate-pop .day-rate')
  const estimate = estimateOf(2000, audOf('USD', day))
  await page.waitFor(`document.querySelector(".editor .estimate")?.textContent === ${JSON.stringify(estimate)}`, estimate)
  await page.click('.editor .estimate')
  await page.waitFor('document.activeElement?.classList.contains("bill-rate-input")', 'the rate field')
  await page.type('1.6')
  await page.press('Enter')
  await settle()
  await page.press('Enter')
  await saved(doc => doc.bills.length === count + 1, 'the bill')
  assert.deepEqual([stored().bills.at(-1).rate, stored().bills.at(-1).amountCents], [1.6, 2000])
  assert.equal(rateOf(stored(), 'USD'), audOf('USD', today), "a bill's own rate leaves the wallet's alone")
})

test('a currency kept by hand keeps its rate through the update; given back, it takes the server\'s', async () => {
  await page.waitFor('!document.querySelector(".editor-veil")', 'the editor to close')
  await open('#/currencies', 'document.querySelector(".rate-row")')
  assert.equal(await page.eval('document.querySelector(".rate-row[data-key=VND] .manual-mark")?.textContent'), 'Manual')
  assert.equal(await page.eval('!!document.querySelector(".rate-row[data-key=USD] .manual-mark")'), false)
  // A rate typed over USD's keeps it by hand.
  await page.click('.rate-row[data-key=USD] .row-more')
  await page.waitFor('document.querySelector(".menu")', 'the menu')
  await clickText('.menu-item', 'Change rate')
  await page.waitFor('document.activeElement?.classList.contains("rate-input")', 'the rate')
  await page.type('1.7')
  await page.press('Enter')
  await saved(doc => rateOf(doc, 'USD') === 1.7 && settingsOf(doc).ratesManual === 'USD,VND', 'USD typed and kept by hand')
  await page.waitFor('document.querySelector(".rate-row[data-key=USD] .manual-mark")', 'its mark')
  // The refresh on Exchange Rate updates now: neither moves.
  await open('#/exchange', 'document.querySelector("[data-refresh]")')
  const stamp = settingsOf(stored()).ratesUpdatedAt
  await page.click('[data-refresh]')
  assert.equal(await toastText(), 'Rates updated')
  await saved(doc => settingsOf(doc).ratesUpdatedAt > stamp, 'the update')
  assert.equal(rateOf(stored(), 'USD'), 1.7)
  assert.equal(rateOf(stored(), 'VND'), 0.0000588)
  // Manual off on its page: the server's rate at once.
  await open('#/currency/USD', 'document.querySelector("[data-switch=Manual]")')
  await page.click('[data-switch=Manual]')
  await saved(doc => settingsOf(doc).ratesManual === 'VND' && rateOf(doc, 'USD') === audOf('USD', today), "the server's rate")
  // Automatic off: the switch says so, and no update runs.
  await open('#/currencies', 'document.querySelector("[data-switch=Automatic]")')
  assert.equal(await page.eval('document.querySelector("[data-switch=Automatic] .switch").getAttribute("aria-checked")'), 'true')
  await page.click('[data-switch=Automatic]')
  await saved(doc => settingsOf(doc).ratesAuto === false, 'Automatic off')
  await page.waitFor('document.querySelector("[data-switch=Automatic] .switch").getAttribute("aria-checked") === "false"', 'the switch off')
  assert.equal(await page.eval('!!document.querySelector(".manual-mark")'), false, 'no marks while every rate is by hand')
  await page.click('[data-switch=Automatic]')
  await saved(doc => settingsOf(doc).ratesAuto === true, 'Automatic on')
})

test("a currency's page shows its rate over 30 days, a year and every day, and a day picked on the line", async () => {
  await open('#/currencies', 'document.querySelector(".rate-row[data-key=USD]")')
  await page.click('.rate-row[data-key=USD] .rate-main')
  await page.waitFor('location.hash === "#/currency/USD"', 'the currency page')
  await page.waitFor('document.querySelector(".rate-chart .rate-line")', 'the chart')
  const latest = `${rateText(audOf('USD', today))} AUD`
  assert.equal(await page.eval('document.querySelector(".rate-figure").textContent'), latest)
  assert.equal(await page.eval('document.querySelector(".rate-chart").getAttribute("aria-valuemax")'), String(363), 'a year of days, but the gap')
  // 30 days.
  await clickText('.rate-spans .segment', '30 days')
  await page.waitFor('document.querySelector(".rate-chart")?.getAttribute("aria-valuemax") === "28"', '30 days but the gap')
  // A day picked by the keys: the day before.
  await page.eval('document.querySelector(".rate-chart").focus()')
  await page.press('ArrowLeft')
  assert.equal(await page.eval('document.querySelector(".rate-figure").textContent'), `${rateText(audOf('USD', today - 1))} AUD`)
  // Every day the server has.
  await clickText('.rate-spans .segment', 'All')
  await page.waitFor('document.querySelector(".rate-chart")?.getAttribute("aria-valuemax") === "399"', 'every day kept')
  // The rate kept is the copy's.
  assert.ok((await page.eval('document.querySelector("[data-row=rate]").textContent')).includes(rateText(audOf('USD', today))))
  assert.deepEqual(page.errors, [])
})
