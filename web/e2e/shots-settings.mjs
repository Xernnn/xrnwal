// Screenshots of the settings pages (Appearance, Start of Month, Balance Carryover, Preferences with
// Card Type and Colors, Currencies, Exchange Rate, Export, Import, Data synchronization, Reminders,
// Shops) at the xrnhub window's size, dark and light, and narrow, from the made-up wallet in
// web/test/sample.mjs on a throwaway server.
//
//     node web/e2e/shots-settings.mjs <folder>

import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { richDoc } from '../test/sample.mjs'
import { LOGIN, USER, startServer } from '../test/support.mjs'
import { launch } from './cdp.mjs'

const out = process.argv[2]
if (!out) {
  console.error('usage: node web/e2e/shots-settings.mjs <folder>')
  process.exit(2)
}
mkdirSync(out, { recursive: true })

const ZONE = 'Pacific/Guam'
const today = Math.floor((Date.now() + 10 * 3600 * 1000) / 86400000)

const server = await startServer()
const browser = await launch()
try {
  // A few earlier copies on the server: the wallet as it was, one bill at a time.
  const doc = richDoc(today)
  const bills = doc.bills
  for (const n of [bills.length - 3, bills.length - 1]) await server.phonePut({ ...doc, bills: bills.slice(0, n), billTags: doc.billTags.filter(t => bills.slice(0, n).some(b => b.id === t.billId)) })
  await server.phonePut(doc)
  const page = await browser.newPage()
  await page.zone(ZONE)
  const settle = () => new Promise(r => setTimeout(r, 300))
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

  await page.scheme(true)
  await page.goto(server.base)
  await page.waitFor('document.querySelector("form.signin")', 'sign-in')
  await page.click('input[name=username]')
  await page.type(USER)
  await page.click('input[name=password]')
  await page.type(LOGIN)
  await page.press('Enter')
  await page.waitFor('document.querySelector(".side")', 'the page')

  await open('#/appearance', 'document.querySelector(".accents")', '01-appearance')
  await open('#/start-of-month', 'document.querySelector(".som-grid")', '02-start-of-month')
  await open('#/carryover', 'document.querySelector(".carry-figures")', '03-carryover')
  await open('#/preferences', 'document.querySelector("[data-row=separators]")', '04-preferences')
  await open('#/preferences/card-style', 'document.querySelector(".style-grid")', '05-card-style')
  await open('#/preferences/colors', 'document.querySelector("[data-slot]")', '06-colors')
  await page.click('[data-slot=expenseColor]')
  await page.waitFor('document.querySelector(".colour-sheet")', 'the colour dialog')
  await both('07-colour-dialog')
  await page.press('Escape')
  await open('#/currencies', 'document.querySelector(".rate-row")', '08-currencies')
  await page.click('.rate-row[data-key=USD] .row-more')
  await page.waitFor('document.querySelector(".menu")', 'the menu')
  await page.eval('[...document.querySelectorAll(".menu-item")].find(b => b.textContent.includes("Change rate")).click()')
  await page.waitFor('document.querySelector(".rate-sheet")', 'the rate dialog')
  await both('09-rate-dialog')
  await page.press('Escape')
  await page.click('[data-add]')
  await page.waitFor('document.querySelector(".currency-sheet")', 'the currency list')
  await page.type('eu')
  await both('10-add-currency')
  await page.press('Escape')
  await open('#/exchange', 'document.querySelector(".convert-input")', '11-exchange')
  await open('#/export', 'document.querySelector("[data-save]")', '12-export')
  await page.click('[data-row=categories]')
  await page.waitFor('document.querySelector(".pick-grid")', 'the category choices')
  await page.click('.pick-chip')
  await both('13-export-categories')
  await page.press('Escape')
  await page.eval(`{
    const file = new File([${JSON.stringify('Date,Time,Type,Category,Subcategory,Amount,Currency,Rate,Account,To Account,Fee,Ledger,Tags,Note,In Budget\r\n')} +
      ${JSON.stringify('2026-11-01,12:30:00,Expense,Food,,18.95,AUD,1,Cash,,0,Daily,,Lunch,Yes\r\n2026-11-02,09:00:00,Income,Salary,,650,AUD,1,Cash,,0,Daily,,Pay,Yes\r\n2026-11-04,08:00:00,Expense,Travel,,2400,JPY,,Cash,,0,Daily,,Train,Yes\r\nbad,,,,,x,,,,,,,,,\r\n')}], 'bank.csv', { type: 'text/csv' })
    location.hash = '#/import'
    setTimeout(() => {
      const dt = new DataTransfer()
      dt.items.add(file)
      document.querySelector('[data-drop]').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }))
    }, 100)
  }`)
  await page.waitFor('document.querySelector("[data-figure=found]")', 'the file read')
  await settle()
  await both('14-import')
  await open('#/sync', 'document.querySelector(".compare")', '15-sync')
  await open('#/reminders', 'document.querySelector(".reminder-row")', '16-reminders')
  await open('#/reminders/1', 'document.querySelector(".reminder-form")', '17-reminder-edit')
  await open('#/shops', 'document.querySelector(".shop-row")', '18-shops')
  await open('#/shops/1', 'document.querySelector(".shop-head")', '19-shop')

  await page.call('Emulation.setDeviceMetricsOverride', { width: 700, height: 900, deviceScaleFactor: 1, mobile: false })
  await open('#/preferences', 'document.querySelector("[data-row=separators]")', '20-narrow-preferences')
  await open('#/currencies', 'document.querySelector(".rate-row")', '21-narrow-currencies')
  await open('#/export', 'document.querySelector("[data-save]")', '22-narrow-export')
  await open('#/sync', 'document.querySelector(".compare")', '23-narrow-sync')
  await open('#/reminders/1', 'document.querySelector(".reminder-form")', '24-narrow-reminder')
  await open('#/start-of-month', 'document.querySelector(".som-grid")', '25-narrow-start-of-month')

  if (page.errors.length) console.error(page.errors.join('\n'))
  console.log(`shots in ${out}`)
} finally {
  await browser.close()
  await server.stop()
}
