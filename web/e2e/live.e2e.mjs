// Two laptop pages open on one server, as the owner's xrnhub window and a browser tab would be, and the
// made-up phone writing too: each change shows on the other page within moments, with no reload,
// while what the owner is doing there stays as it was: an open bill's form, a scrolled list, picked
// bills, words being typed. Changes made on both to one bill both stand; a bill deleted elsewhere
// closes where it is open, saying so; a copy the page's base no longer reaches is read again.
//
//     node --test web/e2e/live.e2e.mjs

import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { caseDoc } from '../test/edit-cases.mjs'
import { startServer } from '../test/support.mjs'
import { launch } from './cdp.mjs'

// The made-up phone and the browser both at +10:00, with no summer time.
const ZONE = 'Pacific/Guam'
const OFFSET = 10 * 3600
const today = Math.floor((Date.now() + OFFSET * 1000) / 86400000)
// Heard "within a second or two": a little more, for a slow machine.
const SOON = 3000

// Ten plain expenses made this morning, on Home whatever the day of the month: the bills the tests
// change, delete and pick (homeBill).
const startOfToday = (today * 86400 - OFFSET) * 1000
let live = []

let server
let browser
let one
let two

before(async () => {
  server = await startServer()
  browser = await launch({ height: 700 })
  const doc = caseDoc(today)
  const top = doc.bills.at(-1).id
  live = Array.from({ length: 10 }, (_, i) => top + 1 + i)
  doc.bills.push(...live.map((id, i) => ({ ...doc.bills[0], id, type: 0, categoryId: 1, accountId: 2, toAccountId: null, amountCents: 1000 + i * 100, currency: 'AUD', rate: 1, note: `Live ${i}`, photo: null, atMillis: startOfToday + (i + 1) * 1000, inBudget: true, recurringId: null, offsetSeconds: OFFSET })))
  await server.phonePut(doc)
  const token = server.deviceToken(['xrnwal'])
  ;[one, two] = await Promise.all([browser.newPage(), browser.newPage()])
  for (const p of [one, two]) {
    // Each page takes the keys sent to it as a focused window does, though only one window has focus.
    await p.call('Emulation.setFocusEmulationEnabled', { enabled: true })
    await p.zone(ZONE)
    await p.headers({ Authorization: `Bearer ${token}` })
    await p.goto(server.base)
    await p.waitFor('document.querySelectorAll(".bill-row").length > 3', 'Home')
    // A mark a reload would wipe.
    await p.eval('window.notReloaded = true')
  }
})

after(async () => {
  await browser?.close()
  await server?.stop()
})

const stored = () => server.stored().data
const state = p => `import('./state.js').then(m => m.S)`
/** The page's own copy of the wallet, as it holds it now. */
const copyOf = p => p.eval(`${state(p)}.then(S => S.copy.doc)`)
const versionOf = p => p.eval(`${state(p)}.then(S => S.copy.version)`)
/** Waits until the page holds the server's copy, and checks it is that copy, row for row. */
async function caughtUp(p, what) {
  const version = String(server.stored().version)
  await p.waitFor(`${state(p)}.then(S => S.copy.version === ${JSON.stringify(version)})`, what, SOON)
  assert.deepEqual(await copyOf(p), stored(), `${what}: the page's copy is the server's`)
}
const closed = p => p.waitFor('!document.querySelector(".editor-veil")', 'the editor to close')
const rowText = (p, id, part) => p.eval(`document.querySelector('.bill-row[data-bill="${id}"] .${part}')?.textContent ?? null`)
/** The [n]th of the morning's bills still there. */
const homeBill = n => stored().bills.filter(b => live.includes(b.id))[n]

async function openBill(p, id) {
  await p.click(`.bill-row[data-bill="${id}"]`)
  await p.waitFor('document.querySelector(".editor")', 'the editor')
}

test('a bill changed on one page shows on the other within moments, with no reload', async () => {
  const bill = homeBill(0)
  await openBill(one, bill.id)
  await one.press('Backspace')
  await one.type('7')
  const started = Date.now()
  await one.press('Enter')
  await closed(one)
  const cents = stored().bills.find(b => b.id === bill.id).amountCents
  assert.notEqual(cents, bill.amountCents)
  const shown = await one.eval(`document.querySelector('.bill-row[data-bill="${bill.id}"] .row-amount').textContent`)
  await two.waitFor(`document.querySelector('.bill-row[data-bill="${bill.id}"] .row-amount')?.textContent === ${JSON.stringify(shown)}`, 'the change on the other page', SOON)
  assert.ok(Date.now() - started < SOON)
  assert.equal(await two.eval('window.notReloaded'), true)
  await caughtUp(two, 'the other page')
  assert.equal(await two.eval('!!document.querySelector(".banner")'), false, 'no bar about a newer copy')
})

