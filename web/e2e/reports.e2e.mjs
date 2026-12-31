// Reports in headless Chromium against the real server on a throwaway folder, with the made-up year
// (web/test/sample.mjs's richDoc): each card's figures against lib/insights.js, the periods, the
// filter, the charts by pointer and keyboard, a category's bills, and a copy that is never written.
//
//     node --test web/e2e/reports.e2e.mjs

import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import {
  average, averageUnits, budgetAt, categoryBills, dearestDay, daily, flows, focusMonth, inRange, mix, monthWindow, NO_FILTER, openingFilter, pace, pointTitle,
  reportBills, topBills, trend
} from '../lib/insights.js'
import { netWorth } from '../lib/networth.js'
import { dayHeader, monthLabel, monthOf, periodLabel, periodRange, shiftPeriod } from '../lib/periods.js'
import { EXPENSE, INCOME, totals, Wallet } from '../lib/wallet.js'
import { richDoc } from '../test/sample.mjs'
import { LOGIN, USER, startServer } from '../test/support.mjs'
import { launch } from './cdp.mjs'

// The made-up phone and the browser both at +10:00, with no summer time.
const ZONE = 'Pacific/Guam'
const today = Math.floor((Date.now() + 10 * 3600 * 1000) / 86400000)

let server
let browser
let page
let original

before(async () => {
  server = await startServer()
  browser = await launch({ width: 1094, height: 862 })
  await server.phonePut(richDoc(today))
  original = JSON.stringify(server.stored().data)
  page = await browser.newPage()
  await page.zone(ZONE)
})

after(async () => {
  await browser?.close()
  await server?.stop()
})

const wallet = () => new Wallet(server.stored().data)
const one = (selector, what = 'textContent') => page.eval(`document.querySelector(${JSON.stringify(selector)})?.${what} ?? null`)
const all = selector => page.eval(`[...document.querySelectorAll(${JSON.stringify(selector)})].map(e => e.textContent)`)
const attr = (selector, name) => page.eval(`document.querySelector(${JSON.stringify(selector)})?.getAttribute(${JSON.stringify(name)}) ?? null`)
const settle = (ms = 120) => new Promise(r => setTimeout(r, ms))
const focus = selector => page.eval(`document.querySelector(${JSON.stringify(selector)}).focus()`)
const hoverAt = async (selector, fx, fy = 0.5) => {
  const b = await page.box(selector)
  await page.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: b.x + b.w * fx, y: b.y + b.h * fy })
  await settle()
}
const away = () => page.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 2, y: 2 })
const reports = async () => {
  await page.eval('location.hash = "#/reports"')
  await page.waitFor('document.querySelector("[data-card=trend] .trend-svg")', 'Reports')
}
/** Reports as it opens, on this month: a test's choices go with the page. */
const fresh = async () => {
  await page.eval('location.hash = "#/reports"; location.reload()')
  await settle(200)
  await page.waitFor('document.querySelector("[data-card=trend] .trend-svg") && document.querySelector("[data-card=top]")', 'Reports')
}

/** This month's report as the phone works it out, with [filter]: as Reports opens, on the default ledger, unless given. */
function month(filter = null) {
  const w = wallet()
  filter ??= openingFilter(w)
  const period = { kind: 'month', ym: monthOf(today, w.rules) }
  const range = periodRange(period, w.rules)
  const bills = reportBills(w, filter, today)
  return { w, period, range, bills, inPeriod: inRange(bills, range) }
}

