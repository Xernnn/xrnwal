// Screenshots of Net Assets by kind on Accounts, the Holdings section and list, a priced and a valued
// holding's page, the lot and value sheets, and New holding, at the xrnhub window's page size
// (1094 × 862), dark and light, and narrow (700 px), from the made-up version 4 wallet in
// web/test/sample.mjs on a throwaway server.
//
//     node web/e2e/shots-holdings.mjs <folder>

import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { nextDoc } from '../test/sample.mjs'
import { LOGIN, USER, startServer } from '../test/support.mjs'
import { launch } from './cdp.mjs'

const out = process.argv[2]
if (!out) {
  console.error('usage: node web/e2e/shots-holdings.mjs <folder>')
  process.exit(2)
}
mkdirSync(out, { recursive: true })

// The made-up phone and the browser both at +10:00, with no summer time.
const ZONE = 'Pacific/Guam'
const today = Math.floor((Date.now() + 10 * 3600 * 1000) / 86400000)

const server = await startServer()
const browser = await launch()
try {
  const doc = nextDoc(today)
  // A credit card owing more than the cash, so a month has a part under the line.
  doc.accounts.find(a => a.id === 3).openingCents = -900000
  await server.phonePut(doc)
  const fund = doc.holdings.find(x => x.name === 'Index fund').id
  const car = doc.holdings.find(x => x.name === 'Car').id
  const page = await browser.newPage()
  await page.zone(ZONE)
  const settle = (ms = 350) => new Promise(r => setTimeout(r, ms))
  const both = async name => {
    for (const dark of [true, false]) {
      await page.scheme(dark)
      await settle()
      await page.shot(join(out, `${name}-${dark ? 'dark' : 'light'}.png`))
    }
    await page.scheme(true)
  }
  const one = async name => {
    await settle()
    await page.shot(join(out, `${name}.png`))
  }
  const open = async (hash, ready) => {
    await page.eval(`location.hash = ${JSON.stringify(hash)}`)
    await page.waitFor(ready, hash)
    await settle(150)
  }
  const scrollTo = async selector => {
    await page.eval(`document.querySelector(${JSON.stringify(selector)})?.scrollIntoView({ block: 'start' })`)
    await settle(150)
  }
  const escape = async () => {
    await page.press('Escape')
    await settle(150)
  }

  await page.scheme(true)
  await page.goto(server.base)
  await page.waitFor('document.querySelector("form.signin")', 'sign-in')
  await page.click('input[name=username]')
  await page.type(USER)
  await page.click('input[name=password]')
  await page.type(LOGIN)
  await page.press('Enter')
  await page.waitFor('document.querySelectorAll(".bill-row").length > 3', 'Home')

  await open('#/accounts', 'document.querySelector(".worth-svg")')
  await both('01-accounts')
  await page.click('.worth-plot', { dx: 260 })
  await both('02-accounts-month-picked')
  await scrollTo('.holdings-group')
  await both('03-accounts-holdings')
  await open('#/holdings', 'document.querySelector(".holdings-ticket")')
  await both('04-holdings')
  await open(`#/holdings/${fund}`, 'document.querySelector(".holding-chart .net-svg")')
  await both('05-priced-holding')
  await page.click('.holding-lot')
  await page.waitFor('document.querySelector(".holding-lot-sheet")', 'the lot')
  await both('06-lot-sheet')
  await escape()
  await page.click('[data-action="sell"]')
  await page.waitFor('document.querySelector(".holding-lot-sheet")', 'a sale')
  await both('07-sell-sheet')
  await escape()
  await open(`#/holdings/${car}`, 'document.querySelector(".holding-valuation")')
  await both('08-valued-holding')
  await page.click('.holding-valuation')
  await page.waitFor('document.querySelector(".holding-value-sheet")', 'the value')
  await both('09-value-sheet')
  await escape()
  await open('#/holdings/new', 'document.querySelector(".holding-editor")')
  await page.click('.holding-editor .pl-name')
  await page.type('Global fund')
  await page.click('.holding-symbol')
  await page.type('vas.ax')
  await both('10-new-holding')
  await page.click('.holding-kind[data-kind="3"]')
  await page.waitFor('!document.querySelector(".holding-symbol")', 'Property')
  await both('11-new-valued-holding')
  await open(`#/holdings/${fund}/edit`, 'document.querySelector(".holding-editor")')
  await both('12-edit-holding')

  await page.call('Emulation.setDeviceMetricsOverride', { width: 700, height: 860, deviceScaleFactor: 1, mobile: false })
  await open('#/accounts', 'document.querySelector(".worth-svg")')
  await one('13-narrow-accounts')
  await scrollTo('.holdings-group')
  await one('14-narrow-accounts-holdings')
  await open('#/holdings', 'document.querySelector(".holdings-ticket")')
  await one('15-narrow-holdings')
  await open(`#/holdings/${fund}`, 'document.querySelector(".holding-chart .net-svg")')
  await one('16-narrow-priced-holding')
  await scrollTo('.holding-lots')
  await one('17-narrow-lots')
  await open('#/holdings/new', 'document.querySelector(".holding-editor")')
  await one('18-narrow-new-holding')
  await page.scheme(false)
  await open('#/accounts', 'document.querySelector(".worth-svg")')
  await one('19-narrow-accounts-light')

  if (page.errors.length) console.error(page.errors.join('\n'))
  console.log(`shots in ${out}`)
} finally {
  await browser.close()
  await server.stop()
}