test('both pages changing one bill: the form open on one is kept, and each field changed stands', async () => {
  const bill = homeBill(1)
  await openBill(one, bill.id)
  await openBill(two, bill.id)
  await two.click('.note-input')
  await two.eval('document.querySelector(".note-input").select()')
  await two.type('Typed on two')
  // One changes the amount and saves; two hears it with its form still open.
  await one.press('Backspace')
  await one.type('3')
  await one.press('Enter')
  await closed(one)
  await caughtUp(two, 'two hears of the amount')
  assert.equal(await two.eval('!!document.querySelector(".editor")'), true, "two's editor stays open")
  assert.equal(await two.eval('document.querySelector(".note-input").value'), 'Typed on two', 'with what was typed in it')
  const amount = stored().bills.find(b => b.id === bill.id).amountCents
  await two.press('Enter')
  await closed(two)
  const now = stored().bills.find(b => b.id === bill.id)
  assert.deepEqual([now.note, now.amountCents], ['Typed on two', amount], "two's save sent only the note: one's amount stands")
  await caughtUp(one, 'one hears of the note')
  await caughtUp(two, 'two')
})

test('a bill deleted on one page while open on the other: it closes there, saying so', async () => {
  const bill = homeBill(2)
  await openBill(two, bill.id)
  await one.eval(`import('./state.js').then(m => m.write({ kind: 'delete', id: ${bill.id} }))`)
  await two.waitFor('!document.querySelector(".editor-veil")', "two's editor closed", SOON)
  await two.waitFor('[...document.querySelectorAll(".toast")].some(t => t.textContent.includes("deleted on another device"))', 'the toast')
  await two.waitFor(`!document.querySelector('.bill-row[data-bill="${bill.id}"]')`, 'the row gone')
  await caughtUp(two, 'two')
  assert.deepEqual([...one.errors, ...two.errors], [])
})

test('a whole copy the phone puts while the pages are open shows on both', async () => {
  const cur = server.stored()
  const newer = JSON.parse(JSON.stringify(cur.data))
  const top = newer.bills.at(-1)
  const made = { ...homeBill(0), id: top.id + 1, note: 'Made on the phone', amountCents: 4321, atMillis: startOfToday + 30_000 }
  newer.bills.push(made)
  const changed = newer.bills.find(b => b.id === homeBill(3).id)
  changed.amountCents += 100
  await server.phonePut(newer, `"${cur.version}"`, cur.tag)
  for (const p of [one, two]) {
    await p.waitFor(`document.querySelector('.bill-row[data-bill="${made.id}"]')`, 'the phone\'s bill', SOON)
    await caughtUp(p, "the phone's copy")
  }
})

test('a scrolled list keeps its place, and picked bills those still there', async () => {
  await two.eval('document.querySelector(".main").scrollTop = 160')
  const scrolled = await two.eval('document.querySelector(".main").scrollTop')
  assert.ok(scrolled > 100, `the list scrolls (${scrolled})`)
  // Three bills picked on two, by Ctrl-click.
  const ids = await two.eval('[...document.querySelectorAll(".bill-row[data-bill]")].slice(2, 5).map(r => Number(r.dataset.bill))')
  for (const id of ids) {
    const b = await two.box(`.bill-row[data-bill="${id}"]`)
    await two.call('Input.dispatchMouseEvent', { type: 'mousePressed', x: b.x + b.w / 2, y: b.y + b.h / 2, button: 'left', clickCount: 1, modifiers: 2 })
    await two.call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: b.x + b.w / 2, y: b.y + b.h / 2, button: 'left', clickCount: 1, modifiers: 2 })
  }
  await two.waitFor('document.querySelector(".pick-count")?.textContent === "3 bills"', 'three picked')
  await two.eval('document.querySelector(".main").scrollTop = 160')
  // One deletes the middle one; two still has the other two picked, and its place.
  await one.eval(`import('./state.js').then(m => m.write({ kind: 'delete', id: ${ids[1]} }))`)
  await two.waitFor(`!document.querySelector('.bill-row[data-bill="${ids[1]}"]')`, 'the row gone', SOON)
  await two.waitFor('document.querySelector(".pick-count")?.textContent === "2 bills"', 'two still picked')
  const picked = await two.eval('[...document.querySelectorAll(".bill-row[data-picked]")].map(r => Number(r.dataset.bill))')
  assert.deepEqual(picked, [ids[0], ids[2]])
  assert.equal(await two.eval('document.querySelector(".main").scrollTop'), 160)
  await two.press('Escape')
  await two.waitFor('!document.querySelector(".pick-bar")', 'let go')
  await caughtUp(two, 'two')
})