test('Reports opens on this month with the figures the phone works out', async () => {
  await page.goto(server.base)
  await page.waitFor('document.querySelector("form.signin")', 'sign-in')
  await page.click('input[name=username]')
  await page.type(USER)
  await page.click('input[name=password]')
  await page.type(LOGIN)
  await page.press('Enter')
  await page.waitFor('document.querySelectorAll(".bill-row").length > 3', 'Home')
  await reports()
  const { w, period, range, bills, inPeriod } = month()
  const t = totals(inPeriod)
  assert.equal(await one('.switcher-label'), periodLabel(period, w.rules, today))
  assert.deepEqual(await all('.report-totals .stat-value'), [w.money(t.expense), w.money(t.income), w.money(t.income - t.expense)])
  // The trend: the period's total and its average over the days begun.
  const avg = average(t.expense, averageUnits(period, range, today, w.rules))
  assert.deepEqual(await all('.trend-figures .figure-value'), [w.money(t.expense), w.money(avg)])
  assert.equal(await attr('.trend-chart', 'aria-valuemax'), String(range.end - range.start))
  // The rankings, the ten largest bills.
  for (const [type, name] of [[EXPENSE, 'Expenses'], [INCOME, 'Income']]) {
    const ranks = w.ranking(inPeriod, type, true)
    assert.deepEqual(await all(`.ranking[aria-label="${name} ranking"] .rank-name`), ranks.slice(0, 5).map((r, i) => `${i + 1} ${r.category?.name ?? 'Uncategorised'}`))
  }
  const top = topBills(inPeriod, EXPENSE)
  assert.ok(top.length > 3)
  assert.deepEqual(await page.eval('[...document.querySelectorAll("[data-card=top] .bill-row")].map(r => r.dataset.bill)'), top.map(b => String(b.id)))
  assert.deepEqual(await all('[data-card=top] .rank-badge'), top.map((_, i) => String(i + 1)))
  // Pace: this month so far against last month and the even-spread budget, as of today.
  const budget = w.overall(period.ym, today)?.budgetCents ?? null
  const p = pace(bills, period, today, w.rules, budget)
  const at = p.elapsed - 1
  // The budget as spread evenly up to the day shown.
  assert.deepEqual(await all('[data-card=pace] .figure-value'), [w.money(p.now[at]), w.money(p.against[at].cents), w.money(budgetAt(p, at))])
  assert.equal((await all('[data-card=pace] .figure-label'))[1], p.against[at].label, 'named by the days it is')
  // Daily spending opens on the dearest day.
  const byDay = daily(bills, range)
  const dear = dearestDay(byDay)
  assert.equal(await one('[data-card=daily] .card-aside'), `${dayHeader(dear)}  ${w.money(byDay.get(dear))}`)
  // Income and expenses, categories by month and net assets on this month.
  const months = monthWindow(period, range, w.rules)
  const f = flows(bills, months, w.rules).at(-1)
  assert.deepEqual(await all('[data-card=flow] .figure-value'), [w.money(f.income), w.money(f.expense), w.money(f.net)])
  const focused = focusMonth(period, months, today, w.rules)
  const slices = mix(w, bills, months, w.rules)
  const total = slices.reduce((s, sl) => s + sl.perMonth[months.indexOf(focused)], 0)
  assert.match(await one('[data-card=mix] .card-aside'), new RegExp(`${w.money(total).replace(/[$.]/g, '\\$&')}$`))
  const net = netWorth(w, today, { through: months.at(-1) })
  assert.equal(await one('[data-card=net] .figure-value'), w.money(net.at(-1).cents))
  // Two columns in a wide window.
  assert.equal(await page.eval('document.querySelectorAll(".report-columns > .report-stack").length'), 2)
  assert.deepEqual(page.errors, [])
})

