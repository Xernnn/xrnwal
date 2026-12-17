// Screenshots of Home (each kind of period, Upcoming, the checklist cards, the card styles), the
// Filter page with filters set, and the Calendar on a month from the 25th, at the xrnhub window's page
// size (1094 × 862), dark and light, and narrow, from the made-up rich wallet on a throwaway server.
//
//     node web/e2e/shots-home.mjs <folder>

import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { richDoc } from '../test/sample.mjs'
import { LOGIN, USER, startServer } from '../test/support.mjs'
import { launch } from './cdp.mjs'

const out = process.argv[2]
if (!out) {
  console.error('usage: node web/e2e/shots-home.mjs <folder>')
  process.exit(2)
}
mkdirSync(out, { recursive: true })

// The made-up phone and the browser both at +10:00, with no summer time.
const ZONE = 'Pacific/Guam'
const today = Math.floor((Date.now() + 10 * 3600 * 1000) / 86400000)

/** The rich wallet with [settings] changed, as the phone would send it. */
function walletWith(settings = {}) {
  const doc = richDoc(today)
  doc.settings = JSON.stringify({ ...JSON.parse(doc.settings), ...settings })
  return doc
}

const server = await startServer()
const browser = await launch()
try {
  await server.phonePut(walletWith())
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
  const go = async (hash, ready, what) => {
    await page.eval(`location.hash = ${JSON.stringify(hash)}`)
    await page.waitFor(ready, what)
  }
  /** The phone writes a newer copy; the page is opened again on it. */
  const phoneWrites = async settings => {
    const cur = server.stored()
    await server.phonePut(walletWith(settings), `"${cur.version}"`, cur.tag)
    const hash = await page.eval('location.hash')
    // A page at the same address with only another hash would never load again: leave it first.
    await page.goto('about:blank')
    await page.goto(server.base + hash)
    await page.waitFor('document.querySelector(".shell")', 'the page')
  }

  await page.scheme(true)
  await page.goto(server.base)
  await page.waitFor('document.querySelector("form.signin")', 'sign-in')
  await page.click('input[name=username]')
  await page.type(USER)
  await page.click('input[name=password]')
  await page.type(LOGIN)
  await page.press('Enter')
  await page.waitFor('document.querySelector(".upcoming-row")', 'Home with Upcoming')
  await both('01-home-month')

  await page.eval('document.querySelector(".upcoming").scrollIntoView({ block: "center" })')
  await both('02-home-upcoming')
  await page.eval('document.querySelector(".main").scrollTop = 0')

  // Week and year, through the picker.
  await page.click('.switcher-label')
  await page.waitFor('document.querySelector(".period-picker")', 'the picker')
  await both('03-picker-month')
  await page.click('.pp-kinds .segment:nth-child(1)')
  await settle()
  await both('04-picker-week')
  await page.click('.pp-week.current')
  await page.waitFor('document.querySelector(".switcher-label").textContent.startsWith("Week")', 'a week')
  await both('05-home-week')
  await page.click('.switcher-label')
  await page.waitFor('document.querySelector(".period-picker")', 'the picker')
  await page.click('.pp-kinds .segment:nth-child(3)')
  await settle()
  await both('06-picker-year')
  await page.click('.pp-month.current')
  await page.waitFor('/^\\d{4}$/.test(document.querySelector(".switcher-label").textContent)', 'a year')
  await both('07-home-year')
  await page.press('ArrowLeft')
  await settle()
  await both('08-home-last-year')
  await page.click('.switcher-label')
  await page.waitFor('document.querySelector(".period-picker")', 'the picker')
  await page.click('.pp-kinds .segment:nth-child(2)')
  await page.click('.pp-now')
  await page.waitFor('document.querySelector(".upcoming-row")', 'this month')

  await page.click('.search-input')
  await page.type('flat white')
  await settle()
  await both('09-home-search')
  await page.click('.search-filter')
  await page.waitFor('document.querySelector(".filter-panel")', 'the Filter')
  await both('10-filter-words')

  await page.eval('{ const s = document.querySelector(".search-input"); s.value = ""; s.dispatchEvent(new Event("input")); s.blur() }')
  await page.click('.filter-chip[data-type="0"]')
  await page.click('.filter-chip[data-category="1"]')
  await page.click('.filter-chip[data-preset="0"]')
  await page.click('.filter-chip[data-account="1"]')
  await page.eval('document.querySelector(".main").scrollTop = 0')
  await settle()
  await both('11-filter-set')

  await go('#/calendar', 'document.querySelector(".cal-day.on")', 'the Calendar')
  await both('12-calendar')

  // The phone moves the month's start to the 25th, and the weekend rule Forward.
  await phoneWrites({ startDay: 25, belonging: 1, cardStyle: 3 })
  await page.waitFor('document.querySelector(".cal-day.on")', 'the Calendar')
  await both('13-calendar-25th')
  await page.press('ArrowLeft')
  await page.press('ArrowUp')
  await settle()
  await both('14-calendar-keys')
  await go('#/', 'document.querySelector(".summary")', 'Home')
  await both('15-home-style3')

  await phoneWrites({ startDay: 1, belonging: 0, cardStyle: 2 })
  await both('16-home-style2')
  await phoneWrites({ cardStyle: 4 })
  await both('17-home-style4')
  await phoneWrites({ cardStyle: 1 })

  await page.call('Emulation.setDeviceMetricsOverride', { width: 700, height: 900, deviceScaleFactor: 1, mobile: false })
  await go('#/', 'document.querySelector(".home")', 'Home')
  await settle()
  await both('18-narrow-home')
  await go('#/filter', 'document.querySelector(".filter-pills")', 'the Filter')
  await both('19-narrow-filter')
  await page.click('.filter-pill[data-pill="categories"]')
  await page.waitFor('document.querySelector(".filter-pop")', 'the choices')
  await both('20-narrow-filter-category')
  await page.press('Escape')
  await page.click('.filter-pill[data-pill="amount"]')
  await page.waitFor('document.querySelector(".filter-pop")', 'the choices')
  await both('21-narrow-filter-amount')
  await page.press('Escape')
  await go('#/calendar', 'document.querySelector(".cal-day.on")', 'the Calendar')
  await both('22-narrow-calendar')

  await page.call('Emulation.setDeviceMetricsOverride', { width: 420, height: 860, deviceScaleFactor: 1, mobile: false })
  await go('#/', 'document.querySelector(".home")', 'Home')
  await settle()
  await both('23-phone-home')
  await go('#/calendar', 'document.querySelector(".cal-day.on")', 'the Calendar')
  await both('24-phone-calendar')

  if (page.errors.length) console.error(page.errors.join('\n'))
  console.log(`shots in ${out}`)
} finally {
  await browser.close()
  await server.stop()
}