test("words being typed in the page's search stay, and so does the keyboard", async () => {
  await two.click('.search-input')
  await two.type('Fla')
  const bill = homeBill(0)
  await one.eval(`import('./state.js').then(m => m.write({ kind: 'update', id: ${bill.id}, changed: { amountCents: 1234 } }))`)
  await caughtUp(two, 'two hears')
  await new Promise(r => setTimeout(r, 100))
  assert.equal(await two.eval('document.querySelector(".search-input").value'), 'Fla')
  assert.equal(await two.eval('document.activeElement?.classList.contains("search-input")'), true)
  await two.type('t')
  assert.equal(await two.eval('document.querySelector(".search-input").value'), 'Flat')
  await two.press('Escape')
  await two.press('Escape')
})

test('while a button is held down (a drag), the page is drawn again only once it is let go', async () => {
  const bill = homeBill(0)
  const before = await rowText(two, bill.id, 'row-amount')
  const b = await two.box('.main .summary')
  await two.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: b.x + 2, y: b.y + 2 })
  await two.call('Input.dispatchMouseEvent', { type: 'mousePressed', x: b.x + 2, y: b.y + 2, button: 'left', clickCount: 1 })
  await one.eval(`import('./state.js').then(m => m.write({ kind: 'update', id: ${bill.id}, changed: { amountCents: 98765 } }))`)
  const version = String(server.stored().version)
  await two.waitFor(`${state(two)}.then(S => S.copy.version === ${JSON.stringify(version)})`, 'two hears', SOON)
  await new Promise(r => setTimeout(r, 100))
  assert.equal(await rowText(two, bill.id, 'row-amount'), before, 'not drawn while held')
  await two.call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: b.x + 2, y: b.y + 2, button: 'left', clickCount: 1 })
  await two.waitFor(`document.querySelector('.bill-row[data-bill="${bill.id}"] .row-amount')?.textContent !== ${JSON.stringify(before)}`, 'drawn once let go', SOON)
  await caughtUp(two, 'two')
})

test("a field the page can't draw again as it was holds the drawing until the keyboard leaves it", async () => {
  // Every field the views draw now comes back with its words (data-focus); one that wouldn't, as a
  // view may add, keeps them: the page waits for the keyboard to leave it.
  await two.eval('(() => { const f = document.createElement("input"); f.className = "loose-field"; document.querySelector(".main").prepend(f); f.focus() })()')
  await two.type('half typed')
  const bill = homeBill(0)
  const before = await rowText(two, bill.id, 'row-amount')
  await one.eval(`import('./state.js').then(m => m.write({ kind: 'update', id: ${bill.id}, changed: { amountCents: 54321 } }))`)
  const version = String(server.stored().version)
  await two.waitFor(`${state(two)}.then(S => S.copy.version === ${JSON.stringify(version)})`, 'two hears', SOON)
  await new Promise(r => setTimeout(r, 100))
  assert.equal(await two.eval('document.querySelector(".loose-field")?.value'), 'half typed')
  assert.equal(await rowText(two, bill.id, 'row-amount'), before, 'not drawn while typing there')
  await two.eval('document.activeElement.blur()')
  await two.waitFor(`document.querySelector('.bill-row[data-bill="${bill.id}"] .row-amount')?.textContent !== ${JSON.stringify(before)}`, 'drawn once the keyboard left', SOON)
  await caughtUp(two, 'two')
})

test('a copy the server can no longer say what came after is read again, and the edit done on it', async () => {
  const bill = homeBill(0)
  const version = await versionOf(one)
  // A tag that isn't that version's, as a server put back from a backup gives.
  const id = await one.eval(`import('./state.js').then(m => { m.S.copy.tag = 'ffffffffffffffff'; return m.write({ kind: 'update', id: ${bill.id}, changed: { note: 'After a restore' } }) })`)
  assert.equal(id, bill.id)
  assert.equal(stored().bills.find(b => b.id === bill.id).note, 'After a restore')
  assert.ok(Number(server.stored().version) > Number(version))
  await caughtUp(one, 'one')
  await caughtUp(two, 'two')
})

