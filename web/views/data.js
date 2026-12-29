// Export Data and Import Data (ui/Assist.kt's ExportScreen and ImportScreen) and Data
// synchronization with its Earlier copies (ui/SyncScreen.kt). Export writes the CSV the phone writes
// (lib/csv.js) and hands it to the browser as a download; Import reads a file chosen or dropped, shows
// what it holds and which bills are already here, and adds the rest as one edit. Data
// synchronization shows the server's copy this page works on and the copies it keeps, any of which
// the wallet can go back to: the copy it replaces is kept with the others, so that can be undone.

import { chooseDialog, confirmDialog, datePicker, listGroup, listRow, menu, sheet } from '../components.js'
import { problemText } from '../lib/api.js'
import { AlreadyStored, alreadyIn, exportBills, exportQuery, fingerprint, missingRates, readBills, storedFingerprint, template, writeBills } from '../lib/csv.js'
import { fyLabel, fyOf, fyRange, isoDay } from '../lib/periods.js'
import { copyProblem, whenText } from '../lib/settings.js'
import { billCount, EXPENSE, INCOME, totals, TRANSFER, Wallet } from '../lib/wallet.js'
import { api, readOnlyNow, render, S, today, uiOf, write } from '../state.js'
import { h, icon, toast } from '../ui.js'
import { addRateFor } from './currencies.js'
import { onMenu, settingsPage, sideCard } from './settings.js'

const TYPE_LABELS = [[EXPENSE, 'Expenses'], [INCOME, 'Income'], [TRANSFER, 'Transfer']]
const TYPE_WORDS = { [EXPENSE]: 'Expense', [INCOME]: 'Income', [TRANSFER]: 'Transfer' }

