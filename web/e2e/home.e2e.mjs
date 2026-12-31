// Home, the Filter page and the Calendar in headless Chromium against the real server on a throwaway
// folder, with the made-up rich wallet: every figure shown is checked against what the phone works out
// for the copy stored, through real clicks and keys.
//
//     node --test web/e2e/home.e2e.mjs

import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { AMOUNT_PRESETS, applyQuery, emptyQuery, filterHash } from '../lib/filter.js'
import { calendarPage, hasBills, homePage, moveDay, turnMonth } from '../lib/home.js'
import { dayOf, MONTH_NAMES, monthOf, monthRange, periodLabel, periodOf, shiftPeriod, shortDay, timeText, ymd } from '../lib/periods.js'
import { billDay, totals, Wallet } from '../lib/wallet.js'
import { richDoc } from '../test/sample.mjs'
import { LOGIN, USER, startServer } from '../test/support.mjs'
import { launch } from './cdp.mjs'

// The made-up phone and the browser both at +10:00, with no summer time.
const ZONE = 'Pacific/Guam'
const OFFSET = 10 * 3600
const today = Math.floor((Date.now() + OFFSET * 1000) / 86400000)
const now = () => ({ day: today, minutes: Math.floor(((Date.now() / 1000 + OFFSET) % 86400) / 60) })

let server
let browser
let page

/** The rich wallet with [settings] changed and [bills] added, as the phone would send it. */
function walletWith(settings = {}, bills = []) {
  const doc = richDoc(today)
  doc.settings = JSON.stringify({ ...JSON.parse(doc.settings), ...settings })
  doc.bills.push(...bills)
  return doc
}

before(async () => {
  server = await startServer()
  browser = await launch()
  await server.phonePut(walletWith())
  page = await browser.newPage()
  await page.zone(ZONE)
})

after(async () => {
  await browser?.close()
  await server?.stop()
})

const wallet = () => new Wallet(server.stored().data)
const text = selector => page.eval(`[...document.querySelectorAll(${JSON.stringify(selector)})].map(e => e.textContent)`)
const one = selector => page.eval(`document.querySelector(${JSON.stringify(selector)})?.textContent ?? null`)
const hash = () => page.eval('location.hash')
const settle = (ms = 150) => new Promise(r => setTimeout(r, ms))
const go = async (to, ready, what) => {
  await page.eval(`location.hash = ${JSON.stringify(to)}`)
  await page.waitFor(ready, what)
}

/** The phone writes a newer copy, and the page is opened again on [to]. */
async function phoneWrites(doc, to) {
  const cur = server.stored()
  await server.phonePut(doc, `"${cur.version}"`, cur.tag)
  await page.goto('about:blank')
  await page.goto(server.base + to)
  await page.waitFor('document.querySelector(".shell")', 'the page')
}

/** Home's three figures as the phone shows them for [period]. */
function homeFigures(w, period) {
  const p = homePage(w, period, w.defaultLedger, today, now())
  return [w.money(p.expense), w.money(p.income), w.money(p.balance)]
}

test('Home opens on the month with the figures, Upcoming, the next expense and the checklists the phone shows', async () => {
  await page.goto(server.base)
  await page.waitFor('document.querySelector("form.signin")', 'sign-in')
  await page.click('input[name=username]')
  await page.type(USER)
  await page.click('input[name=password]')
  await page.type(LOGIN)
  await page.press('Enter')
  await page.waitFor('document.querySelector(".summary")', 'Home')
  const w = wallet()
  const month = { kind: 'month', ym: monthOf(today, w.rules) }
  const p = homePage(w, month, w.defaultLedger, today, now())
  assert.deepEqual(await text('.summary .stat-value'), homeFigures(w, month))
  assert.equal(await one('.switcher-label'), MONTH_NAMES[ymd(today).m - 1].slice(0, 3))

  // Upcoming: the next seven days' rule bills, with their day and time, each opening its rule.
  assert.ok(p.upcoming, 'the made-up rules fall in the next seven days')
  const rows = await page.eval('[...document.querySelectorAll(".upcoming-row")].map(a => [a.getAttribute("href"), a.querySelector(".row-time").textContent])')
  assert.deepEqual(rows, p.upcoming.bills.map(u => [`#/recurring/${u.rule.id}`, `${shortDay(u.day)} ${timeText(u.minutes)}`]))
  const sign = await one('.upcoming .day-head')
  assert.match(sign, new RegExp(`Upcoming.*${w.plain(p.upcoming.expenseCents).replace(/[$.]/g, '\\$&')}`))
  // It sits after today's bills and before the earlier days'.
  const heads = await text('.home-list .day-head .day-name')
  assert.equal(heads.indexOf('Upcoming'), p.fromToday.length)

  // Under the budget, the soonest expense, opening its rule.
  assert.equal(await page.eval('document.querySelector(".next-expense").getAttribute("href")'), `#/recurring/${p.next.rule.id}`)
  assert.equal(await one('.next-name'), 'Phone plan')
  assert.equal(await one('.next-amount'), w.money(4500))

  // Each checklist with open items, its first three, opening the list.
  const lists = await page.eval('[...document.querySelectorAll(".list-card")].map(a => [a.getAttribute("href"), a.querySelector(".list-card-name").textContent, [...a.querySelectorAll(".list-card-text")].map(e => e.textContent)])')
  assert.deepEqual(lists, [['#/checklists/1', 'Groceries', ['Milk', 'Eggs']], ['#/checklists/2', 'Before the trip', ['Travel card', 'Adapter']]])
  assert.deepEqual(page.errors, [])
})