test('hidden, a page asks nothing; shown again, it catches up', async () => {
  const hide = hidden => two.call('Emulation.setFocusEmulationEnabled', { enabled: true }).then(() => two.eval(`(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => ${hidden} }); document.dispatchEvent(new Event('visibilitychange')) })()`))
  await hide(true)
  const asked = await two.eval(`${state(two)}.then(S => S.copy.version)`)
  const bill = homeBill(0)
  await one.eval(`import('./state.js').then(m => m.write({ kind: 'update', id: ${bill.id}, changed: { note: 'While two was hidden' } }))`)
  await new Promise(r => setTimeout(r, 600))
  assert.equal(await versionOf(two), asked, 'nothing heard while hidden')
  await hide(false)
  await caughtUp(two, 'shown again')
  assert.deepEqual([...one.errors, ...two.errors], [])
})

test('with the server away the page says Offline, keeps what was typed, and catches up by itself', async () => {
  const offline = p => p.eval('(() => { const el = document.querySelector(".side .offline"); return !!el && !el.hidden && el.textContent })()')
  const cut = on => two.call('Network.emulateNetworkConditions', { offline: on, latency: 0, downloadThroughput: -1, uploadThroughput: -1 })
  assert.equal(await offline(two), false)
  await cut(true)
  await two.waitFor('document.querySelector(".side .offline")?.hidden === false', 'Offline', SOON)
  assert.equal(await offline(two), 'Offline')
  // Still there on the next page, and a save is refused in words, with the bill as typed.
  await two.eval('location.hash = "#/calendar"')
  await two.waitFor('document.title === "Calendar · xrnwal"', 'the Calendar')
  assert.equal(await offline(two), 'Offline')
  await two.eval('location.hash = "#/"')
  await two.waitFor('document.querySelectorAll(".bill-row").length > 3', 'Home')
  const bills = stored().bills.length
  await two.press('n')
  await two.waitFor('document.querySelector(".editor")', 'the editor')
  await two.type('17.6')
  await two.press('Enter')
  await two.waitFor('document.querySelector(".toast")?.textContent === "Not saved. Check the connection."', 'the refusal')
  assert.equal(await two.eval('document.querySelector(".amount-text")?.textContent'), '17.6')
  assert.equal(stored().bills.length, bills)
  const changed = homeBill(0)
  await one.eval(`import('./state.js').then(m => m.write({ kind: 'update', id: ${changed.id}, changed: { note: 'While two was away' } }))`)
  // Back: it says so and hears what it missed, and the bill saves as it was.
  await cut(false)
  await two.waitFor('document.querySelector(".side .offline")?.hidden === true', 'back', 15_000)
  await caughtUp(two, 'two')
  await two.press('Enter')
  await closed(two)
  await two.drawn()
  assert.equal(stored().bills.at(-1).amountCents, 1760)
  assert.deepEqual([...one.errors, ...two.errors], [])
})

// Last: the copy is read only from here on.
test("a copy from a newer phone arriving while the pages are open makes them read only, and they keep up with it", async () => {
  const cur = server.stored()
  await server.phonePut({ ...cur.data, version: 6 }, `"${cur.version}"`, cur.tag)
  for (const p of [one, two]) {
    await p.waitFor('document.querySelector(".banner")?.textContent === "Read only: made by a newer app"', 'the banner', SOON)
    assert.equal(await p.eval('document.querySelector(".add-bill").disabled'), true)
    await caughtUp(p, 'the newer copy')
  }
  // Read only, what comes next is read whole, and shown.
  const now = server.stored()
  const newer = JSON.parse(JSON.stringify(now.data))
  const bill = homeBill(0)
  newer.bills.find(b => b.id === bill.id).amountCents = 4444
  await server.phonePut(newer, `"${now.version}"`, now.tag)
  await caughtUp(one, 'the next newer copy')
  await caughtUp(two, 'the next newer copy')
  const shown = await one.eval(`document.querySelector('.bill-row[data-bill="${bill.id}"] .row-amount').textContent`)
  assert.match(shown, /44\.44/)
  const written = server.stored().version
  await two.press('n')
  assert.equal(await two.eval('!!document.querySelector(".editor")'), false)
  assert.equal(server.stored().version, written, 'nothing written')
  assert.deepEqual([...one.errors, ...two.errors], [])
})