/** [text] saved by the browser as [name]. */
export function download(name, text, type = 'text/csv') {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const a = h('a', { href: url, download: name, hidden: true })
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

const button = (label, run, { primary = true, disabled = false, attrs = {} } = {}) =>
  h('button', { class: primary ? 'solid' : 'text-button', type: 'button', text: label, disabled, on: { click: run }, ...attrs })

/** A small table of bills: day, what, note and amount in its own currency. */
function billTable(w, bills, { marked = null, limit = 8 } = {}) {
  const shown = bills.slice(0, limit)
  return h('div', { class: 'bill-table', role: 'table' }, shown.map((b, i) => h('div', { class: `bt-row${marked?.[i] ? ' faint' : ''}`, role: 'row' },
    h('span', { class: 'bt-day', role: 'cell', text: b.day }),
    h('span', { class: 'bt-what', role: 'cell' }, h('span', { class: 'bt-name', text: b.what }), b.note ? h('span', { class: 'bt-note', text: b.note }) : null),
    marked?.[i] ? h('span', { class: 'bt-mark', role: 'cell', text: 'Already here' }) : null,
    h('span', { class: `bt-amount ${b.type === EXPENSE ? 'expense' : b.type === INCOME ? 'income' : ''}`, role: 'cell', text: b.amount }))),
  bills.length > limit ? h('div', { class: 'bt-more muted', text: `+${bills.length - limit}` }) : null)
}

// ---- Export Data --------------------------------------------------------------------------------

/**
 * The phone's FilterPanel in a dialog: the choices four to a row, each lit when picked; Reset picks
 * none (every one counts), Confirm keeps what is lit. Resolves the ids, or null when closed.
 */
function pickMany(title, options, chosen) {
  return new Promise(resolve => {
    let answer = null
    const picked = new Set(chosen)
    const grid = h('div', { class: 'pick-grid', role: 'group', 'aria-label': title })
    const draw = () => grid.replaceChildren(...options.map(([id, name]) => h('button', {
      class: `pick-chip${picked.has(id) ? ' on' : ''}`,
      type: 'button',
      'aria-pressed': String(picked.has(id)),
      text: name,
      title: name,
      on: { click: () => { if (picked.has(id)) picked.delete(id); else picked.add(id); draw() } }
    })))
    draw()
    const s = sheet({
      title,
      size: options.length > 12 ? 'medium' : 'small',
      body: options.length ? grid : h('div', { class: 'muted', text: 'None yet' }),
      actions: [
        { label: 'Reset', run: () => { answer = []; s.close() } },
        { label: 'Confirm', primary: true, run: () => { answer = options.map(o => o[0]).filter(id => picked.has(id)); s.close() } }
      ],
      onClose: () => resolve(answer)
    })
  })
}

function exportView() {
  const w = S.wallet
  const t = today()
  // Until a choice is made, the phone's: from the oldest bill to today, as the wallet now has them.
  const state = uiOf('export', () => ({ query: null }))
  const q = state.query ?? exportQuery(w, t)
  const bills = exportBills(w, q)
  const set = changed => {
    state.query = { ...q, ...changed }
    render()
  }
  const label = (chosen, names) => (chosen.length === 0 ? 'All' : chosen.length === 1 ? names.get(chosen[0]) ?? '' : `${chosen.length} selected`)
  const choose = (title, key, options) => async () => {
    const ids = await pickMany(title, options, q[key])
    if (ids) set({ [key]: ids })
  }
  const date = key => async ev => {
    const day = await datePicker(ev.currentTarget, { day: q[key] ?? t, today: t, firstDayOfWeek: w.settings.firstDayOfWeek })
    if (day !== null) set({ [key]: day })
  }
  const ledgers = w.ledgers.map(l => [l.id, l.name])
  const accounts = w.accounts.map(a => [a.id, a.name.trim()])
  const categories = w.categories.filter(c => c.parentId === null || c.parentId === undefined).map((c, i) => [c, i])
    .sort((a, b) => a[0].type - b[0].type || a[1] - b[1]).map(([c]) => [c.id, c.name])
  const tags = w.tags.map(x => [x.id, x.name])
  // A financial year picked whole sets Start time and End time to it (tax-subs).
  const fyNow = fyOf(t, w.rules)
  const fyShown = [fyNow, fyNow - 1].concat(Array.from({ length: 11 }, (_, i) => fyNow - 2 - i)).find(y => {
    const r = fyRange(y, w.rules)
    return r.start === q.start && r.end === q.end
  }) ?? null
  const pickFy = async () => {
    const years = Array.from({ length: 13 }, (_, i) => fyNow + 1 - i)
    const y = await chooseDialog({ title: 'Financial year', selected: fyShown ?? undefined, options: years.map(v => ({ value: v, label: fyLabel(v, w.rules) })) })
    if (y !== undefined) set(fyRange(y, w.rules))
  }
  const rows = listGroup(null, [
    listRow({ title: 'Financial year', value: fyShown === null ? '' : fyLabel(fyShown, w.rules), onClick: pickFy, attrs: { 'data-row': 'fy' } }),
    listRow({ title: 'Start time', value: q.start === null ? '' : isoDay(q.start), onClick: date('start'), attrs: { 'data-row': 'start' } }),
    listRow({ title: 'End time', value: q.end === null ? '' : isoDay(q.end), onClick: date('end'), attrs: { 'data-row': 'end' } }),
    listRow({ title: 'Ledgers', value: label(q.ledgers, new Map(ledgers)), onClick: choose('Ledgers', 'ledgers', ledgers), attrs: { 'data-row': 'ledgers' } }),
    listRow({ title: 'Accounts', value: label(q.accounts, new Map(accounts)), onClick: choose('Accounts', 'accounts', accounts), attrs: { 'data-row': 'accounts' } }),
    listRow({ title: 'Bill type', value: label(q.types, new Map(TYPE_LABELS)), onClick: choose('Bill type', 'types', TYPE_LABELS), attrs: { 'data-row': 'types' } }),
    listRow({ title: 'Category', value: label(q.categories, new Map(w.categories.map(c => [c.id, c.name]))), onClick: choose('Category', 'categories', categories), attrs: { 'data-row': 'categories' } }),
    listRow({ title: 'Tags', value: label(q.tags, new Map(tags)), onClick: choose('Tags', 'tags', tags), attrs: { 'data-row': 'tags' } })
  ])
  const save = () => {
    if (!bills.length) return
    download(`xrnwal-${isoDay(t)}.csv`, writeBills(w, bills))
    toast(`Saved ${billCount(bills.length)}`)
  }
  const foot = h('div', { class: 'data-foot' }, h('span', { class: 'data-count', 'data-count': String(bills.length), text: billCount(bills.length) }),
    button('Save to a file', save, { disabled: !bills.length, attrs: { 'data-save': '', title: 'Save to a file (Ctrl+S)' } }))
  const changed = state.query !== null && JSON.stringify(q) !== JSON.stringify(exportQuery(w, t))
  // Your own part of each, as Reports counts them; the file has each bill whole.
  const sums = totals(bills)
  const newestFirst = [...bills].reverse().map(b => ({
    day: isoDay(Math.floor((b.atMillis + b.offsetSeconds * 1000) / 86_400_000)),
    what: b.type === TRANSFER ? `${w.accountOrPerson(b.accountId)?.name.trim() ?? '–'} → ${w.accountOrPerson(b.toAccountId)?.name.trim() ?? '–'}` : w.categoryLabel(b.categoryId),
    note: b.note,
    type: b.type,
    amount: w.money(b.amountCents, b.currency)
  }))
  const side = sideCard(null,
    h('div', { class: 'data-figures' },
      figure('Bills', String(bills.length)), figure('Expenses', w.money(sums.expense), 'expense'), figure('Income', w.money(sums.income), 'income')),
    bills.length ? billTable(w, newestFirst) : null)
  return settingsPage('export', {
    title: 'Export Data',
    back: '#/mine',
    actions: [h('button', { class: 'icon-button', type: 'button', 'aria-label': 'Reset', title: 'Reset', disabled: !changed, on: { click: () => { state.query = null; render() } } }, icon('history'))]
  }, [rows, foot], side)
}

const figure = (label, value, cls = '') => h('div', { class: 'data-figure' }, h('span', { class: 'muted small', text: label }), h('span', { class: `data-value ${cls}`, text: value }))

// ---- Import Data --------------------------------------------------------------------------------

async function loadFile(file) {
  const state = uiOf('import')
  let text = null
  try {
    text = await file.text()
  } catch {
    text = null
  }
  state.name = file.name
  state.finished = null
  state.read = text === null ? { rows: [], skipped: ['The file could not be read'], source: null } : readBills(text, S.wallet.base)
  render()
}

function chooseFile() {
  const input = h('input', { type: 'file', accept: '.csv,text/csv,text/plain', hidden: true, on: { change: () => { if (input.files[0]) loadFile(input.files[0]); input.remove() } } })
  document.body.append(input)
  input.click()
}

async function importRows(rows) {
  const state = uiOf('import')
  if (readOnlyNow() || state.busy) return
  state.busy = true
  render()
  const added = await write({ kind: 'import.rows', rows }, { quiet: true })
  state.busy = false
  if (added !== null) {
    const n = added === true ? 0 : added
    state.finished = `Added ${n} bills. ${rows.length - n} were already here.`
    state.read = null
  }
  render()
}

function importView() {
  const w = S.wallet
  const state = uiOf('import', () => ({ read: null, name: '', finished: null, busy: false }))
  const r = state.read
  const rows = r?.rows ?? []
  const noRate = r ? missingRates(rows, w.base, new Set(w.rates.map(x => x.code))) : []
  const here = r ? alreadyIn(w, rows) : 0
  const drop = h('div', {
    class: 'drop-zone',
    tabindex: '0',
    role: 'button',
    'aria-label': 'Choose file',
    'data-drop': '',
    on: {
      click: chooseFile,
      keydown: ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); chooseFile() } },
      dragover: ev => { ev.preventDefault(); drop.classList.add('over') },
      dragleave: () => drop.classList.remove('over'),
      drop: ev => {
        ev.preventDefault()
        drop.classList.remove('over')
        const file = ev.dataTransfer?.files?.[0]
        if (file) loadFile(file)
      }
    }
  }, icon('upload'), h('span', { class: 'drop-title', text: state.name || 'Choose file' }))
  const main = [drop]
  if (r) {
    const days = rows.map(x => x.at.day)
    const count = type => String(rows.filter(x => x.type === type).length)
    main.push(listGroup(null, [
      listRow({ title: 'Bills found', value: String(rows.length), attrs: { 'data-figure': 'found' } }),
      r.source ? listRow({ title: 'Columns', value: r.source === 'app' ? 'xrnwal' : 'Other' }) : null,
      rows.length ? [
        listRow({ title: 'From', value: isoDay(Math.min(...days)) }),
        listRow({ title: 'To', value: isoDay(Math.max(...days)) }),
        listRow({ title: 'Expenses', value: count(EXPENSE) }),
        listRow({ title: 'Income', value: count(INCOME) }),
        listRow({ title: 'Transfers', value: count(TRANSFER) }),
        listRow({ title: 'Already here', value: String(here), attrs: { 'data-figure': 'here' } })
      ] : null,
      r.skipped.length ? listRow({ title: 'Skipped', value: String(r.skipped.length), detail: r.skipped.slice(0, 3).join('\n'), className: 'skipped-row' }) : null,
      noRate.length ? listRow({ title: 'No exchange rate', value: noRate.join(', '), className: 'warn-row', onClick: () => addRateFor(noRate[0]), attrs: { 'data-figure': 'no-rate' } }) : null
    ]))
    if (rows.length && noRate.length === 0) {
      main.push(h('div', { class: 'data-foot' }, h('span', { class: 'data-count' }),
        button(state.busy ? 'Importing...' : `Import ${rows.length} bills`, () => importRows(rows), { disabled: state.busy || !!S.readOnly, attrs: { 'data-import': '' } })))
    }
  }
  if (state.finished) main.push(h('div', { class: 'panel data-done', role: 'status', 'data-finished': '', text: state.finished }))
  main.push(listGroup(null, [listRow({ title: 'Download general template', end: icon('download', 'icon small muted'), onClick: () => download('xrnwal-template.csv', template()), attrs: { 'data-template': '' } })]))
  let side = null
  if (rows.length) {
    const stored = new AlreadyStored(w.bills.map(storedFingerprint))
    const marked = rows.map(x => stored.claim(fingerprint(x.local, x.cents, x.note, x.type)))
    const view = rows.map(x => ({
      day: isoDay(x.at.day),
      what: x.type === TRANSFER ? `${x.account || '–'} → ${x.toAccount || '–'}` : [x.category, x.subcategory].filter(Boolean).join(' / ') || TYPE_WORDS[x.type],
      note: x.note,
      type: x.type,
      amount: w.money(x.cents, x.currency)
    }))
    side = sideCard(null, billTable(w, view, { marked, limit: 12 }))
  }
  return settingsPage('import', { title: 'Import Data', back: '#/mine' }, main, side)
}