test('the arrow keys step the period and T comes back to the one holding today; not while typing', async () => {
  const w = wallet()
  const month = { kind: 'month', ym: monthOf(today, w.rules) }
  await page.press('ArrowRight')
  await page.waitFor('!document.querySelector(".upcoming")', 'next month')
  assert.deepEqual(await text('.summary .stat-value'), homeFigures(w, shiftPeriod(month, 1, w.rules)))
  assert.equal(await page.eval('!!document.querySelector(".budget-link")'), true, 'a month has its budget')
  await page.press('ArrowLeft')
  await page.press('ArrowLeft')
  await settle()
  assert.deepEqual(await text('.summary .stat-value'), homeFigures(w, shiftPeriod(month, -1, w.rules)))
  assert.equal(await page.eval('!!document.querySelector(".upcoming")'), false, 'Upcoming only on the period holding today')

  // Typing in the search box, the arrows move the caret, not the period.
  await page.click('.search-input')
  await page.press('ArrowLeft')
  await settle()
  assert.deepEqual(await text('.summary .stat-value'), homeFigures(w, shiftPeriod(month, -1, w.rules)))
  await page.eval('document.activeElement.blur()')
  await page.press('t')
  await page.waitFor('document.querySelector(".upcoming")', 'this month')
  assert.deepEqual(await text('.summary .stat-value'), homeFigures(w, month))
  assert.deepEqual(page.errors, [])
})

test('the picker offers Week, Month and Year, empty years faint, and This month comes back', async () => {
  const w = wallet()
  await page.click('.switcher-label')
  await page.waitFor('document.querySelector(".period-picker")', 'the picker')
  assert.deepEqual(await text('.pp-kinds .segment'), ['Week', 'Month', 'Year'])

  await page.click('.pp-kinds .segment:nth-child(1)')
  // The list scrolls itself to this week once drawn.
  await settle(400)
  await page.click('.pp-week.current')
  await page.waitFor('document.querySelector(".switcher-label").textContent.startsWith("Week")', 'a week')
  const week = periodOf('week', today, w.rules)
  assert.deepEqual(await text('.summary .stat-value'), homeFigures(w, week))
  assert.equal(await page.eval('!!document.querySelector(".budget-link")'), false, 'the budget is a month\'s')
  assert.equal(await page.eval('!!document.querySelector(".upcoming")'), true)

  await page.click('.switcher-label')
  await page.waitFor('document.querySelector(".period-picker")', 'the picker')
  await page.click('.pp-kinds .segment:nth-child(3)')
  const years = await page.eval('[...document.querySelectorAll(".period-picker .pp-month")].map(b => [Number(b.textContent), b.classList.contains("faint")])')
  assert.ok(years.length > 3)
  for (const [year, faint] of years) assert.equal(faint, !hasBills(w, { kind: 'year', year }) && year !== ymd(today).y, `year ${year}`)
  await page.click('.pp-month.current')
  await page.waitFor('/^\\d{4}$/.test(document.querySelector(".switcher-label").textContent)', 'a year')
  assert.deepEqual(await text('.summary .stat-value'), homeFigures(w, { kind: 'year', year: ymd(today).y }))

  // Months with no bill are faint, in any ledger.
  await page.click('.switcher-label')
  await page.waitFor('document.querySelector(".period-picker")', 'the picker')
  await page.click('.pp-kinds .segment:nth-child(2)')
  const shownYear = Number(await one('.pp-year-name'))
  const months = await page.eval('[...document.querySelectorAll(".period-picker .pp-month")].map(b => b.classList.contains("faint") || b.classList.contains("on"))')
  months.forEach((faintOrOn, i) => {
    const ym = shownYear * 12 + i
    if (ym !== monthOf(today, w.rules)) assert.equal(faintOrOn, !hasBills(w, { kind: 'month', ym }), `month ${i + 1}`)
  })
  await page.click('.pp-now')
  await page.waitFor('document.querySelector(".upcoming")', 'this month')
  assert.deepEqual(await text('.summary .stat-value'), homeFigures(w, { kind: 'month', ym: monthOf(today, w.rules) }))
  assert.deepEqual(page.errors, [])
})

test("Home's search finds bills live, and Filter carries the words over", async () => {
  const w = wallet()
  await page.click('.search-input')
  await page.type('flat white')
  await page.waitFor('document.querySelector(".found")', 'the results')
  const found = w.search('flat white')
  assert.match(await one('.found'), new RegExp(`^${found.length} bills`))
  await page.click('.search-filter')
  await page.waitFor('document.querySelector(".filter-summary")', 'the Filter')
  assert.equal(await hash(), '#/filter', 'the words are taken, and the address is the page\'s own')
  assert.equal(await page.eval('document.querySelector(".search-input").value'), 'flat white')
  const kept = applyQuery(w, { ...emptyQuery(), text: 'flat white' })
  const t = totals(kept)
  assert.deepEqual(await text('.filter-summary .stat-value'), [String(kept.length), w.money(t.expense), w.money(t.income)])
  assert.equal(kept.length, found.length)
  assert.deepEqual(page.errors, [])
})