test('the arrows, T and the picker change the period; Year shows its accounting months', async () => {
  const w = wallet()
  const now = { kind: 'month', ym: monthOf(today, w.rules) }
  await page.press('ArrowLeft')
  assert.equal(await one('.switcher-label'), periodLabel(shiftPeriod(now, -1), w.rules, today))
  const { inPeriod } = (() => {
    const range = periodRange(shiftPeriod(now, -1), w.rules)
    return { inPeriod: inRange(reportBills(w, NO_FILTER, today), range) }
  })()
  assert.equal(await one('.report-totals .stat-value'), w.money(totals(inPeriod).expense))
  await page.press('ArrowRight')
  await page.press('ArrowRight')
  assert.equal(await one('.switcher-label'), periodLabel(shiftPeriod(now, 1), w.rules, today))
  await page.press('t')
  assert.equal(await one('.switcher-label'), periodLabel(now, w.rules, today))
  // Year, from the picker: twelve points and no daily calendar.
  await page.click('.switcher-label')
  await page.waitFor('document.querySelector(".period-pop")', 'the picker')
  await page.eval('[...document.querySelectorAll(".pp-kinds .segment")].find(b => b.textContent === "Year").click()')
  await settle()
  await page.click('.pp-years .current')
  await page.waitFor('document.querySelector(".switcher-label").textContent.length === 4', 'the year')
  assert.equal(await attr('.trend-chart', 'aria-valuemax'), '11')
  const year = { kind: 'year', year: Number(await one('.switcher-label')) }
  const yRange = periodRange(year, w.rules)
  const points = trend(reportBills(w, NO_FILTER, today), year, yRange, EXPENSE, w.rules)
  await focus('.trend-chart')
  await page.press('Home')
  assert.equal(await attr('.trend-chart', 'aria-valuetext'), `${pointTitle(points[0], true)}  ${w.money(points[0].cents)}`)
  // A year's days are week columns, with the weekday letters under the averages.
  await page.waitFor('document.querySelectorAll(".heat-svg .heat-cell").length >= 365', "the year's days")
  await page.press('End')
  await page.press('ArrowRight')
  assert.equal(await one('.switcher-label'), String(year.year), "on a chart the arrows are its own, even at its end")
  await page.press('ArrowLeft')
  await page.eval('document.activeElement.blur()')
  await page.press('ArrowLeft')
  assert.equal(await one('.switcher-label'), String(year.year - 1))
  await page.press('t')
  assert.equal(await one('.switcher-label'), periodLabel({ kind: 'year', year: year.year }, w.rules, today), 'T goes to this period of the same kind')
  // Back to this month.
  await page.click('.switcher-label')
  await page.waitFor('document.querySelector(".period-pop")', 'the picker')
  await page.eval('[...document.querySelectorAll(".pp-kinds .segment")].find(b => b.textContent === "Month").click()')
  await settle()
  await page.click('.pp-now')
  await page.waitFor(`document.querySelector(".switcher-label").textContent === ${JSON.stringify(periodLabel(now, w.rules, today))}`, 'this month')
  assert.deepEqual(page.errors, [])
})

test('the trend shows the point under the pointer, steps with the arrows and switches to Income', async () => {
  await fresh()
  const { w, period, range, bills } = month()
  const points = trend(bills, period, range, EXPENSE, w.rules)
  await hoverAt('.trend-frame', 0.02)
  assert.equal(await one('.trend-chart .chart-tip', 'hidden'), false)
  assert.equal(await one('.trend-chart .chart-tip'), `${pointTitle(points[0], false)}  ${w.money(points[0].cents)}`)
  await away()
  await settle()
  assert.equal(await one('.trend-chart .chart-tip', 'hidden'), true, 'the pointer gone, nothing kept: no tip')
  await focus('.trend-chart')
  await page.press('End')
  const last = points.length - 1
  assert.equal(await attr('.trend-chart', 'aria-valuenow'), String(last))
  await page.press('ArrowLeft')
  assert.equal(await attr('.trend-chart', 'aria-valuenow'), String(last - 1))
  assert.equal(await one('.trend-chart .chart-tip'), `${pointTitle(points[last - 1], false)}  ${w.money(points[last - 1].cents)}`)
  assert.equal(await one('.switcher-label'), periodLabel(period, w.rules, today), "the chart's arrows never change the period")
  await page.press('Escape')
  assert.equal(await attr('.trend-chart', 'aria-valuenow'), null, 'Escape lets the point go')
  await page.eval('document.activeElement.blur()')
  // Income: its own total and average.
  await page.eval('[...document.querySelectorAll("[data-card=trend] .segment")].find(b => b.textContent === "Income").click()')
  await settle()
  const income = totals(inRange(bills, range)).income
  assert.deepEqual(await all('.trend-figures .figure-value'), [w.money(income), w.money(average(income, averageUnits(period, range, today, w.rules)))])
  await page.eval('[...document.querySelectorAll("[data-card=trend] .segment")].find(b => b.textContent === "Expenses").click()')
  assert.deepEqual(page.errors, [])
})