// ---- Data synchronization -----------------------------------------------------------------------

/** The kept copies, read again whenever the copy the page works on changes (each write files one). */
function loadCopies(state) {
  const version = S.copy?.version
  if (state.loading || state.forVersion === version) return
  state.loading = true
  state.forVersion = version
  api.versions().then(list => {
    state.list = list
    state.problem = null
  }, err => {
    state.problem = problemText(err)
  }).finally(() => {
    state.loading = false
    render()
  })
}

const COPIES_HELD = 4 // each is a whole wallet

/** Keeps [doc], what copy [id] holds, in place of the one read longest ago that isn't chosen. */
function holdCopy(state, id, doc) {
  state.docs.set(id, doc)
  if (state.docs.size > COPIES_HELD) state.docs.delete([...state.docs.keys()].find(k => k !== id && k !== state.chosen))
}

/**
 * The chosen copy's document, read once the choice has rested on it: the arrows held down pass by
 * copies unread. One that couldn't be read says why in state.unread, until it is chosen again.
 */
function loadCopy(state, id) {
  if (state.docs.has(id) || state.asked === id) return
  Object.assign(state, { asked: id, unread: null })
  clearTimeout(state.soon)
  state.soon = setTimeout(async () => {
    try {
      holdCopy(state, id, await api.earlier(id))
    } catch (err) {
      if (state.asked === id) state.unread = problemText(err)
    }
    render()
  }, 150)
}

