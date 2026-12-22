// Screenshots of the Guide on the laptop page: its list, and every chapter whole, dark and light, with
// the made-up wallet in web/test/sample.mjs behind it, on a throwaway server.
//
//     node web/e2e/shots-guide.mjs <folder> [chapter ...]

import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { onLaptop } from '../lib/guide.js'
import { nextDoc } from '../test/sample.mjs'
import { LOGIN, USER, startServer } from '../test/support.mjs'
import { launch } from './cdp.mjs'

const [out, ...asked] = process.argv.slice(2)
if (!out) {
  console.error('usage: node web/e2e/shots-guide.mjs <folder> [chapter ...]')
  process.exit(2)
}
mkdirSync(out, { recursive: true })
const chapters = onLaptop(JSON.parse(readFileSync(new URL('../guide.json', import.meta.url), 'utf8'))).chapters.map(c => c.id).filter(id => !asked.length || asked.includes(id))

const server = await startServer()
const browser = await launch()
try {
  await server.phonePut(nextDoc(Math.floor((Date.now() + 10 * 3600 * 1000) / 86400000)))
  const page = await browser.newPage()
  await page.zone('Pacific/Guam')
  const size = height => page.call('Emulation.setDeviceMetricsOverride', { width: 1094, height, deviceScaleFactor: 1, mobile: false })
  const settle = () => new Promise(r => setTimeout(r, 250))
  await size(862)
  await page.goto(server.base)
  await page.waitFor('document.querySelector("form.signin")', 'sign-in')
  await page.click('input[name=username]')
  await page.type(USER)
  await page.click('input[name=password]')
  await page.type(LOGIN)
  await page.press('Enter')
  await page.waitFor('document.querySelector(".bill-row")', 'Home')
  await page.eval('location.hash = "#/guide"')
  await page.waitFor('document.querySelector(".guide-chapter")', 'the Guide')
  for (const dark of [true, false]) {
    const look = dark ? 'dark' : 'light'
    await page.scheme(dark)
    for (const id of asked.length ? chapters : ['', ...chapters]) {
      await size(862)
      await page.eval(`location.hash = "#/guide${id && '/' + id}"`)
      await page.waitFor(id ? `document.querySelector(".guide-foot") && document.querySelector(".main").scrollTop === 0` : 'document.querySelector(".guide-chapter")', id)
      await size(await page.eval('document.querySelector(".main").scrollHeight'))
      await settle()
      await page.shot(join(out, `guide-${id || 'list'}-${look}.png`))
    }
  }
  if (page.errors.length) throw new Error(page.errors.join('\n'))
} finally {
  await browser.close()
  await server.stop()
}