test('the trend scrolls or fits, and the laptop keeps the choice', async () => {
  assert.equal(await page.eval('!!document.querySelector(".trend-frame.scroll")'), false)
  await page.click('.fit-toggle')
  await page.waitFor('document.querySelector(".trend-frame.scroll")', 'the scrolled trend')
  assert.equal(await page.eval('localStorage.getItem("xrnwal.trendScroll")'), 'true')
  await page.waitFor('document.querySelector(".trend-frame").scrollWidth > document.querySelector(".trend-frame").clientWidth', 'a month wider than the card')
  await page.eval('location.reload()')
  await page.waitFor('document.querySelector(".trend-frame.scroll")', 'the scrolled trend again')
  await page.click('.fit-toggle')
  await page.waitFor('!document.querySelector(".trend-frame.scroll")', 'the fitted trend')
  assert.equal(await page.eval('localStorage.getItem("xrnwal.trendScroll")'), 'false')
  assert.equal(original, JSON.stringify(server.stored().data), "the phone's setting is never written")
  assert.deepEqual(page.errors, [])
})

test('the other charts follow the pointer and the keyboard', async () => {
  await fresh()
  const { w, period, range, bills } = month()
  // Pace: the first day's totals now and before.
  const p = pace(bills, period, today, w.rules, w.overall(period.ym, today)?.budgetCents ?? null)
  await focus('.pace-chart')
  await page.press('Home')
  assert.deepEqual((await all('[data-card=pace] .figure-value')).slice(0, 2), [w.money(p.now[0]), w.money(p.against[0].cents)])
  // Daily: the arrows step a day, never past today.
  const byDay = daily(bills, range)
  await focus('.heat-chart')
  await page.press('Home')
  assert.equal(await one('[data-card=daily] .card-aside'), `${dayHeader(range.start)}  ${w.money(byDay.get(range.start) ?? 0)}`)
  await page.press('ArrowRight')
  const second = Math.min(range.start + 1, today)
  assert.equal(await one('[data-card=daily] .card-aside'), `${dayHeader(second)}  ${w.money(byDay.get(second) ?? 0)}`)
  await page.press('End')
  assert.ok(Number(await attr('.heat-chart', 'aria-valuenow')) <= today - range.start)
  // Income and expenses: the first month's three figures.
  const months = monthWindow(period, range, w.rules)
  const f = flows(bills, months, w.rules)
  await focus('.flow-chart')
  await page.press('Home')
  assert.deepEqual(await all('[data-card=flow] .figure-value'), [w.money(f[0].income), w.money(f[0].expense), w.money(f[0].net)])
  // Net assets: a month and its change from the one before.
  const net = netWorth(w, today, { through: months.at(-1) })
  await focus('.net-chart')
  await page.press('End')
  await page.press('ArrowLeft')
  const i = net.length - 2
  assert.deepEqual(await all('[data-card=net] .figure-value'), [w.money(net[i].cents), w.signed(net[i].cents - net[i - 1].cents)])
  assert.equal(await all('[data-card=net] .figure-label span:last-child').then(l => l[0]), monthLabel(net[i].ym, today))
  // The pie lights its row under the pointer.
  await page.eval('document.activeElement.blur()')
  await page.eval('document.querySelector("[data-card=expenses]").scrollIntoView()')
  await hoverAt('[data-card=expenses] .rank-row', 0.5)
  assert.equal(await page.eval('document.querySelectorAll("[data-card=expenses] .pie-slice.dim").length > 0'), true)
  await away()
  assert.deepEqual(page.errors, [])
})

