// Screenshots of the laptop page at the xrnhub window's page size (1094 × 862), dark and light, and
// one narrow, from the made-up wallet in web/test/sample.mjs on a throwaway server.
//
//     node web/e2e/shots.mjs <folder>

import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { receiptPng, sampleDoc } from '../test/sample.mjs'
import { LOGIN, USER, startServer } from '../test/support.mjs'
import { launch } from './cdp.mjs'

const out = process.argv[2]
if (!out) {
  console.error('usage: node web/e2e/shots.mjs <folder>')
  process.exit(2)
}
mkdirSync(out, { recursive: true })

// The made-up phone and the browser both at +10:00, with no summer time.
const ZONE = 'Pacific/Guam'
const today = Math.floor((Date.now() + 10 * 3600 * 1000) / 86400000)

const server = await startServer()
const browser = await launch()
try {
  await server.phonePut(sampleDoc(today))
  await fetch(`${server.origin}/photos/receipt-1.png`, { method: 'PUT', headers: { Authorization: server.auth }, body: receiptPng() })
  const page = await browser.newPage()
  await page.zone(ZONE)
  const settle = () => new Promise(r => setTimeout(r, 350))
  const both = async name => {
    for (const dark of [true, false]) {
      await page.scheme(dark)
      await settle()
      await page.shot(join(out, `${name}-${dark ? 'dark' : 'light'}.png`))
    }
    await page.scheme(true)
  }

  await page.scheme(true)
  await page.goto(server.base)
  await page.waitFor('document.querySelector("form.signin")', 'sign-in')
  await both('01-sign-in')
  await page.click('input[name=username]')
  await page.type(USER)
  await page.click('input[name=password]')
  await page.type(LOGIN)
  await page.press('Enter')
  await page.waitFor('document.querySelectorAll(".bill-row").length > 3', 'Home')
  await both('02-home')

  await page.click('.search-input')
  await page.type('coffee')
  await settle()
  await both('03-search')
  await page.eval('{ const s = document.querySelector(".search-input"); s.value = ""; s.dispatchEvent(new Event("input")); s.blur() }')

  await page.press('n')
  await page.waitFor('document.querySelector(".editor")', 'the editor')
  await page.type('12.5+3')
  await page.click('.category[data-category="1"]')
  await both('04-add-expense')
  await page.click('.tab:nth-child(3)')
  await both('05-add-transfer')
  await page.press('Escape')

  await page.click('.bill-row[data-bill="13"]')
  await page.waitFor('document.querySelector(".photo-thumb img")?.naturalWidth > 0', 'the photo')
  await both('06-edit-with-photo')
  await page.press('Escape')

  await page.eval('location.hash = "#/accounts"')
  await page.waitFor('document.querySelector(".ticket")', 'Accounts')
  await both('07-accounts')
  await page.eval('location.hash = "#/accounts/1"')
  await page.waitFor('document.querySelector(".account-ticket")', 'Cash')
  await both('08-account')
  await page.eval('location.hash = "#/reports"')
  await page.waitFor('document.querySelector(".ranking")', 'Reports')
  await both('09-reports')
  await page.eval('location.hash = "#/budget"')
  await page.waitFor('document.querySelector(".budget-card")', 'Budget')
  await both('10-budget')

  await page.call('Emulation.setDeviceMetricsOverride', { width: 420, height: 860, deviceScaleFactor: 1, mobile: false })
  await page.eval('location.hash = "#/"')
  await page.waitFor('document.querySelector(".home")', 'Home')
  await both('11-narrow-home')
  await page.press('n')
  await page.waitFor('document.querySelector(".editor")', 'the editor')
  await both('12-narrow-editor')

  if (page.errors.length) console.error(page.errors.join('\n'))
  console.log(`shots in ${out}`)
} finally {
  await browser.close()
  await server.stop()
}