function copyFigures(doc) {
  try {
    const w = new Wallet(doc)
    const newest = w.bills[0]
    return {
      Bills: String(w.bills.length),
      Accounts: String(w.accounts.length),
      Ledgers: String(w.ledgers.length),
      Categories: String(w.categories.length),
      Tags: String(w.tags.length),
      'Base currency': w.base,
      'Newest bill': newest ? isoDay(Math.floor((newest.atMillis + newest.offsetSeconds * 1000) / 86_400_000)) : '–'
    }
  } catch {
    return null
  }
}

async function goBack(copy, doc) {
  if (readOnlyNow()) return
  const sure = await confirmDialog({ title: 'Go back to this copy?', text: `The wallet will match the copy from ${whenText(copy.updated)}.`, confirm: 'Go back' })
  if (!sure) return
  const before = structuredClone(S.copy.doc)
  if (await write({ kind: 'copy.restore', doc })) {
    toast('Copy restored', { label: 'Undo', run: () => write({ kind: 'copy.restore', doc: before }) }, 8000)
  }
}

function saveCopyCsv(copy, doc) {
  const w = new Wallet(doc)
  download(`xrnwal-${copy.id}.csv`, writeBills(w, exportBills(w, { ...exportQuery(w, 0), start: null, end: null })))
}

