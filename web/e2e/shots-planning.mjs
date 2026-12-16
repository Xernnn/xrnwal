// Screenshots of the Budget, Savings Plan and Recurring Transactions pages and their editors and
// sheets, at the xrnhub window's page size (1094 × 862), dark and light, and narrow (700 wide), from
// the made-up wallet in web/test/sample.mjs on a throwaway server.
//
//     node web/e2e/shots-planning.mjs <folder>

import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { monthStart, richDoc } from '../test/sample.mjs'
import { LOGIN, USER, startServer } from '../test/support.mjs'
import { launch } from './cdp.mjs'

const out = process.argv[2]
if (!out) {
  console.error('usage: node web/e2e/shots-planning.mjs <folder>')
  process.exit(2)
}
mkdirSync(out, { recursive: true })

const ZONE = 'Pacific/Guam'
const today = Math.floor((Date.now() + 10 * 3600 * 1000) / 86400000)

/** richDoc with more category budgets and Rollover on since last month, for fuller pages. */
function wallet() {
  const doc = richDoc(today)
  const settings = JSON.parse(doc.settings)
  const last = new Date(monthStart(today, 1) * 86400000)
  settings.rolloverFrom = `${last.getUTCFullYear()}-${String(last.getUTCMonth() + 1).padStart(2, '0')}`
  doc.settings = JSON.stringify(settings)
  doc.budgets.push({ id: 3, categoryId: 3, amountCents: 6000 }, { id: 4, categoryId: 4, amountCents: 129000 }, { id: 5, categoryId: 5, amountCents: 2000 })
  return doc
}

const server = await startServer()
const browser = await launch()
const widths = { wide: 1094, narrow: 700 }
try {
  await server.phonePut(wallet())
  const page = await browser.newPage()
  await page.zone(ZONE)
  const settle = () => new Promise(r => setTimeout(r, 300))
  let size = 'wide'
  const both = async name => {
    for (const dark of [true, false]) {
      await page.scheme(dark)
      await settle()
      await page.shot(join(out, `${name}-${size}-${dark ? 'dark' : 'light'}.png`))
    }
    await page.scheme(true)
  }
  const visit = async (hash, selector) => {
    await page.eval(`location.hash = ${JSON.stringify(hash)}`)
    await page.waitFor(`document.querySelector(${JSON.stringify(selector)})`, hash)
    await page.eval('document.querySelector(".main").scrollTop = 0')
  }
  const closeAll = async () => {
    for (let i = 0; i < 3; i++) if (await page.eval('!!document.querySelector(".sheet-veil, .popover")')) await page.press('Escape')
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

  for (const s of ['wide', 'narrow']) {
    size = s
    await page.call('Emulation.setDeviceMetricsOverride', { width: widths[s], height: 862, deviceScaleFactor: 1, mobile: false })
    await visit('#/budget', '.pl-month')
    await both('01-budget')
    await page.click('.pl-budget-edit')
    await page.waitFor('document.querySelector(".pl-amount-sheet")', 'the amount sheet')
    await both('02-budget-amount')
    await closeAll()
    await page.click('.pl-cb[data-budget="1"]', { button: 'right' })
    await page.waitFor('document.querySelector(".menu")', 'the menu')
    await both('03-budget-menu')
    await closeAll()

    await visit('#/savings', '.pl-plan')
    await both('04-savings')
    await visit('#/savings/1', '.pl-progress')
    await both('05-plan-fixed')
    await page.press('d')
    await page.waitFor('document.querySelector(".pl-deposit-sheet")', 'the deposit sheet')
    await both('06-deposit')
    await closeAll()
    await visit('#/savings/2', '.pl-progress')
    await both('07-plan-increment')
    await visit('#/savings/3', '.pl-progress')
    await both('08-plan-flexible')
    await visit('#/savings/new/INCREMENT', '.pl-editor')
    await page.click('.pl-name')
    await page.type('52 weeks')
    await page.click('.pl-amount-input')
    await page.type('10')
    await both('09-plan-new-increment')
    await visit('#/savings/new/FLEXIBLE', '.pl-editor')
    await both('10-plan-new-flexible')
    await visit('#/savings/1/edit', '.pl-editor')
    await both('11-plan-edit')

    await visit('#/recurring', '.pl-rule')
    await both('12-recurring')
    await visit('#/recurring/1', '.pl-rule')
    await both('13-rule')
    await visit('#/recurring/new', '.pl-editor')
    await both('14-rule-new')
    await page.click('.pl-pick-category')
    await page.waitFor('document.querySelector(".pl-category-sheet")', 'categories')
    await both('15-rule-category')
    await page.click('.pl-category[data-category="7"]')
    await page.click('.pl-amount-input')
    await page.type('20')
    await page.click('.pl-row[data-row="account"]')
    await page.waitFor('document.querySelector(".pl-account-sheet")', 'accounts')
    await both('16-rule-account')
    await page.click('.pl-account[data-account="2"]')
    await page.click('.pl-row[data-row="start"]')
    await page.waitFor('document.querySelector(".date-picker")', 'the date picker')
    await page.click('.dp-head .icon-button[aria-label="Previous month"]')
    await page.click('.dp-day[aria-label$="-01"]')
    await page.click('.pl-save')
    await page.waitFor('document.querySelector(".pl-past")', 'the past-dates question')
    await both('17-rule-past')
    await closeAll()
    await page.click('.pl-tabs .segment:nth-child(2)')
    await both('18-rule-transfer')
    await visit('#/recurring/2/edit', '.pl-editor')
    await both('19-rule-edit-weekly')
  }

  if (page.errors.length) console.error(page.errors.join('\n'))
  console.log(`shots in ${out}`)
} finally {
  await browser.close()
  await server.stop()
}
