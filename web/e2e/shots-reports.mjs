// Screenshots of Reports from the made-up year (web/test/sample.mjs's richDoc) on a throwaway
// server: each kind of period, a filter, every chart with a point picked by the pointer, a category's
// bills, at the xrnhub window's page size (1094 × 862) dark and light, whole pages, and narrow.
//
//     node web/e2e/shots-reports.mjs <folder>

import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { richDoc } from '../test/sample.mjs'
import { LOGIN, USER, startServer } from '../test/support.mjs'
import { launch } from './cdp.mjs'

const out = process.argv[2]
if (!out) {
  console.error('usage: node web/e2e/shots-reports.mjs <folder>')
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
  await server.phonePut(richDoc(today))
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
  /** The whole page, as tall as Reports runs. */
  const whole = async (name, width = WIDTH, schemes = [true, false]) => {
    await page.eval('document.querySelector(".main").scrollTop = 0')
    const tall = await page.eval('document.querySelector(".main").scrollHeight + 40')
    await size(width, Math.max(HEIGHT, tall))
    for (const dark of schemes) {
      await page.scheme(dark)
      await settle(400)
      await page.shot(join(out, `${name}-${dark ? 'dark' : 'light'}.png`))
    }
    await page.scheme(true)
    await size(width, HEIGHT)
    await settle()
  }
  /** The pointer over [selector] at [fx] across and [fy] down it. */
  const hover = async (selector, fx = 0.5, fy = 0.5) => {
    const b = await page.box(selector)
    await page.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: b.x + b.w * fx, y: b.y + b.h * fy })
    await settle(150)
  }
  const scrollTo = async selector => {
    await page.eval(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({ block: 'start' }); document.querySelector('.main').scrollTop -= 14`)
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

  await page.eval('location.hash = "#/reports"')
  await page.waitFor('document.querySelector(".trend-svg") && document.querySelector(".heat-svg")', 'Reports')
  await both('01-month')
  await whole('02-month-whole')

  // A point of each chart, as the pointer finds it.
  await both('03-trend-hover', () => hover('.trend-chart .trend-frame', 0.42, 0.5))
  await scrollTo('[data-card=pace]')
  await hover('.pace-chart', 0.3, 0.5)
  await page.shot(join(out, '04-pace-hover-dark.png'))
  await hover('.heat-chart', 0.3, 0.45)
  await page.shot(join(out, '05-daily-hover-dark.png'))
  await scrollTo('[data-card=flow]')
  await hover('.flow-chart', 0.35, 0.5)
  await hover('.mix-chart', 0.2, 0.5)
  await page.shot(join(out, '06-flow-mix-hover-dark.png'))
  await scrollTo('[data-card=expenses]')
  await hover('[data-card=expenses] .pie-chart', 0.5, 0.3)
  await page.shot(join(out, '07-pie-hover-dark.png'))
  await page.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 2, y: 2 })

  // The trend scrolled, and Income.
  await page.eval('document.querySelector(".main").scrollTop = 0')
  await page.click('.fit-toggle')
  await page.waitFor('document.querySelector(".trend-frame.scroll")', 'the scrolled trend')
  await settle()
  await page.click('.trend-head .segment:nth-child(2)')
  await settle()
  await both('08-trend-scrolled-income')
  await page.click('.fit-toggle')
  await page.click('.trend-head .segment:nth-child(1)')

  // Week, year and a custom span, from the period's picker.
  const kind = async (label, then) => {
    await page.click('.switcher-label')
    await page.waitFor('document.querySelector(".period-pop")', 'the picker')
    await page.eval(`[...document.querySelectorAll('.pp-kinds .segment')].find(b => b.textContent === ${JSON.stringify(label)}).click()`)
    await settle(100)
    await then()
    await page.waitFor('!document.querySelector(".period-pop")', 'the picker to close')
    await page.waitFor('document.querySelector(".trend-svg")', 'the trend')
    await settle()
  }
  await kind('Week', () => page.click('.pp-week.current'))
  await whole('09-week-whole', WIDTH, [true])
  await kind('Year', () => page.click('.pp-years .current'))
  await whole('10-year-whole')
  await kind('Custom', async () => {
    const from = new Date((today - 75) * 86400000).toISOString().slice(0, 10)
    const to = new Date(today * 86400000).toISOString().slice(0, 10)
    await page.eval(`(() => { const [a, b] = document.querySelectorAll('.pp-custom input'); a.value = ${JSON.stringify(from)}; b.value = ${JSON.stringify(to)} })()`)
    await page.click('.pp-custom .solid')
  })
  await whole('11-custom-whole', WIDTH, [true])

  // Back to this month; the filter sheet, then a filter set.
  await kind('Month', () => page.click('.pp-now'))
  await page.press('f')
  await page.waitFor('document.querySelector(".filter-sheet")', 'the filter')
  await page.click('[data-filter="accounts-2"]')
  await page.click('[data-filter="accounts-1"]')
  await both('12-filter-sheet')
  await page.press('Enter')
  await page.waitFor('document.querySelector(".filter-chips")', 'the chips')
  await settle()
  await both('13-filtered')
  await whole('14-filtered-whole', WIDTH, [true])
  await page.click('.filter-reset')
  await settle()

  // A ranking row opens its bills.
  await page.click('[data-card=expenses] .rank-row')
  await page.waitFor('document.querySelector(".category-bills .bill-row")', "the category's bills")
  await both('15-category')
  await page.press('Escape')
  await page.waitFor('document.querySelector("[data-card=top]")', 'Reports')

  // The top ten.
  await scrollTo('[data-card=top]')
  await both('16-top')

  // Narrow: one column, in the phone's order.
  await size(700, HEIGHT)
  await page.eval('document.querySelector(".main").scrollTop = 0')
  await settle(400)
  await both('17-narrow')
  await whole('18-narrow-whole', 700)
  await size(420, HEIGHT)
  await settle(400)
  await whole('19-phone-width-whole', 420, [true])

  if (page.errors.length) console.error(page.errors.join('\n'))
  console.log(`shots in ${out}`)
} finally {
  await browser.close()
  await server.stop()
}