test('the Filter narrows by type, category, account and amount as the phone does, and keeps them while the page is open', async () => {
  const w = wallet()
  await page.eval('{ const s = document.querySelector(".search-input"); s.value = ""; s.dispatchEvent(new Event("input")); s.blur() }')
  await page.waitFor(`document.querySelector(".filter-summary .stat-value").textContent === "${w.bills.length}"`, 'every bill')
  await page.click('.filter-chip[data-type="0"]')
  await page.click('.filter-chip[data-category="1"]')
  await page.click('.filter-chip[data-preset="0"]')
  await page.click('.filter-chip[data-account="1"]')
  await settle()
  // On the default ledger, Daily, as the Filter starts while Home shows it.
  const q = { ...emptyQuery(), types: [0], categories: [1], ledgers: [w.defaultLedger], accounts: [1], minCents: AMOUNT_PRESETS[0][0] * 100, maxCents: AMOUNT_PRESETS[0][1] * 100 }
  const expect = () => {
    const kept = applyQuery(w, q)
    const t = totals(kept)
    return [String(kept.length), w.money(t.expense), w.money(t.income)]
  }
  assert.deepEqual(await text('.filter-summary .stat-value'), expect())
  assert.deepEqual(await page.eval('[...document.querySelectorAll(".filter-chip.on")].map(c => c.textContent)'), ['Expenses', 'Food', 'Daily', 'Cash', '0-200'])
  assert.equal(await page.eval('document.querySelector("[data-focus=filter-min-panel]").value'), '0')
  assert.equal(await page.eval('document.querySelector("[data-focus=filter-max-panel]").value'), '200')
  // Every row is one of them, newest first.
  const ids = await page.eval('[...document.querySelectorAll(".filter-results .bill-row")].map(r => Number(r.dataset.bill))')
  assert.deepEqual(ids, applyQuery(w, q).slice(0, ids.length).map(b => b.id))

  // A typed Min answers at once.
  await page.click('[data-focus=filter-min-panel]')
  await page.press('End')
  await page.type('.5')
  await settle()
  q.minCents = 50
  assert.deepEqual(await text('.filter-summary .stat-value'), expect())
  assert.equal(await page.eval('document.querySelector("[data-focus=filter-min-panel]").value'), '0.5', 'the caret stayed in the box')

  // Away and back: the query is as it was.
  await go('#/', 'document.querySelector(".summary")', 'Home')
  await go('#/filter', 'document.querySelector(".filter-summary")', 'the Filter')
  assert.deepEqual(await text('.filter-summary .stat-value'), expect())
  // Back goes where the Filter was opened from.
  assert.equal(await page.eval('document.querySelector(".page-head a[aria-label=Back]")?.getAttribute("href")'), '#/')

  // Reset clears every filter but the ledger the Filter starts on, and has nothing more to undo.
  await page.click('.filter-reset')
  await settle()
  assert.equal(await one('.filter-summary .stat-value'), String(applyQuery(w, { ...emptyQuery(), ledgers: [w.defaultLedger] }).length))
  assert.deepEqual(await page.eval('[...document.querySelectorAll(".filter-chip.on")].map(c => c.textContent)'), ['Daily'])
  assert.equal(await page.eval('!!document.querySelector(".filter-reset")'), false)
  // Every ledger in use, the ledger taken off: Reset brings it back.
  await page.click('.filter-chip[data-ledger="1"]')
  await settle()
  assert.equal(await one('.filter-summary .stat-value'), String(w.bills.length))
  assert.equal(await page.eval('document.querySelectorAll(".filter-chip.on").length'), 0)
  await page.click('.filter-reset')
  await page.waitFor('document.querySelector(".filter-chip.on[data-ledger=\'1\']")', 'Daily again')
  assert.deepEqual(page.errors, [])
})

test('the Filter opened with a query starts from it, a span of time included, and Period fills the span', async () => {
  const w = wallet()
  const range = monthRange(monthOf(today, w.rules) - 1, w.rules)
  const q = { ...emptyQuery(), types: [0], tags: [2], start: range.start, end: range.end }
  await go(filterHash({ ...emptyQuery(), start: range.start, end: range.end, types: [0] }), 'document.querySelector(".filter-summary")', 'the Filter')
  await page.waitFor('location.hash === "#/filter"', 'the address put back')
  const expect = query => {
    const kept = applyQuery(w, query)
    const t = totals(kept)
    return [String(kept.length), w.money(t.expense), w.money(t.income)]
  }
  assert.deepEqual(await text('.filter-summary .stat-value'), expect({ ...q, tags: [] }))
  assert.equal(await page.eval('document.querySelector("[data-when=start]").classList.contains("on")'), true)
  await page.click('.filter-chip[data-tag="2"]')
  await settle()
  assert.deepEqual(await text('.filter-summary .stat-value'), expect(q))

  // The period button: this month, from its first day to its last.
  await page.click('.filter-section[data-section=time] .icon-button[aria-label=Period]')
  await page.waitFor('document.querySelector(".period-picker")', 'the picker')
  await page.click('.pp-kinds .segment:nth-child(2)')
  await page.click('.pp-now')
  await settle()
  const month = monthRange(monthOf(today, w.rules), w.rules)
  assert.deepEqual(await text('.filter-summary .stat-value'), expect({ ...q, start: month.start, end: month.end }))
  await page.click('.filter-reset')
  assert.deepEqual(page.errors, [])
})