function syncView() {
  const w = S.wallet
  const state = uiOf('sync', () => ({ list: null, problem: null, loading: false, forVersion: null, chosen: null, docs: new Map(), asked: null, unread: null }))
  loadCopies(state)
  const updated = S.copy.updated ? whenText(S.copy.updated) : null
  const server = listGroup('Home server', [
    listRow({ title: 'Home server', value: location.host }),
    listRow({ title: 'Version', value: String(S.copy.version), attrs: { 'data-figure': 'version' } }),
    updated ? listRow({ title: 'Last written', value: updated }) : null,
    listRow({ title: 'Bills', value: String(w.bills.length), attrs: { 'data-figure': 'bills' } })
  ])
  const list = state.list
  let copies
  if (state.problem) copies = h('div', { class: 'panel empty', text: state.problem })
  else if (!list) copies = h('div', { class: 'panel empty', text: 'Loading…' })
  else if (!list.length) copies = h('div', { class: 'panel empty', text: 'No earlier copies yet' })
  else {
    if (!list.some(c => c.id === state.chosen)) state.chosen = list[0].id
    copies = h('div', { class: 'panel list copy-list', role: 'listbox', 'aria-label': 'Earlier copies' }, list.map(c => {
      const row = listRow({
        title: whenText(c.updated),
        detail: [billCount(c.bills), c.by].filter(Boolean).join('  ·  '),
        value: `v${c.version}`,
        chevron: false,
        className: c.id === state.chosen ? 'on' : '',
        onClick: () => { Object.assign(state, { chosen: c.id, asked: null }); render() },
        attrs: { role: 'option', 'aria-selected': String(c.id === state.chosen), 'data-copy': c.id, 'data-focus': `copy-${c.id}` }
      })
      row.addEventListener('dblclick', () => openCopy(c))
      row.addEventListener('keydown', ev => {
        if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
          ev.preventDefault()
          const at = list.indexOf(c) + (ev.key === 'ArrowDown' ? 1 : -1)
          if (at >= 0 && at < list.length) {
            state.chosen = list[at].id
            render()
            document.querySelector(`[data-copy="${CSS.escape(list[at].id)}"]`)?.focus()
          }
        }
      })
      return onMenu(row, at => menu(at, [
        { label: 'Go back to this copy', icon: 'history', run: () => openCopy(c) },
        { label: 'Save as CSV', icon: 'download', run: () => withCopy(state, c, doc => saveCopyCsv(c, doc)) }
      ]))
    }))
  }
  const openCopy = c => withCopy(state, c, doc => goBack(c, doc))
  const side = sideCard('Earlier copy', chosenCopy(state, list?.find(c => c.id === state.chosen) ?? null, w, openCopy))
  return settingsPage('sync', {
    title: 'Data synchronization',
    back: '#/mine',
    actions: [h('button', { class: 'icon-button', type: 'button', 'aria-label': 'Refresh', title: 'Refresh', disabled: state.loading, on: { click: () => { Object.assign(state, { forVersion: null, asked: null }); loadCopies(state) } } }, icon('repeat'))]
  }, [server, h('section', { class: 'list-group' }, h('h2', { class: 'section-title', text: 'Earlier copies' }), copies)], list?.length ? side : null)
}

