// Screenshots of Analysis from the made-up year (web/test/sample.mjs's richDoc, with two saved views,
// a tax label and a bill entered twice) on a throwaway server: the grid by month and by quarter, a
// cell's bills with some picked, the change in every cell, the saved views, Duplicates, at the
// xrnhub window's page size (1094 × 862) dark and light, a wide window and a narrow one.
//
//     node web/e2e/shots-analysis.mjs <folder>

import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { analysisDoc } from '../test/sample.mjs'
import { LOGIN, USER, startServer } from '../test/support.mjs'
import { launch } from './cdp.mjs'

const out = process.argv[2]
if (!out) {
  console.error('usage: node web/e2e/shots-analysis.mjs <folder>')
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
  await server.phonePut(analysisDoc(today))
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
  const hover = async (selector, fx = 0.5, fy = 0.5) => {
    const b = await page.box(selector)
    await page.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: b.x + b.w * fx, y: b.y + b.h * fy })
    await settle(150)
  }
  const choose = async (button, label) => {
    await page.click(button)
    await page.waitFor('document.querySelector(".menu-item")', 'the menu')
    await page.eval(`[...document.querySelectorAll('.menu-item')].find(b => b.textContent === ${JSON.stringify(label)}).click()`)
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

  await open('#/analysis', 'document.querySelector(".an-grid td.an-cell")')
  await hover('.an-grid tbody tr:nth-child(2) td:nth-last-child(2)')
  await both('grid-month')

  await choose('.an-cols', 'Quarter')
  await settle()
  await page.click('.an-change-toggle')
  await settle()
  await both('grid-quarter-change')
  await page.click('.an-change-toggle')
  await choose('.an-cols', 'Month')
  await settle()

  // A cell's bills, two of them picked.
  await page.click('.an-grid tbody tr:nth-child(2) td:nth-last-child(3)')
  await page.waitFor('document.querySelectorAll(".an-bills .bill-row").length > 2', 'a cell\'s bills')
  await page.eval('document.querySelectorAll(".an-bills .bill-row")[0].dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true }))')
  await page.eval('document.querySelectorAll(".an-bills .bill-row")[2].dispatchEvent(new MouseEvent("click", { bubbles: true, shiftKey: true }))')
  await settle()
  await page.eval('document.querySelector(".an-bills").scrollIntoView({ block: "center" })')
  await both('cell-picked')
  await page.press('Escape')
  await page.press('Escape')
  await settle()

  await open('#/analysis/1', 'document.querySelector(".an-grid td.an-cell") && document.title.startsWith("Analysis")')
  await both('saved-view')

  await open('#/analysis/duplicates', 'document.querySelector(".dup-pair")')
  await both('duplicates')

  // The side panel, in a window wide enough for it.
  await size(1440, 900)
  await open('#/analysis/2', 'document.querySelector(".an-side")')
  await both('wide')

  // Narrow: the views in a row of chips, the grid scrolled to its latest columns.
  await size(700, 900)
  await open('#/analysis', 'document.querySelector(".an-grid td.an-cell") && !document.querySelector(".an-side")')
  await both('narrow')
  await page.click('.an-grid tbody tr:nth-child(2) td:nth-last-child(3)')
  await page.waitFor('document.querySelectorAll(".an-bills .bill-row").length > 1', 'a cell\'s bills')
  await page.eval('document.querySelectorAll(".an-bills .bill-row")[0].dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true }))')
  await page.eval('document.querySelector(".an-bills").scrollIntoView({ block: "center" })')
  await both('narrow-picked')
  await open('#/analysis/duplicates', 'document.querySelector(".dup-pair")')
  await both('narrow-duplicates')

  if (page.errors.length) console.error(page.errors.join('\n'))
  console.log(`shots in ${out}`)
} finally {
  await browser.close()
  await server.stop()
}