test('the filter sheet sets tags, ledgers and accounts; chips show and drop them', async () => {
  await fresh()
  await page.eval('document.querySelector(".main").scrollTop = 0')
  await page.press('f')
  await page.waitFor('document.querySelector(".filter-sheet")', 'the filter')
  await page.click('[data-filter="tags-1"]')
  assert.equal(await attr('[data-filter="tags-1"]', 'aria-pressed'), 'true')
  // Reset clears the sheet's choices; Escape leaves the filter as it was.
  await page.click('.filter-sheet .text-button')
  assert.equal(await attr('[data-filter="tags-1"]', 'aria-pressed'), 'false')
  await page.press('Escape')
  await page.waitFor('!document.querySelector(".filter-sheet")', 'the sheet to close')
  assert.equal(await page.eval('!!document.querySelector(".filter-chips")'), false)
  // Everyday and Cash, confirmed with Enter.
  await page.press('f')
  await page.waitFor('document.querySelector(".filter-sheet")', 'the filter')
  await page.click('[data-filter="accounts-2"]')
  await page.click('[data-filter="accounts-1"]')
  await page.press('Enter')
  await page.waitFor('document.querySelector(".filter-chips")', 'the chips')
  assert.deepEqual(await all('.filter-chip-name'), ['Everyday', 'Cash'])
  assert.equal(await page.eval('document.querySelector(".filter-button").classList.contains("on")'), true)
  const filter = { tags: [], ledgers: [], accounts: [2, 1] }
  const { w, inPeriod } = month(filter)
  assert.deepEqual(await all('.report-totals .stat-value'), [w.money(totals(inPeriod).expense), w.money(totals(inPeriod).income), w.money(totals(inPeriod).income - totals(inPeriod).expense)])
  assert.equal(await page.eval('!!document.querySelector("[data-card=net]")'), false, "net assets don't follow a filter")
  assert.equal((await all('[data-card=pace] .figure-label')).length, 2, 'no budget for a filtered few')
  // One chip's × drops it.
  await page.click('[aria-label="Remove Cash"]')
  assert.deepEqual(await all('.filter-chip-name'), ['Everyday'])
  const everyday = month({ tags: [], ledgers: [], accounts: [2] })
  assert.equal(await one('.report-totals .stat-value'), w.money(totals(everyday.inPeriod).expense))
  // The ledger chip is the filter's ledger.
  await page.click('.ledger-pick')
  await page.waitFor('document.querySelector(".ledger-list")', 'the ledgers')
  await page.click('.ledger-list [data-ledger="2"]')
  await page.waitFor('document.querySelector(".ledger-pick .ledger-name").textContent === "Trip"', 'Trip')
  const trip = month({ tags: [], ledgers: [2], accounts: [2] })
  assert.equal(await one('.report-totals .stat-value'), w.money(totals(trip.inPeriod).expense))
  // Reset goes back to the default ledger, as Reports opens: nothing to undo, net assets and the budget back.
  await page.click('.filter-reset')
  await page.waitFor('!document.querySelector(".filter-chips")', 'no chips')
  assert.equal(await one('.ledger-pick .ledger-name'), 'Daily')
  assert.equal(await page.eval('document.querySelector(".filter-button").classList.contains("on")'), false)
  assert.equal(await page.eval('!!document.querySelector("[data-card=net]")'), true)
  assert.equal((await all('[data-card=pace] .figure-label')).length, 3, 'the budget, as Reports opens')
  // Every ledger in use: Reset can bring the default ledger back, and net assets and the budget stay.
  await page.click('.ledger-pick')
  await page.waitFor('document.querySelector(".ledger-list")', 'the ledgers')
  await page.click('.ledger-list [data-ledger="0"]')
  await page.waitFor('document.querySelector(".ledger-pick .ledger-name").textContent === "All ledgers"', 'All ledgers')
  assert.deepEqual(await all('.filter-chips button'), ['Reset'])
  assert.equal(await page.eval('document.querySelector(".filter-button").classList.contains("on")'), true)
  const every = month(NO_FILTER)
  assert.equal(await one('.report-totals .stat-value'), w.money(totals(every.inPeriod).expense))
  assert.equal(await page.eval('!!document.querySelector("[data-card=net]")'), true)
  assert.equal((await all('[data-card=pace] .figure-label')).length, 3, 'the budget spans every ledger in use')
  // The sheet's Reset picks the default ledger again.
  await page.press('f')
  await page.waitFor('document.querySelector(".filter-sheet")', 'the filter')
  assert.equal(await attr('[data-filter="ledgers-1"]', 'aria-pressed'), 'false')
  await page.click('.filter-sheet .text-button')
  assert.equal(await attr('[data-filter="ledgers-1"]', 'aria-pressed'), 'true')
  await page.eval('[...document.querySelectorAll(".filter-sheet button")].find(b => b.textContent === "Confirm").click()')
  await page.waitFor('document.querySelector(".ledger-pick .ledger-name").textContent === "Daily" && !document.querySelector(".filter-chips")', 'Daily')
  assert.deepEqual(page.errors, [])
})