test('on a narrow window the filters are pills, each opening its choices', async () => {
  const w = wallet()
  await page.call('Emulation.setDeviceMetricsOverride', { width: 700, height: 900, deviceScaleFactor: 1, mobile: false })
  try {
    await page.waitFor('document.querySelector(".filter-pills")', 'the pills')
    assert.equal(await page.eval('!!document.querySelector(".filter-panel")'), false)
    await page.click('.filter-pill[data-pill=categories]')
    await page.waitFor('document.querySelector(".filter-pop")', 'the choices')
    await page.click('.filter-pop .filter-chip[data-category="4"]')
    await settle()
    assert.equal(await page.eval('document.querySelector(".filter-pop .filter-chip[data-category=\'4\']").getAttribute("aria-pressed")'), 'true', 'the choices stay open, drawn again')
    assert.equal(await page.eval('document.querySelector(".filter-pill[data-pill=categories]").classList.contains("on")'), true)
    assert.equal(await one('.filter-summary .stat-value'), String(applyQuery(w, { ...emptyQuery(), categories: [4] }).length))
    // The page scrolling by itself, as it may when drawn again after a choice, leaves them open.
    assert.ok(await page.eval('(m => { m.scrollTop = m.scrollHeight; return m.scrollTop })(document.querySelector(".main"))') > 0)
    await settle()
    assert.equal(await page.eval('!!document.querySelector(".filter-pop")'), true, 'open after the page scrolled by itself')
    await page.eval('document.querySelector(".main").scrollTop = 0')
    await settle()
    await page.press('Escape')
    await page.waitFor('!document.querySelector(".filter-pop")', 'the choices closed')
    // A turn of the wheel outside them closes them.
    await page.click('.filter-pill[data-pill=ledgers]')
    await page.waitFor('document.querySelector(".filter-pop")', 'the ledger choices')
    await settle()
    await page.call('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 20, y: 700, deltaX: 0, deltaY: 120 })
    await page.waitFor('!document.querySelector(".filter-pop")', 'the choices closed by the wheel')
  } finally {
    await page.call('Emulation.setDeviceMetricsOverride', { width: 1094, height: 862, deviceScaleFactor: 1, mobile: false })
  }
  await page.waitFor('document.querySelector(".filter-panel")', 'the panel')
  await page.click('.filter-reset')
  assert.deepEqual(page.errors, [])
})

test('the Calendar shows a month from the 25th with each day\'s figures, and the keys move the day and the month', async () => {
  // The phone moves the month's start to the 25th, belonging to the month it ends in.
  await phoneWrites(walletWith({ startDay: 25, belonging: 1 }), '#/calendar')
  await page.waitFor('document.querySelector(".cal-day.on")', 'the Calendar')
  const w = wallet()
  const ym = monthOf(today, w.rules)
  const check = async (at, picked) => {
    const p = calendarPage(w, at, w.defaultLedger, today)
    const cells = await page.eval('[...document.querySelectorAll(".cal-day")].map(c => [Number(c.dataset.day), [...c.querySelectorAll(".cal-fig")].map(f => f.className.split(" ")[1] + " " + f.textContent)])')
    assert.equal(cells.length, p.range.end - p.range.start + 1)
    assert.equal(cells[0][0], p.range.start)
    for (const [day, figs] of cells) {
      const d = p.days.get(day)
      const want = d ? [d.expense ? `expense ${w.plain(d.expense)}` : null, d.income ? `income ${w.plain(d.income)}` : null].filter(Boolean) : []
      assert.deepEqual(figs, want, `day ${day}`)
    }
    assert.deepEqual(await text('.cal-totals .stat-value'), [w.money(p.expense), w.money(p.income), w.money(p.balance)])
    assert.equal(Number(await page.eval('document.querySelector(".cal-day.on").dataset.day')), picked)
    // Blanks before the first day, as many as the weekday it falls on.
    assert.equal(await page.eval('document.querySelector(".cal-week").querySelectorAll(".cal-blank").length'), p.weeks[0].indexOf(p.range.start))
  }
  await check(ym, today)
  const r = monthRange(ym, w.rules)
  assert.equal(ymd(r.start).d, 25)
  // The month's first day and each 1st name their month.
  const named = await page.eval('[...document.querySelectorAll(".cal-day")].filter(c => c.querySelector(".cal-mon")).map(c => Number(c.dataset.day))')
  assert.deepEqual(named, [r.start, ...Array.from({ length: r.end - r.start + 1 }, (_, i) => r.start + i).filter(d => d !== r.start && ymd(d).d === 1)])

  let at = { ym, day: today }
  const step = async (key, next) => {
    await page.press(key)
    at = next
    await page.waitFor(`document.querySelector(".cal-day.on")?.dataset.day === "${at.day}"`, `${key} to day ${at.day}`)
    await check(at.ym, at.day)
  }
  await step('ArrowLeft', moveDay(at.day, -1, w.rules))
  await step('ArrowDown', moveDay(at.day, 7, w.rules))
  await step('PageUp', turnMonth(at.ym, at.day, -1, w.rules))
  await step(']', turnMonth(at.ym, at.day, 1, w.rules))
  await step(']', turnMonth(at.ym, at.day, 1, w.rules))
  await step('Home', { ym: at.ym, day: monthRange(at.ym, w.rules).start })
  await step('ArrowUp', moveDay(at.day, -7, w.rules))
  await step('t', { ym, day: today })
  assert.deepEqual(page.errors, [])
})

test('Enter or a double click on a day adds a bill dated that day, which the Calendar counts; a right click offers the day in the Filter too', async () => {
  const w = wallet()
  const day = moveDay(today, -2, w.rules)
  await page.press('ArrowLeft')
  await page.press('ArrowLeft')
  await page.waitFor(`document.querySelector(".cal-day.on")?.dataset.day === "${day.day}"`, 'two days back')
  const before = server.stored().data.bills.length
  await page.press('Enter')
  await page.waitFor('document.querySelector(".editor")', 'the editor')
  await page.type('7')
  await page.press('Enter')
  await page.waitFor('!document.querySelector(".editor-veil")', 'the editor to close')
  await page.waitFor(`document.querySelector(".cal-day.on .cal-fig.expense")`, 'the bill counted')
  const after = new Wallet(server.stored().data)
  assert.equal(after.bills.length, before + 1)
  const added = after.bills.reduce((a, b) => (b.id > a.id ? b : a))
  assert.equal(billDay(added), day.day)
  assert.equal(added.amountCents, 700)
  const p = calendarPage(after, day.ym, after.defaultLedger, today)
  assert.equal(await one('.cal-day.on .cal-fig.expense'), after.plain(p.days.get(day.day).expense))
  assert.equal(await one('.cal-totals .stat-value'), after.money(p.expense))

  // A double click on another day opens the editor on that one; Escape leaves without a bill.
  const other = moveDay(today, -3, w.rules).day
  const box = await page.box(`.cal-day[data-day="${other}"]`)
  await page.mouse(box.x + box.w / 2, box.y + box.h / 2, { clicks: 1 })
  await page.mouse(box.x + box.w / 2, box.y + box.h / 2, { clicks: 2 })
  await page.waitFor('document.querySelector(".editor")', 'the editor')
  assert.equal(Number(await page.eval('document.querySelector(".cal-day.on").dataset.day')), other)
  await page.press('Escape')
  await page.waitFor('!document.querySelector(".editor-veil")', 'the editor to close')
  assert.equal(server.stored().data.bills.length, before + 1)

  // A right click picks the day and offers a bill on it, or its bills in the Filter.
  const third = await page.box(`.cal-day[data-day="${day.day}"]`)
  await page.mouse(third.x + third.w / 2, third.y + third.h / 2, { button: 'right' })
  await page.waitFor('document.querySelector(".menu")', 'the menu')
  assert.deepEqual(await text('.menu .menu-item'), ['Add bill', 'Filter'])
  assert.equal(Number(await page.eval('document.querySelector(".cal-day.on").dataset.day')), day.day)
  await page.click('.menu .menu-item:nth-child(2)')
  await page.waitFor('document.querySelector(".filter-summary") && location.hash === "#/filter"', 'the Filter')
  const kept = applyQuery(after, { ...emptyQuery(), start: day.day, end: day.day })
  assert.equal(await one('.filter-summary .stat-value'), String(kept.length))
  assert.ok(kept.some(b => b.id === added.id))
  await page.click('.filter-reset')
  await go('#/calendar', 'document.querySelector(".cal-day.on")', 'the Calendar')
  assert.deepEqual(page.errors, [])
})

test('with Include future bills off, the Calendar leaves out days to come; Home opened after it still works', async () => {
  const soon = today + 1
  const future = { id: 9000, ledgerId: 1, type: 0, categoryId: 4, accountId: 2, toAccountId: null, amountCents: 33300, currency: 'AUD', rate: 1, feeCents: 0, toAmountCents: null, note: 'Ahead', photo: null, atMillis: (soon * 86400 + 12 * 3600 - OFFSET) * 1000, inBudget: true, recurringId: null, offsetSeconds: OFFSET }
  await phoneWrites(walletWith({ includeFuture: false }, [future]), '#/calendar')
  await page.waitFor('document.querySelector(".cal-day.on")', 'the Calendar')
  let w = wallet()
  await page.press('ArrowRight')
  await page.waitFor(`document.querySelector(".cal-day.on")?.dataset.day === "${soon}"`, 'tomorrow')
  assert.equal(await page.eval(`document.querySelectorAll('.cal-day[data-day="${soon}"] .cal-fig').length`), 0)
  assert.equal(await page.eval('document.querySelector(".cal-side .no-record") !== null'), true)
  const p = calendarPage(w, monthOf(soon, w.rules), w.defaultLedger, today)
  assert.deepEqual(await text('.cal-totals .stat-value'), [w.money(p.expense), w.money(p.income), w.money(p.balance)])

  await phoneWrites(walletWith({ includeFuture: true }, [future]), '#/calendar')
  await page.waitFor('document.querySelector(".cal-day.on")', 'the Calendar')
  w = wallet()
  await page.press('ArrowRight')
  await page.waitFor(`document.querySelector(".cal-day.on")?.dataset.day === "${soon}"`, 'tomorrow')
  assert.equal(await one(`.cal-day[data-day="${soon}"] .cal-fig.expense`), w.plain(33300))

  // The Calendar, opened first, made Home's ledger state; Home opened after it fills in the rest.
  await go('#/', 'document.querySelector(".summary")', 'Home')
  assert.deepEqual(await text('.summary .stat-value'), homeFigures(w, { kind: 'month', ym: monthOf(today, w.rules) }))
  assert.deepEqual(page.errors, [])
})

test('a ledger picked on Home is for the moment: another section, or the page hidden over a minute, brings back the default ledger', async () => {
  // A bill in Trip today, and the ledger an older phone last showed (homeLedger) Trip: read no more.
  const ferry = { id: 9100, ledgerId: 2, type: 0, categoryId: 3, accountId: 1, toAccountId: null, amountCents: 1234, currency: 'AUD', rate: 1, feeCents: 0, toAmountCents: null, note: 'Ferry', photo: null, atMillis: (today * 86400 + 30 * 60 - OFFSET) * 1000, inBudget: true, recurringId: null, offsetSeconds: OFFSET }
  await phoneWrites(walletWith({ homeLedger: 2 }, [ferry]), '#/')
  await page.waitFor('document.querySelector(".summary")', 'Home')
  const w = wallet()
  assert.equal(w.defaultLedger, 1)
  const month = { kind: 'month', ym: monthOf(today, w.rules) }
  const figures = ledger => {
    const p = homePage(w, month, ledger, today, now())
    return [w.money(p.expense), w.money(p.income), w.money(p.balance)]
  }
  const chip = () => one('.home-top .ledger-pick .ledger-name')
  const onHome = async name => {
    await go('#/', `document.querySelector(".home-top .ledger-pick .ledger-name")?.textContent === ${JSON.stringify(name)}`, `Home on ${name}`)
  }
  const pickOnHome = async id => {
    await page.click('.home-top .ledger-pick')
    await page.waitFor('document.querySelector(".ledger-list")', 'the ledgers')
    await page.click(`.ledger-list [data-ledger="${id}"]`)
    await page.waitFor('!document.querySelector(".ledger-list")', 'the list to close')
  }
  // Opened on the default ledger, Daily.
  assert.equal(await chip(), 'Daily')
  assert.deepEqual(await text('.summary .stat-value'), figures(1))
  assert.notDeepEqual(figures(1), figures(2))

  // Trip picked: Home, its search and the Filter it opens are Trip's.
  await pickOnHome(2)
  assert.equal(await chip(), 'Trip')
  assert.deepEqual(await text('.summary .stat-value'), figures(2))
  await page.click('.search-input')
  await page.type('ferry')
  await page.waitFor('document.querySelector(".found")', 'the results')
  assert.deepEqual(await page.eval('[...document.querySelectorAll(".home-list .bill-row")].map(r => Number(r.dataset.bill))'), [9100])
  await page.click('.search-filter')
  await page.waitFor('document.querySelector(".filter-summary")', 'the Filter')
  assert.deepEqual(await page.eval('[...document.querySelectorAll(".filter-chip.on[data-ledger]")].map(c => c.dataset.ledger)'), ['2'])
  assert.equal(await one('.filter-summary .stat-value'), '1')
  // Pages opened over Home keep the pick: the Filter, the Calendar, Budget, a new ledger, a new rule.
  await onHome('Trip')
  await page.eval('{ const s = document.querySelector(".search-input"); s.value = ""; s.dispatchEvent(new Event("input")); s.blur() }')
  await go('#/calendar', 'document.querySelector(".cal-day.on")', 'the Calendar')
  assert.equal(await one('.calendar .ledger-pick .ledger-name'), 'Trip')
  await go('#/budget', 'document.querySelector(".main")', 'Budget')
  await go('#/ledgers/new', 'document.querySelector("[data-focus=ledger-name]")', 'New ledger')
  await go('#/recurring/new', 'document.querySelector(".pl-editor")', 'a new rule')
  assert.equal(await one('.pl-row[data-row=ledger] .ledger-name'), 'Trip', 'a new rule starts in the ledger Home shows')
  await onHome('Trip')
  // A new bill starts in it too.
  await page.press('n')
  await page.waitFor('document.querySelector(".editor .bill-ledger")', 'the editor')
  assert.match(await one('.editor .bill-ledger'), /Trip/)
  await page.press('Escape')
  await page.waitFor('!document.querySelector(".editor-veil")', 'the editor to close')

  // Another section: back to Daily.
  await go('#/reports', 'document.querySelector(".report-bar")', 'Reports')
  await onHome('Daily')
  assert.deepEqual(await text('.summary .stat-value'), figures(1))
  // All ledgers, then Accounts and back: Daily again; a new bill and a new rule start in it.
  await pickOnHome(0)
  assert.equal(await chip(), 'All ledgers')
  await page.press('n')
  await page.waitFor('document.querySelector(".editor .bill-ledger")', 'the editor')
  assert.match(await one('.editor .bill-ledger'), /Daily/, 'while Home shows All ledgers, the default ledger')
  await page.press('Escape')
  await page.waitFor('!document.querySelector(".editor-veil")', 'the editor to close')
  await go('#/accounts', 'document.querySelector(".main")', 'Accounts')
  await onHome('Daily')
  await go('#/recurring/new', 'document.querySelector(".pl-editor")', 'a new rule')
  assert.equal(await one('.pl-row[data-row=ledger] .ledger-name'), 'Daily')

  // Reports opens on Daily too, keeps Trip over its own pages, and goes back to Daily from another section.
  await go('#/reports', 'document.querySelector(".report-bar .ledger-pick")', 'Reports')
  assert.equal(await one('.report-bar .ledger-name'), 'Daily')
  assert.equal(await page.eval('!!document.querySelector(".filter-chips")'), false, 'Reset has nothing to undo')
  assert.equal(await page.eval('document.querySelector(".filter-button").classList.contains("on")'), false)
  await page.click('.report-bar .ledger-pick')
  await page.waitFor('document.querySelector(".ledger-list")', 'the ledgers')
  await page.click('.ledger-list [data-ledger="2"]')
  await page.waitFor('document.querySelector(".report-bar .ledger-name")?.textContent === "Trip"', 'Trip')
  await page.eval('document.querySelector("[data-card=expenses] .rank-row").scrollIntoView()')
  await page.click('[data-card=expenses] .rank-row')
  await page.waitFor('document.querySelector(".category-bills")', "the category's bills")
  assert.deepEqual(await page.eval('[...document.querySelectorAll(".category-bills .bill-row")].map(r => Number(r.dataset.bill))'), [9100])
  await page.press('Escape')
  await page.waitFor('document.querySelector(".report-bar .ledger-name")?.textContent === "Trip"', 'Reports, still on Trip')
  await go('#/filter', 'document.querySelector(".filter-summary")', 'the Filter')
  await go('#/reports', 'document.querySelector(".report-bar .ledger-name")?.textContent === "Trip"', 'Reports over the Filter, still on Trip')
  await go('#/mine', 'document.querySelector(".main")', 'Mine')
  await go('#/reports', 'document.querySelector(".report-bar .ledger-name")?.textContent === "Daily"', 'Reports on Daily')

  // Hidden: a short while keeps the pick; more than a minute is the page opened anew.
  await onHome('Daily')
  await pickOnHome(2)
  await page.eval("import('./state.js').then(m => { window.pickClock = 0; m.pickTimer.now = () => window.pickClock })")
  const away = async ms => {
    await page.eval("Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange'))")
    await page.eval(`window.pickClock += ${ms}`)
    await page.eval("delete document.hidden; document.dispatchEvent(new Event('visibilitychange'))")
    await settle()
  }
  try {
    await away(30_000)
    assert.equal(await chip(), 'Trip')
    await away(61_000)
    await page.waitFor('document.querySelector(".home-top .ledger-pick .ledger-name")?.textContent === "Daily"', 'Daily after a minute away')
    assert.deepEqual(await text('.summary .stat-value'), figures(1))
  } finally {
    await page.eval("import('./state.js').then(m => { m.pickTimer.now = () => Date.now() })")
  }
  // Loaded again: Daily, whatever was picked, and nothing about it in the copy or on this laptop.
  await pickOnHome(0)
  await page.eval('location.reload()')
  await page.waitFor('document.querySelector(".home-top .ledger-pick .ledger-name")?.textContent === "Daily"', 'Daily after a reload')
  assert.equal(JSON.parse(server.stored().data.settings).homeLedger, 2, 'the copy keeps what the older phone wrote')
  assert.deepEqual(await page.eval('Object.keys(localStorage).filter(k => /ledger/i.test(k))'), [])

  // A ledger picked, then deleted on another device: the Filter and Reports go back to Daily too.
  const deleted = async id => {
    await page.eval(`import('./state.js').then(m => m.write({ kind: 'ledger.delete', id: ${id} }))`)
    for (const until = Date.now() + 10_000; server.stored().data.ledgers.some(l => l.id === id);) {
      if (Date.now() > until) throw new Error('timed out waiting for the copy')
      await settle(50)
    }
  }
  await go('#/filter', 'document.querySelector(".filter-chip.on[data-ledger=\'1\']")', 'the Filter on Daily')
  await page.click('.filter-chip[data-ledger="1"]')
  await page.click('.filter-chip[data-ledger="2"]')
  await page.waitFor('document.querySelector(".filter-summary .stat-value").textContent === "1"', 'Trip alone')
  await deleted(2)
  await page.waitFor('document.querySelector(".filter-chip.on[data-ledger=\'1\']") && !document.querySelector(".filter-reset")', 'the Filter back on Daily')
  const side = await page.eval(`import('./state.js').then(m => m.write({ kind: 'ledger.save', name: 'Side', cover: 0, currency: 'AUD' }))`)
  await go('#/reports', 'document.querySelector(".report-bar .ledger-pick")', 'Reports')
  await page.click('.report-bar .ledger-pick')
  await page.waitFor(`document.querySelector('.ledger-list [data-ledger="${side}"]')`, 'the ledgers')
  await page.click(`.ledger-list [data-ledger="${side}"]`)
  await page.waitFor('document.querySelector(".report-bar .ledger-name")?.textContent === "Side"', 'Side')
  await deleted(side)
  await page.waitFor('document.querySelector(".report-bar .ledger-name")?.textContent === "Daily" && !document.querySelector(".filter-chips")', 'Reports back on Daily')
  assert.deepEqual(page.errors, [])
})

/** Every amount on the page, in its text or read out: a currency's mark, cents, or a chart's "1.2k" or bare figure. */
const AMOUNTS = `(() => {
  const main = document.querySelector('.main')
  const said = [...main.querySelectorAll('[aria-label], [aria-valuetext], [title]')].flatMap(e => ['aria-label', 'aria-valuetext', 'title'].map(a => e.getAttribute(a) ?? ''))
  const walk = document.createTreeWalker(main, NodeFilter.SHOW_TEXT)
  const words = []
  while (walk.nextNode()) words.push(walk.currentNode.data)
  return [...said, ...words].filter(t => /[$₫€]\\s?\\d|\\d[.,]\\d\\d(?!\\d|%)|\\d[km]$/.test(t))
    .concat([...main.querySelectorAll('.chart-figure')].map(e => e.textContent).filter(Boolean))
})()`

test('coloured words read on what they are on, in light and dark', async () => {
  // Amounts were 2 to 1 and the budget's percentage 1.4 to 1 on white.
  const pale = `(async () => {
    const { contrast, mix } = await import('./lib/colour.js')
    const g = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
    const rgba = c => { g.clearRect(0, 0, 1, 1); g.fillStyle = c; g.fillRect(0, 0, 1, 1); const d = [...g.getImageData(0, 0, 1, 1).data]; return [d.slice(0, 3), d[3] / 255] }
    const ground = el => { const [c, a] = rgba(getComputedStyle(el).backgroundColor); return a === 1 || !el.parentElement ? c : mix(c, ground(el.parentElement), a) }
    const words = [...document.querySelectorAll('.row-amount, .arrow, .accent-words, .tag-chip, .version')]
    return { seen: [...new Set(words.map(el => el.classList[0]))].sort().join(), pale: words.map(el => [el.textContent, contrast(rgba(getComputedStyle(el).color)[0], ground(el)) * (getComputedStyle(el).opacity === '1' ? 1 : 0)]).filter(([, r]) => r < 4.45) }
  })()`
  await phoneWrites(walletWith({ budgetEnabled: true, showTagsOnCard: true }), '#/')
  for (const dark of [false, true]) {
    await page.scheme(dark)
    await settle()
    assert.deepEqual(await page.eval(pale), { seen: 'accent-words,arrow,row-amount,tag-chip,version', pale: [] }, dark ? 'dark' : 'light')
  }
})

test("the eye on Accounts covers every amount on Home, the Calendar and Reports, from a page's first frame", async () => {
  await phoneWrites(walletWith({ showBaseSymbol: true }), '#/accounts')
  await page.waitFor('document.querySelector(".ticket")', 'Accounts')
  const category = wallet().ranking(wallet().bills.filter(b => billDay(b) <= today), 0, true)[0].category.id
  const pages = [
    ['#/', 'document.querySelector(".summary .stat-value") && document.querySelector(".home-list .bill-row")'],
    ['#/calendar', 'document.querySelector(".cal-totals .stat-value")'],
    ['#/reports', 'document.querySelector("[data-card=pace] .chart-grid") && document.querySelector(".trend-svg")'],
    [`#/reports/category/0/${category}/top`, 'document.querySelector(".category-summary")']
  ]
  // Open, each has amounts for the check to find.
  for (const [to, ready] of pages) {
    await go(to, ready, to)
    assert.notDeepEqual(await page.eval(AMOUNTS), [], `${to} open`)
  }
  await go('#/accounts', 'document.querySelector(".ticket")', 'Accounts')
  await page.click('.topbar .icon-button[aria-label="Hide amounts"]')
  // Looked at after every change to the page, before it is painted.
  await page.eval(`window.seen = []; new MutationObserver(() => { if (document.querySelector('.main') && !location.hash.startsWith('#/accounts') && !location.hash.startsWith('#/filter')) window.seen.push(...${AMOUNTS}) }).observe(document.body, { childList: true, subtree: true, characterData: true })`)
  for (const [to, ready] of pages) {
    await go(to, ready, to)
    await settle()
    assert.deepEqual(await page.eval(AMOUNTS), [], `${to} covered`)
    assert.ok((await page.eval('document.querySelector(".main").textContent')).includes('****'), to)
  }
  // A chart's point and Home's search too.
  await go('#/reports', pages[2][1], 'Reports')
  await page.eval('document.querySelector("[data-card=pace] [tabindex]").focus()')
  await page.press('ArrowLeft')
  assert.deepEqual(await page.eval(AMOUNTS), [])
  await go('#/', pages[0][1], 'Home')
  await page.click('.home-search .search-input')
  await page.type('a')
  await page.waitFor('document.querySelector(".found")', 'what was found')
  assert.deepEqual(await page.eval(AMOUNTS), [])
  assert.deepEqual(await page.eval('window.seen'), [], 'shown for a moment')
  // The Filter isn't one of them, and shows its amounts.
  await go('#/filter', 'document.querySelector(".filter-summary .stat-value")', 'the Filter')
  assert.notDeepEqual(await page.eval(AMOUNTS), [])
  // Loaded anew, hidden still; opened again, all back.
  await go('#/', pages[0][1], 'Home')
  await page.eval('window.before = true; location.reload()')
  await page.waitFor(`!window.before && ${pages[0][1]}`, 'Home loaded anew')
  assert.deepEqual(await page.eval(AMOUNTS), [])
  await go('#/accounts', 'document.querySelector(".ticket")', 'Accounts')
  await page.click('.topbar .icon-button[aria-label="Show amounts"]')
  await go('#/', pages[0][1], 'Home')
  assert.deepEqual((await text('.summary .stat-value')), homeFigures(wallet(), { kind: 'month', ym: monthOf(today, wallet().rules) }))
  assert.deepEqual(page.errors, [])
})

/**
 * Opens Home anew with a clock the test can move ([ahead] milliseconds on, at once or later by
 * window.ahead), and the page's look at it each minute ten times a second.
 */
let clocked = false
async function openAt(ahead = 0) {
  if (!clocked) {
    await page.call('Page.addScriptToEvaluateOnNewDocument', { source: `
      const Real = Date, every = setInterval
      window.ahead = location.protocol === 'about:' ? 0 : Number(sessionStorage.getItem('ahead') ?? 0)
      window.Date = class extends Real {
        constructor(...a) { a.length ? super(...a) : super(Real.now() + window.ahead) }
        static now() { return Real.now() + window.ahead }
      }
      window.setInterval = (f, ms, ...a) => every(f, ms === 60000 ? 100 : ms, ...a)` })
    clocked = true
  }
  await page.eval(`sessionStorage.setItem('ahead', ${ahead})`)
  await page.goto('about:blank')
  await page.goto(server.base)
  await page.waitFor('document.querySelector(".summary")', 'Home')
}

test('on New Year\'s Eve and Day, this week is in the list to pick from, whichever year it is counted in', async () => {
  const w = wallet()
  for (const day of [dayOf(2027, 1, 1), dayOf(2025, 12, 31)]) {
    await openAt((day - today) * 86400000)
    await page.click('.switcher-label')
    await page.click('.pp-kinds .segment:nth-child(1)')
    await settle(200)
    await page.click('.pp-week.current')
    await page.waitFor('document.querySelector(".switcher-label").textContent.startsWith("Week")', 'a week')
    assert.equal(await one('.switcher-label'), periodLabel({ kind: 'week', day }, w.rules, day))
    await page.click('.switcher-label')
    await page.waitFor('document.querySelector(".pp-week.current.on")', 'the week chosen in the list')
    await page.press('Escape')
  }
  await openAt()
  assert.deepEqual(page.errors, [])
})

test('a page left open into a new month shows that month; one picked to look at stays', async () => {
  const w = wallet()
  const ym = monthOf(today, w.rules)
  const next = monthRange(ym + 1, w.rules).start
  const name = m => periodLabel({ kind: 'month', ym: m }, w.rules, next)
  const turn = () => page.eval(`window.ahead = ${(next - today) * 86400000}`)
  const label = () => one('.switcher-label')

  await openAt()
  await go('#/reports', 'document.querySelector(".reports")', 'Reports')
  await go('#/calendar', 'document.querySelector(".calendar")', 'the Calendar')
  await go('#/', 'document.querySelector(".summary")', 'Home')
  await turn()
  await settle(400)
  assert.equal(await label(), name(ym + 1), 'Home')
  await go('#/reports', 'document.querySelector(".reports")', 'Reports')
  assert.equal(await label(), name(ym + 1), 'Reports')
  await go('#/calendar', 'document.querySelector(".calendar")', 'the Calendar')
  assert.equal(await label(), name(ym + 1), 'the Calendar')

  await openAt()
  await page.press('ArrowLeft')
  await turn()
  await settle(400)
  assert.equal(await label(), name(ym - 1), 'a month picked')
  assert.deepEqual(page.errors, [])
})
