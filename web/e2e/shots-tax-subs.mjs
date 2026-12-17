// Screenshots of the financial year, tax labels, the tax pack and subscriptions (docs/next.md parts 4
// and 5) from the made-up wallet (web/test/sample.mjs's nextDoc) on a throwaway server: Reports on a
// financial year and its picker, Start of Month, the editor's tax label (and, narrow, its chip row
// crowded), Tax labels, the tax pack,
// Subscriptions and one's sheet, at the xrnhub window's page size (1094 × 862) dark and light, a wide
// window and a narrow one.
//
//     node web/e2e/shots-tax-subs.mjs <folder>

import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { plusMonths } from '../lib/periods.js'
import { nextDoc, receiptPng } from '../test/sample.mjs'
import { LOGIN, USER, startServer } from '../test/support.mjs'
import { launch } from './cdp.mjs'

const out = process.argv[2]
if (!out) {
  console.error('usage: node web/e2e/shots-tax-subs.mjs <folder>')
  process.exit(2)
}
mkdirSync(out, { recursive: true })

// The made-up phone and the browser both at +10:00, with no summer time.
const ZONE = 'Pacific/Guam'
const today = Math.floor((Date.now() + 10 * 3600 * 1000) / 86400000)
const WIDTH = 1094
const HEIGHT = 862

const server = await startServer()
const browser = await launch({ width: WIDTH, height: HEIGHT })
try {
  // With a magazine tracked but stopped four months ago, to show Subscriptions' Ended.
  const doc = nextDoc(today)
  const top = Math.max(...doc.bills.map(b => b.id), ...doc.subscriptions.map(s => s.id))
  for (let back = 9; back >= 4; back--) {
    const magazine = { ...doc.bills.find(b => b.note === 'Music'), id: top + 10 - back, atMillis: ((plusMonths(today, -back) * 86400) + 2 * 3600) * 1000, amountCents: 850, note: 'Magazine' }
    delete magazine.taxId
    doc.bills.push(magazine)
  }
  doc.subscriptions.push({ id: top + 20, key: 'magazine', name: 'Magazine', categoryId: 9, cadence: 'MONTHLY', status: 0, recurringId: null })
  await server.phonePut(doc)
  await fetch(`${server.origin}/photos/receipt-1.png`, { method: 'PUT', headers: { Authorization: server.auth }, body: receiptPng() })
  const page = await browser.newPage()
  await page.zone(ZONE)
  const settle = (ms = 300) => new Promise(r => setTimeout(r, ms))
  const size = (width, height) => page.call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
  /** Dark and light; [then] again after each switch, as the page redraws in the other scheme. */
  const both = async (name, then = null) => {
    for (const dark of [true, false]) {
      await page.scheme(dark)
      await settle()
      if (then) await then()
      await page.shot(join(out, `${name}-${dark ? 'dark' : 'light'}.png`))
    }
    await page.scheme(true)
  }
  const open = async (hash, ready) => {
    await page.eval(`location.hash = ${JSON.stringify(hash)}`)
    await page.waitFor(ready, hash)
    await settle()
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

  // Reports on this financial year, and the picker open on the financial years.
  await open('#/reports', 'document.querySelector(".switcher-label")')
  await page.click('.switcher-label')
  await page.waitFor('document.querySelector(".period-pop")', 'the picker')
  await page.click('.pp-kinds [data-kind=fy]')
  await settle(150)
  await both('reports-fy-picker')
  await page.click('.pp-fys .current')
  await page.waitFor('document.querySelector(".switcher-label").textContent.startsWith("FY")', 'the financial year')
  await both('reports-fy')

  await open('#/start-of-month', 'document.querySelector("[data-row=fy-start]")')
  await both('start-of-month')

  await open('#/mine', 'document.querySelector(".tile-section")')
  await both('mine')

  await open('#/tax-labels', 'document.querySelector(".tax-label")')
  await both('tax-labels')

  // The editor on a labelled bill, its label's menu open.
  const course = (await server.phoneGet()).doc.bills.find(b => b.note === 'Online course')
  await open('#/filter/q=Online course', `document.querySelector('.filter-results .bill-row[data-bill="${course.id}"]')`)
  await page.click(`.filter-results .bill-row[data-bill="${course.id}"]`)
  await page.waitFor('document.querySelector(".editor .tax-chip")', 'the editor')
  await settle()
  await both('editor-tax')
  await page.click('.tax-chip')
  await page.waitFor('document.querySelector(".menu")', 'the menu')
  await both('editor-tax-menu')
  await page.press('Escape')
  await page.press('Escape')
  await page.waitFor('!document.querySelector(".editor-veil")', 'the editor to close')

  await open('#/filter', 'document.querySelector(".filter-chips [data-tax]")')
  await page.click('.filter-reset')
  await settle(150)
  await page.click('.filter-chips [data-tax]')
  await settle()
  await both('filter-tax')
  await page.click('.filter-reset')

  await open('#/taxpack', 'document.querySelector(".tax-group")')
  await both('taxpack')

  await open('#/subscriptions', 'document.querySelector(".subs-row")')
  await both('subscriptions')
  await page.click('.subs-row[data-sub="music"]')
  await page.waitFor('document.querySelector(".subs-sheet")', 'its sheet')
  await both('subscription-sheet')
  await page.press('Escape')

  // Wide and narrow.
  await size(1440, 900)
  await open('#/taxpack', 'document.querySelector(".tax-group")')
  await both('wide-taxpack')
  await open('#/subscriptions', 'document.querySelector(".subs-row")')
  await both('wide-subscriptions')

  await size(420, 860)
  // The editor's chip row, narrow: the account chip whole, the tax label shortened; narrower still, its icon.
  await open(`#/filter/q=Online course`, `document.querySelector('.filter-results .bill-row[data-bill="${course.id}"]')`)
  await page.click(`.filter-results .bill-row[data-bill="${course.id}"]`)
  await page.waitFor('document.querySelector(".editor .tax-chip")', 'the editor')
  await both('narrow-editor-tax')
  await size(400, 860)
  await both('narrow-editor-tax-icon')
  await size(420, 860)
  await page.press('Escape')
  await page.waitFor('!document.querySelector(".editor-veil")', 'the editor to close')
  await open('#/taxpack', 'document.querySelector(".tax-group")')
  await both('narrow-taxpack')
  await open('#/subscriptions', 'document.querySelector(".subs-row")')
  await both('narrow-subscriptions')
  await open('#/tax-labels', 'document.querySelector(".tax-label")')
  await both('narrow-tax-labels')
  await open('#/reports', 'document.querySelector(".switcher-label")')
  await page.click('.switcher-label')
  await page.waitFor('document.querySelector(".pp-fys")', 'the picker')
  await both('narrow-fy-picker')

  if (page.errors.length) console.error(page.errors.join('\n'))
  console.log(`shots in ${out}`)
} finally {
  await browser.close()
  await server.stop()
}