test('net assets stay out while Accounts hides the amounts', async () => {
  await page.eval('localStorage.setItem("xrnwal.hideAmounts", "true"); location.hash = "#/reports/"')
  await page.waitFor('!document.querySelector("[data-card=net]")', 'net assets to go')
  await page.eval('localStorage.removeItem("xrnwal.hideAmounts"); location.hash = "#/reports"')
  await page.waitFor('document.querySelector("[data-card=net]")', 'net assets back')
  assert.deepEqual(page.errors, [])
})

test("a ranking row opens its category's bills, and Escape comes back", async () => {
  await fresh()
  const { w, inPeriod } = month()
  const first = w.ranking(inPeriod, EXPENSE, true)[0]
  await page.eval('document.querySelector("[data-card=expenses] .rank-row").scrollIntoView()')
  await page.click('[data-card=expenses] .rank-row')
  await page.waitFor('document.querySelector(".category-bills")', "the category's bills")
  assert.equal(await page.eval('location.hash'), `#/reports/category/0/${first.category.id}/top`)
  assert.equal(await one('.category-head .title'), first.category.name)
  const mine = categoryBills(w, inPeriod, EXPENSE, first.category.id, true)
  assert.equal(mine.length, first.count)
  assert.deepEqual((await page.eval('[...document.querySelectorAll(".category-bills .bill-row")].map(r => r.dataset.bill)')).sort(), mine.map(b => String(b.id)).sort())
  assert.equal(await one('.category-summary .figure-value'), w.money(first.cents))
  // Its own period switcher: the month before.
  await page.press('ArrowLeft')
  const before = inRange(reportBills(w, NO_FILTER, today), periodRange(shiftPeriod({ kind: 'month', ym: monthOf(today, w.rules) }, -1), w.rules))
  const then = categoryBills(w, before, EXPENSE, first.category.id, true)
  assert.equal(await page.eval('document.querySelectorAll(".category-bills .bill-row").length'), then.length)
  await page.press('ArrowRight')
  await page.press('Escape')
  await page.waitFor('document.querySelector("[data-card=trend]")', 'Reports')
  assert.equal(await page.eval('location.hash'), '#/reports')
  assert.deepEqual(page.errors, [])
})

test('a top bill opens in the editor, and nothing on Reports writes the copy', async () => {
  await fresh()
  const { inPeriod } = month()
  const top = topBills(inPeriod, EXPENSE)[0]
  await page.eval('document.querySelector("[data-card=top]").scrollIntoView()')
  await page.click('[data-card=top] .bill-row')
  await page.waitFor('document.querySelector(".editor")', 'the editor')
  assert.equal((await one('.editor .amount-text')).replace(/,/g, ''), String(top.amountCents / 100))
  await page.press('Escape')
  await page.waitFor('!document.querySelector(".editor-veil")', 'the editor to close')
  // Income's largest.
  await page.eval('[...document.querySelectorAll("[data-card=top] .segment")].find(b => b.textContent === "Income").click()')
  await settle()
  assert.deepEqual(await page.eval('[...document.querySelectorAll("[data-card=top] .bill-row")].map(r => r.dataset.bill)'), topBills(inPeriod, INCOME).map(b => String(b.id)))
  assert.equal(original, JSON.stringify(server.stored().data))
  assert.deepEqual(page.errors, [])
})

test('a narrow window has one column in the phone order', async () => {
  await fresh()
  await page.call('Emulation.setDeviceMetricsOverride', { width: 700, height: 862, deviceScaleFactor: 1, mobile: false })
  await page.waitFor('!document.querySelector(".report-columns")', 'one column')
  assert.deepEqual(await page.eval('[...document.querySelectorAll("[data-card]")].map(c => c.dataset.card)'),
    ['trend', 'pace', 'daily', 'expenses', 'income', 'flow', 'mix', 'net', 'top'])
  await page.call('Emulation.clearDeviceMetricsOverride')
  assert.deepEqual(page.errors, [])
})

