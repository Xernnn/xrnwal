// Screenshots of the bill editor at the xrnhub window's page size (1094 × 862), dark and light, and
// narrow (700 px), from the made-up wallet in web/test/sample.mjs on a throwaway server.
//
//     node web/e2e/shots-editor.mjs <folder>

import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { EXPENSE_CATEGORIES } from '../lib/seed.js'
import { receiptPng, richDoc } from '../test/sample.mjs'
import { LOGIN, USER, startServer } from '../test/support.mjs'
import { launch } from './cdp.mjs'

const out = process.argv[2]
if (!out) {
  console.error('usage: node web/e2e/shots-editor.mjs <folder>')
  process.exit(2)
}
mkdirSync(out, { recursive: true })

// The made-up phone and the browser both at +10:00, with no summer time.
const ZONE = 'Pacific/Guam'
const today = Math.floor((Date.now() + 10 * 3600 * 1000) / 86400000)

const server = await startServer()
const browser = await launch()
try {
  // The made-up wallet with the phone's starting expense categories added, as a wallet has them.
  const doc = richDoc(today, { settings: { noteSuggestions: true } })
  let next = Math.max(...doc.categories.map(c => c.id)) + 1
  for (const [name, icon] of EXPENSE_CATEGORIES) {
    if (!doc.categories.some(c => c.type === 0 && c.name === name)) doc.categories.push({ id: next++, type: 0, name, icon, parentId: null, active: true, sort: next })
  }
  await server.phonePut(doc)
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
  const size = (width, height) => page.call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
  const open = async (what = 'n') => {
    if (what === 'n') await page.press('n')
    else await page.click(what)
    await page.waitFor('document.querySelector(".editor")', 'the editor')
    await settle()
  }
  const shut = async () => {
    await page.eval('document.querySelector(".editor-veil") && document.querySelector(".editor .icon-button[aria-label=Close]").click()')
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
  await page.waitFor('document.querySelectorAll(".bill-row").length > 3', 'Home')

  // A new expense: templates, the Food grid with its subcategories, a sum typed, note picks.
  await open()
  await page.type('12.5+3')
  await page.click('.category[data-category="1"]')
  await both('01-new-expense')
  await page.click('.tags-chip')
  await page.click('.tag-option[data-tag="1"]')
  await page.click('.tag-name')
  await page.type('Groceries')
  await both('02-tags')
  await page.press('Enter')
  await page.press('Escape')
  await page.click('.account-chip')
  await settle()
  await both('03-accounts')
  await page.press('Escape')
  await page.click('.bill-ledger')
  await both('04-ledger')
  await page.press('Escape')
  await page.click('.currency-button')
  await both('05-currency')
  await page.press('Escape')
  await page.click('.key-date')
  await both('06-date')
  await page.press('Escape')
  await shut()

  // A transfer across currencies, then swapped; the fee.
  await open()
  await page.press('3', ['Alt'])
  await page.click('.transfer-pick[data-focus="ed-to"]')
  await page.click('.account-card[data-account="4"]')
  await page.type('100')
  await both('07-transfer')
  await page.click('.swap')
  await both('08-transfer-swapped')
  await page.click('.fee-chip')
  await page.waitFor('document.activeElement?.classList.contains("fee-field")', 'the fee field')
  await page.type('2000')
  await both('09-fee')
  await page.press('Escape')
  await shut()

  // Income, with its Edit tile; a long amount.
  await open()
  await page.press('2', ['Alt'])
  await page.type('1234567890.55')
  await both('10-income-long-amount')
  await shut()

  // A bill saved, and the next one offers its time; the day's other times.
  await open()
  await page.click('.template-chip[data-template="1"]')
  await page.click('.time-field[aria-label=Hour]')
  await page.type('8')
  await page.press('Enter')
  await page.waitFor('!document.querySelector(".editor-veil")', 'saved')
  await open()
  await both('11-same-time')
  await shut()

  // A bill with a photo, edited; the photo large.
  await open('.bill-row[data-bill="13"]')
  await page.waitFor('document.querySelector(".photo-thumb img")?.naturalWidth > 0', 'the photo')
  await both('12-edit-with-photo')
  await page.click('.photo-thumb')
  await page.waitFor('document.querySelector(".photo-large")?.naturalWidth > 0', 'the large photo')
  await both('13-photo')
  await page.press('Escape')
  await shut()

  // The keyboard: Tab to the categories, arrows through them.
  await open()
  for (let i = 0; i < 6; i++) await page.press('Tab')
  await page.press('ArrowRight')
  await page.press('ArrowDown')
  await page.type('23')
  await both('17-keyboard')
  await shut()

  // Narrow.
  await size(700, 862)
  await settle()
  await open()
  await page.type('42')
  await both('14-narrow-expense')
  await page.press('3', ['Alt'])
  await both('15-narrow-transfer')
  await shut()
  await size(420, 820)
  await settle()
  await open()
  await page.type('8.4')
  await both('16-phone-width')
  await shut()

  if (page.errors.length) console.error(page.errors.join('\n'))
} finally {
  await browser.close()
  await server.stop()
}
