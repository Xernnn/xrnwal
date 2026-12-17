// Screenshots of split bills and people on the laptop page at the xrnhub window's page size
// (1094 × 862), dark and light, and narrow (700 px), from the made-up version-4 wallet in
// web/test/sample.mjs (nextDoc) on a throwaway server: Accounts with the people, a person's page,
// Settle, a split bill open, Split being typed, Share, Paid by, and the bill rows.
//
//     node web/e2e/shots-splits.mjs <folder>

import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { EXPENSE_CATEGORIES } from '../lib/seed.js'
import { nextDoc, receiptPng } from '../test/sample.mjs'
import { LOGIN, USER, startServer } from '../test/support.mjs'
import { launch } from './cdp.mjs'

const out = process.argv[2]
if (!out) {
  console.error('usage: node web/e2e/shots-splits.mjs <folder>')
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
  let next = Math.max(...doc.categories.map(c => c.id)) + 1
  for (const [name, icon] of EXPENSE_CATEGORIES) {
    if (!doc.categories.some(c => c.type === 0 && c.name === name)) doc.categories.push({ id: next++, type: 0, name, icon, parentId: null, active: true, sort: next })
  }
  await server.phonePut(doc)
  await fetch(`${server.origin}/photos/receipt-1.png`, { method: 'PUT', headers: { Authorization: server.auth }, body: receiptPng() })
  const sam = doc.accounts.find(a => a.name === 'Sam')
  const supermarket = doc.bills.find(b => b.note === 'Supermarket')

  const page = await browser.newPage()
  await page.zone(ZONE)
  const settle = (ms = 350) => new Promise(r => setTimeout(r, ms))
  const both = async name => {
    for (const dark of [true, false]) {
      await page.scheme(dark)
      await settle()
      await page.shot(join(out, `page-${name}-${dark ? 'dark' : 'light'}.png`))
    }
    await page.scheme(true)
  }
  const size = (width, height) => page.call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
  const shut = async () => {
    await page.eval('document.querySelector(".editor-veil") && document.querySelector(".editor .icon-button[aria-label=Close]").click()')
    await page.waitFor('!document.querySelector(".editor-veil")', 'the editor to close')
  }
  const go = async (hash, ready) => {
    await page.eval(`location.hash = ${JSON.stringify(hash)}`)
    await page.waitFor(ready, hash)
    await settle()
  }
  const openBill = async id => {
    await page.click(`.bill-row[data-bill="${id}"]`)
    await page.waitFor('document.querySelector(".editor")', 'the editor')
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

  for (const [width, tag] of [[1094, ''], [700, '-narrow']]) {
    await size(width, 862)
    await go('#/', 'document.querySelectorAll(".bill-row").length > 3')
    // Home's rows: a split bill's two circles and names, the people a bill is shared with.
    await page.eval(`document.querySelector('.bill-row[data-bill="${supermarket.id}"]').scrollIntoView({ block: 'center' })`)
    await both(`01-rows${tag}`)

    await go('#/accounts', 'document.querySelector("[data-group=People]")')
    await both(`02-accounts-top${tag}`)
    await page.eval('document.querySelector("[data-group=People]").scrollIntoView({ block: "center" })')
    await both(`02-accounts${tag}`)

    await go(`#/people/${sam.id}`, 'document.querySelector(".person-card")')
    await both(`03-person${tag}`)
    await page.click('.settle-button')
    await page.waitFor('document.querySelector(".editor")', 'the editor')
    await settle()
    await both(`04-settle${tag}`)
    await shut()

    // The split bill as stored, then Split being typed on a new one.
    await go('#/', 'document.querySelectorAll(".bill-row").length > 3')
    await openBill(supermarket.id)
    await both(`05-split-open${tag}`)
    await shut()
    await page.press('n')
    await page.waitFor('document.querySelector(".editor")', 'the editor')
    await page.type('86.40')
    await page.click('.split-chip')
    await page.click(`.category[data-category="${doc.categories.find(c => c.name === 'Household').id}"]`)
    await page.click('.part-amount[data-focus="ed-part-1"]')
    await page.type('20')
    await settle()
    await both(`06-split-typing${tag}`)
    await page.click('.share-chip')
    await page.click(`.share-person[data-person="${sam.id}"]`)
    await settle()
    await both(`07-share${tag}`)
    await page.press('Escape')
    await page.click('.account-chip')
    await page.waitFor('document.querySelector(".account-sheet")', 'the accounts')
    await both(`08-paid-by${tag}`)
    await page.press('Escape')
    await shut()
  }
} finally {
  await browser.close()
  await server.stop()
}