// Last: it writes the copy, which the tests above check is never written.
test('an archived ledger is left out until its chip, last under Archived, is picked', async () => {
  const shown = async () => all('.report-totals .stat-value')
  const figures = (w, bills) => [w.money(totals(bills).expense), w.money(totals(bills).income), w.money(totals(bills).income - totals(bills).expense)]
  const stored = async (check, what) => {
    for (const until = Date.now() + 10_000; !check(server.stored().data);) {
      if (Date.now() > until) throw new Error(`timed out waiting for the copy: ${what}`)
      await settle(50)
    }
  }
  // Two of this month's expenses moved to Trip, which is then archived as its menu on My Ledgers does.
  const moved = topBills(month().inPeriod, EXPENSE).slice(0, 2).map(b => b.id)
  await page.eval(`import('./state.js').then(m => m.write({ kind: 'batch', edits: ${JSON.stringify(moved)}.map(id => ({ kind: 'update', id, changed: { ledgerId: 2 } })) }))`)
  await stored(d => d.bills.filter(b => moved.includes(b.id)).every(b => b.ledgerId === 2), 'moved')
  const before = month()
  const trip = month({ tags: [], ledgers: [2], accounts: [] })
  assert.deepEqual(trip.inPeriod.map(b => b.id).sort(), [...moved].sort())
  await page.eval(`import('./state.js').then(m => m.write({ kind: 'ledger.archive', id: 2, archived: true }))`)
  await stored(d => d.ledgers.find(l => l.id === 2).archived === true, 'archived')
  await fresh()
  const now = month()
  assert.ok(now.w.archivedIds.has(2))
  assert.deepEqual(now.inPeriod.map(b => b.id), before.inPeriod.filter(b => b.ledgerId !== 2).map(b => b.id))
  assert.deepEqual(await shown(), figures(now.w, now.inPeriod))
  // The sheet: the ledgers in use, then Trip under Archived.
  await page.eval('document.querySelector(".main").scrollTop = 0')
  await page.press('f')
  await page.waitFor('document.querySelector(".filter-sheet")', 'the filter')
  assert.deepEqual(await all('[data-group="ledgers"] .filter-group-sub'), ['Archived'])
  assert.deepEqual(await page.eval(`[...document.querySelectorAll('[data-group="ledgers"] .filter-chip')].map(c => c.dataset.filter)`), ['ledgers-1', 'ledgers-2'])
  assert.equal(await page.eval(`document.querySelector('[data-group="ledgers"] .filter-group-sub').nextElementSibling.contains(document.querySelector('[data-filter="ledgers-2"]'))`), true)
  // Opened on the default ledger, Daily: Trip instead.
  assert.equal(await attr('[data-filter="ledgers-1"]', 'aria-pressed'), 'true')
  await page.click('[data-filter="ledgers-1"]')
  await page.click('[data-filter="ledgers-2"]')
  await page.press('Enter')
  // A lone ledger is the ledger chip's, which lists it last, under Archived, too.
  await page.waitFor('document.querySelector(".ledger-pick .ledger-name").textContent === "Trip"', 'Trip')
  assert.deepEqual(await shown(), figures(trip.w, trip.inPeriod))
  await page.click('.ledger-pick')
  await page.waitFor('document.querySelector(".ledger-list")', 'the ledgers')
  assert.deepEqual(await all('.ledger-list .choice-head'), ['Archived'])
  assert.deepEqual(await page.eval(`[...document.querySelectorAll('.ledger-list [data-ledger]')].map(c => c.dataset.ledger)`), ['0', '1', '2'])
  await page.click('.ledger-list [data-ledger="0"]')
  await page.waitFor('document.querySelector(".ledger-pick .ledger-name").textContent === "All ledgers"', 'All ledgers')
  const every = month(NO_FILTER)
  assert.deepEqual(await shown(), figures(every.w, every.inPeriod))
  assert.deepEqual(page.errors, [])
})
