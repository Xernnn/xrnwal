// Screenshots of Accounts, My Ledgers, Category, Tags and Checklist with their editors, at the xrnhub
// window's page size (1094 × 862), dark and light, and narrow (700 px), from the made-up wallet in
// web/test/sample.mjs on a throwaway server.
//
//     node web/e2e/shots-manage.mjs <folder>

import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { richDoc } from '../test/sample.mjs'
import { LOGIN, USER, startServer } from '../test/support.mjs'
import { launch } from './cdp.mjs'

const out = process.argv[2]
if (!out) {
  console.error('usage: node web/e2e/shots-manage.mjs <folder>')
  process.exit(2)
}
mkdirSync(out, { recursive: true })

// The made-up phone and the browser both at +10:00, with no summer time.
const ZONE = 'Pacific/Guam'
const today = Math.floor((Date.now() + 10 * 3600 * 1000) / 86400000)

const server = await startServer()
const browser = await launch()
try {
  await server.phonePut(richDoc(today))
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

  await open('#/accounts', 'document.querySelector(".net-svg")')
  await both('01-accounts')
  await page.click('.net-plot', { dx: 120 })
  await page.click('.account-row[data-account="2"]', { button: 'right' })
  await page.waitFor('document.querySelector(".menu")', 'the menu')
  await both('02-accounts-menu')
  await escape()
  await page.click('.topbar .icon-button')
  await both('03-accounts-hidden')
  await page.click('.topbar .icon-button')

  await open('#/accounts/1', 'document.querySelector(".account-card")')
  await both('04-account')
  await page.click('.bill-row.adjustment')
  await page.waitFor('document.querySelector(".adjust-sheet")', 'Details')
  await both('05-correction-details')
  await escape()
  await page.click('.page-head [aria-label="Balance Correction"]')
  await page.waitFor('document.querySelector(".sheet input")', 'the dialog')
  await both('06-balance-correction')
  await escape()

  await open('#/accounts/new', 'document.querySelector(".type-row")')
  await both('07-add-account-types')
  await page.click('.type-row[data-preset="0-5"]')
  await page.waitFor('document.querySelector(".account-form")', 'the form')
  await page.type('Travel card')
  await page.click('[data-focus="account-balance"]')
  await page.type('1250.5')
  await both('08-add-account-form')
  await open('#/accounts/4/edit', 'document.querySelector(".account-form")')
  await both('09-edit-account')

  await open('#/ledgers', 'document.querySelector(".ledger-card")')
  await both('10-ledgers')
  await open('#/ledgers/1', 'document.querySelector(".ledger-side")')
  await both('11-ledger')
  await open('#/ledgers/new', 'document.querySelector(".ledger-form")')
  await page.click('[data-focus="ledger-name"]')
  await page.type('House')
  await page.click('.cover-choice:nth-child(3)')
  await both('12-new-ledger')

  await open('#/categories', 'document.querySelector(".cat-tile")')
  await page.click('.cat-tile[data-category="1"] .cat-main')
  await page.waitFor('document.querySelector(".sub-panel")', 'the panel')
  await both('13-categories')
  await page.click('.sub-tile[data-category="2"]')
  await page.waitFor('document.querySelector(".category-sheet")', 'the editor')
  await both('14-category-edit')
  await escape()
  await page.click('.cat-tabs .segment:nth-child(2)')
  await both('15-categories-income')
  await page.click('.page-head [aria-label="New category"]')
  await page.waitFor('document.querySelector(".category-sheet")', 'the editor')
  await both('16-category-new')
  await escape()

  await open('#/tags', 'document.querySelector(".tag-item")')
  await both('17-tags')
  await page.click('.tag-item[data-tag="1"]')
  await page.waitFor('document.querySelector(".tag-sheet")', 'the editor')
  await both('18-tag-edit')
  await escape()

  await open('#/checklists', 'document.querySelector(".item-row")')
  await both('19-checklists')
  await open('#/checklists/1', 'document.querySelector(".item-row")')
  await page.click('.item-row[data-item="3"] .item-text')
  await page.waitFor('document.querySelector(".item-edit")', 'editing')
  await both('20-checklist-editing')
  await escape()

  await page.call('Emulation.setDeviceMetricsOverride', { width: 700, height: 860, deviceScaleFactor: 1, mobile: false })
  await open('#/accounts', 'document.querySelector(".net-svg")')
  await one('21-narrow-accounts')
  await open('#/accounts/2', 'document.querySelector(".account-card")')
  await one('22-narrow-account')
  await open('#/accounts/2/edit', 'document.querySelector(".account-form")')
  await one('23-narrow-edit-account')
  await open('#/ledgers', 'document.querySelector(".ledger-card")')
  await one('24-narrow-ledgers')
  await open('#/categories', 'document.querySelector(".cat-tile")')
  await page.click('.cat-tabs .segment:nth-child(1)')
  await page.click('.cat-tile[data-category="3"] .cat-main')
  await one('25-narrow-categories')
  await open('#/checklists', 'document.querySelector(".checklist-row")')
  await one('26-narrow-checklists')
  await open('#/checklists/2', 'document.querySelector(".item-row")')
  await one('27-narrow-checklist')
  await open('#/tags', 'document.querySelector(".tag-item")')
  await one('28-narrow-tags')

  if (page.errors.length) console.error(page.errors.join('\n'))
  console.log(`shots in ${out}`)
} finally {
  await browser.close()
  await server.stop()
}