/** [run] with copy [c]'s document, read first when it hasn't been. */
async function withCopy(state, c, run) {
  let doc = state.docs.get(c.id)
  if (doc === undefined) {
    try {
      doc = await api.earlier(c.id)
      holdCopy(state, c.id, doc)
    } catch (err) {
      toast(problemText(err))
      return
    }
  }
  if (!doc) {
    toast('This copy has gone')
    return
  }
  const problem = copyProblem(doc)
  if (problem) {
    toast(problem)
    return
  }
  run(doc)
}

function chosenCopy(state, c, w, openCopy) {
  if (!c) return null
  loadCopy(state, c.id)
  const doc = state.docs.get(c.id)
  const head = h('div', { class: 'copy-head' }, h('span', { class: 'copy-when', text: whenText(c.updated) }), h('span', { class: 'muted', text: [c.by, `v${c.version}`].filter(Boolean).join('  ·  ') }))
  if (doc === undefined) return [head, h('div', { class: 'muted', text: state.unread ?? 'Loading…' })]
  if (doc === null) return [head, h('div', { class: 'muted', text: 'This copy has gone' })]
  const problem = copyProblem(doc)
  const then = copyFigures(doc)
  const now = copyFigures(S.copy.doc)
  const table = then && now ? h('div', { class: 'compare', role: 'table' },
    h('div', { class: 'compare-row compare-head', role: 'row' }, h('span', { role: 'columnheader' }), h('span', { role: 'columnheader', text: 'This copy' }), h('span', { role: 'columnheader', text: 'Now' })),
    Object.keys(then).map(k => h('div', { class: `compare-row${then[k] !== now[k] ? ' differs' : ''}`, role: 'row' },
      h('span', { class: 'muted', role: 'rowheader', text: k }), h('span', { role: 'cell', text: then[k] }), h('span', { role: 'cell', text: now[k] })))) : null
  return [head, table, problem ? h('div', { class: 'copy-problem', role: 'alert', text: problem }) : null,
    h('div', { class: 'copy-actions' },
      button('Save as CSV', () => saveCopyCsv(c, doc), { primary: false, disabled: !!problem }),
      button('Go back', () => openCopy(c), { disabled: !!problem || !!S.readOnly, attrs: { 'data-go-back': '' } }))]
}

// Ctrl+S on Export Data saves the file, as its button does.
addEventListener('keydown', ev => {
  if (!(ev.ctrlKey || ev.metaKey) || ev.altKey || ev.key.toLowerCase() !== 's' || !location.hash.startsWith('#/export')) return
  if (document.querySelector('.sheet-veil, .popover')) return
  ev.preventDefault()
  document.querySelector('[data-save]')?.click()
})

export const routes = {
  'export': { nav: 'mine', title: 'Export Data', view: exportView },
  'import': { nav: 'mine', title: 'Import Data', view: importView },
  'sync': { nav: 'mine', title: 'Data synchronization', view: syncView }
}
