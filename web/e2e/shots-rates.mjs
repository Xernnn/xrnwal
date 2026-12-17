// Screenshots of each day's exchange rate on the page (docs/next.md part 2): Currencies with Automatic
// and a currency kept by hand, a currency's page over a year, 30 days and every day, the bill's own
// rate in the editor, and Exchange Rate with its refresh, at the xrnhub window's size, dark and light,
// and narrow, from the made-up wallet in web/test/sample.mjs and made-up rates on a throwaway server.
//
//     node web/e2e/shots-rates.mjs <folder>

import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { isoDay } from '../lib/periods.js'
import { richDoc } from '../test/sample.mjs'
import { LOGIN, USER, startServer } from '../test/support.mjs'
import { launch } from './cdp.mjs'

const out = process.argv[2]
if (!out) {
  console.error('usage: node web/e2e/shots-rates.mjs <folder>')
  process.exit(2)
}
mkdirSync(out, { recursive: true })

const ZONE = 'Pacific/Guam'
const today = Math.floor((Date.now() + 10 * 3600 * 1000) / 86400000)
// Made-up units per US dollar: the Australian dollar wanders, the euro drifts, the dong creeps up.
const usdOn = day => ({
  USD: 1,
  AUD: Number((1.52 + 0.04 * Math.sin(day / 23) + 0.015 * Math.sin(day / 5)).toFixed(4)),
  EUR: Number((0.92 + 0.02 * Math.cos(day / 31)).toFixed(4)),
  VND: 24000 + (day % 1000) * 1.5,
  JPY: 150
})

const server = await startServer()
for (let day = today - 1020; day <= today; day++) server.rates(isoDay(day), usdOn(day))
const doc = richDoc(today, { settings: { ratesAuto: true, ratesManual: 'VND', ratesUpdatedAt: 0 } })
doc.rates.push({ code: 'EUR', rate: 1.65, sort: 2 })
await server.phonePut(doc)
const browser = await launch()
try {
  const page = await browser.newPage()
  await page.zone(ZONE)
  const settle = (ms = 300) => new Promise(r => setTimeout(r, ms))
  const both = async name => {
    for (const dark of [true, false]) {
      await page.scheme(dark)
      await settle()
      await page.shot(join(out, `${name}-${dark ? 'dark' : 'light'}.png`))
    }
    await page.scheme(true)
  }
  const open = async (hash, ready, name) => {
    await page.eval(`location.hash = ${JSON.stringify(hash)}`)
    await page.waitFor(ready, hash)
    await settle()
    await both(name)
  }
  const pages = async prefix => {
    await open('#/currencies', 'document.querySelector(".rate-row[data-key=VND] .manual-mark")', `${prefix}1-currencies`)
    await open('#/currency/USD', 'document.querySelector(".rate-chart .rate-line")', `${prefix}2-currency-year`)
    await page.eval('[...document.querySelectorAll(".rate-spans .segment")].find(b => b.textContent === "30 days").click()')
    await page.waitFor('document.querySelector(".rate-chart")?.getAttribute("aria-valuemax") === "29"', '30 days')
    await page.eval('document.querySelector(".rate-chart").focus()')
    for (let i = 0; i < 6; i++) await page.press('ArrowLeft')
    await both(`${prefix}3-currency-30-days`)
    await page.eval('[...document.querySelectorAll(".rate-spans .segment")].find(b => b.textContent === "All").click()')
    await page.waitFor('document.querySelector(".rate-chart")?.getAttribute("aria-valuemax") > 300', 'all')
    await both(`${prefix}4-currency-all`)
    await open('#/currency/VND', 'document.querySelector(".rate-chart .rate-line")', `${prefix}5-currency-manual`)
    await open('#/exchange', 'document.querySelector("[data-refresh]")', `${prefix}6-exchange`)
    await open('#/', 'document.querySelector(".bill-row")', `${prefix}7-home`)
    await page.press('n')
    await page.waitFor('document.querySelector(".editor")', 'the editor')
    await page.click('.currency-button')
    await page.waitFor('document.querySelector(".choice[data-currency=USD]")', 'the currencies')
    await page.click('.choice[data-currency=USD]')
    await page.type('84.5')
    await page.waitFor('!document.querySelector(".editor .estimate").hidden', 'the estimate')
    await page.click('.editor .estimate')
    await page.waitFor('document.activeElement?.classList.contains("bill-rate-input")', 'the rate')
    await page.type('1.6')
    await page.press('Enter')
    await page.click('.editor .estimate')
    await page.waitFor('document.querySelector(".rate-pop .day-rate")', "the typed rate's pop")
    await both(`${prefix}8-bill-rate`)
    await page.press('Escape')
    await page.press('Escape')
    await settle()
    if (await page.eval('!!document.querySelector(".sheet")')) await page.eval('[...document.querySelectorAll(".sheet-foot button")].find(b => b.textContent === "Discard")?.click()')
    await page.waitFor('!document.querySelector(".editor-veil")', 'the editor to close')
  }

  await page.scheme(true)
  await page.goto(server.base)
  await page.waitFor('document.querySelector("form.signin")', 'sign-in')
  await page.click('input[name=username]')
  await page.type(USER)
  await page.click('input[name=password]')
  await page.type(LOGIN)
  await page.press('Enter')
  await page.waitFor('document.querySelector(".side")', 'the page')
  await settle(800)
  await pages('')
  await page.call('Emulation.setDeviceMetricsOverride', { width: 420, height: 900, deviceScaleFactor: 1, mobile: false })
  await pages('narrow-')
  console.log(`saved in ${out}`)
} finally {
  await browser.close()
  await server.stop()
}
