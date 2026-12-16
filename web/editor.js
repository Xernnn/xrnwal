// The bill editor (ui/BillEdit.kt): Expenses, Income and Transfer; the category grid with the
// parent's subcategories; the account, or Payment and Receive accounts and a fee; tags, Counted in the
// budget, a note, the date and time, the currency, and the keypad with + − × ÷ in the owner's number
// format. It sits over the page as a layer (components.js) and takes the keyboard while open.

import { dropLayer, pushLayer, typingIn } from './components.js'
import { photoName } from './lib/api.js'
import { amountOf, changes, feeCents, formOf, PROBLEMS } from './lib/doc.js'
import { backspace, centsText, convert, display, evaluate, flag, hasPendingSum, keypadText, parseMoney, press, sumCents, wholeUnits } from './lib/money.js'
import { browserOffset, isoDay, localMinutes, parseIsoDay, shortDay } from './lib/periods.js'
import { argb, billDay, billMinutes, EXPENSE, INCOME, TRANSFER } from './lib/wallet.js'
import { accountBubble, deleteWithUndo } from './rows.js'
import { api, billStart, recorded, S, shownLedger, today, write } from './state.js'
import { bubble, glyph, h, icon, toast } from './ui.js'

// ---- the bill editor --------------------------------------------------------------------------

export const topCategories = type => S.wallet.categories.filter(c => c.type === type && c.parentId === null && c.active)
const nowMinutes = ms => localMinutes(ms, browserOffset(ms))

export function openEditor(billId = null, { day = null } = {}) {
  if (S.readOnly || S.editor || !S.wallet) return
  const w = S.wallet
  const existing = billId === null ? null : w.billById.get(billId) ?? null
  if (billId !== null && !existing) return
  const openedAt = Date.now()
  let form
  if (existing) {
    form = formOf(w, existing)
  } else {
    const start = billStart()
    form = {
      type: EXPENSE,
      categoryId: topCategories(EXPENSE)[0]?.id ?? null,
      accountId: start.accountId,
      toAccountId: null,
      amountCents: 0,
      currency: start.currency,
      feeCents: 0,
      note: '',
      ledgerId: w.newBillLedger(shownLedger()),
      inBudget: true,
      when: null,
      tagIds: []
    }
  }
  S.editor = {
    existing,
    original: existing ? formOf(w, existing) : null,
    openedAt,
    form,
    amount: existing ? centsText(existing.amountCents) : '0',
    fee: existing && existing.feeCents ? display(centsText(existing.feeCents), '', w.format.decimal) : '',
    at: existing ? { day: billDay(existing), minutes: billMinutes(existing) } : { day: day ?? today(), minutes: nowMinutes(openedAt) },
    timeTouched: !existing && day !== null && day !== today(),
    busy: false,
    layer: null
  }
  S.editor.layer = pushLayer({ el: null, modal: true, close: () => closeEditor(), onKey: editorKey })
  drawEditor()
}

export function closeEditor() {
  if (!S.editor) return
  dropLayer(S.editor.layer)
  S.editor = null
  document.querySelector('.editor-veil')?.remove()
}

/** The editor's fields as a bill's: what Save would record. */
function currentForm() {
  const e = S.editor
  const f = { ...e.form, tagIds: [...e.form.tagIds] }
  f.amountCents = sumCents(e.amount) ?? 0
  f.feeCents = f.type === TRANSFER ? feeCents(e.fee, text => parseMoney(text, S.wallet.format.decimal, wholeUnits(f.currency))) : e.existing?.feeCents ?? 0
  return f
}

export function editorDirty() {
  const e = S.editor
  if (!e) return false
  if (e.busy) return true
  const form = currentForm()
  if (!e.existing) return e.amount !== '0' || form.note !== '' || form.tagIds.length > 0
  return Object.keys(changes(e.original, form)).length > 0
}

function setType(type) {
  const e = S.editor
  e.form.type = type
  if (type !== TRANSFER && S.wallet.categoryById.get(e.form.categoryId)?.type !== type) e.form.categoryId = topCategories(type)[0]?.id ?? null
  drawEditor()
}

function keyIn(key) {
  const e = S.editor
  e.amount = press(e.amount, key)
  drawAmount()
}

function equals() {
  const e = S.editor
  const v = evaluate(e.amount)
  if (v) e.amount = keypadText(v)
  drawAmount()
}

async function saveEditor() {
  const e = S.editor
  if (!e || e.busy) return
  const a = amountOf(e.amount, evaluate)
  if (a.problem) return toast(PROBLEMS[a.problem])
  const form = currentForm()
  if (form.type === TRANSFER) {
    if (form.accountId === null || form.toAccountId === null) return toast(PROBLEMS.accounts)
    if (form.accountId === form.toAccountId) return toast(PROBLEMS.same)
  }
  const moved = e.existing ? e.at.day !== billDay(e.existing) || e.at.minutes !== billMinutes(e.existing) : e.timeTouched
  form.when = moved ? { ...e.at } : null
  let edit
  if (e.existing) {
    const changed = changes(e.original, form)
    if (!Object.keys(changed).length) return closeEditor()
    edit = { kind: 'update', id: e.existing.id, changed }
  } else {
    edit = { kind: 'add', form, at: e.openedAt }
  }
  e.busy = true
  drawEditor()
  const made = await write(edit)
  if (made !== null && edit.kind === 'add') recorded(form)
  if (S.editor !== e) return
  e.busy = false
  if (made !== null) closeEditor()
  else drawEditor()
}

async function deleteBill() {
  const e = S.editor
  if (!e?.existing || e.busy) return
  e.busy = true
  drawEditor()
  const ok = await deleteWithUndo(e.existing.id)
  if (S.editor === e) {
    e.busy = false
    if (ok) closeEditor()
    else drawEditor()
  }
}

function drawAmount() {
  const e = S.editor
  const box = document.querySelector('.amount-box')
  if (!e || !box) return
  const w = S.wallet
  const currency = e.form.currency
  const shown = display(e.amount, w.format.group, w.format.decimal)
  const text = box.querySelector('.amount-text')
  text.textContent = shown
  text.classList.toggle('long', shown.length > 11)
  // What a foreign amount comes to in the base, at the rate the bill will be saved at.
  const rate = e.existing && e.existing.currency === currency ? e.existing.rate : w.knownRate(currency)
  let estimate = ''
  if (currency !== w.base && rate !== null) {
    const cents = sumCents(e.amount) ?? sumCents(e.amount.replace(/[+\-×÷]+$/, ''))
    if (cents !== null && cents > 0) estimate = `≈ ${w.money(convert(cents, rate))}`
  }
  box.querySelector('.estimate').textContent = estimate
  const ok = document.querySelector('.key-ok')
  if (ok) ok.textContent = hasPendingSum(e.amount) ? '=' : '✓'
}

function select(label, value, options, onChange, cls = '') {
  return h('select', { class: `chip-select ${cls}`, 'aria-label': label, title: label, on: { change: ev => onChange(ev.target.value) } },
    options.map(([v, text]) => h('option', { value: String(v), text, selected: String(v) === String(value) })))
}

function drawEditor() {
  const e = S.editor
  if (!e) return
  const w = S.wallet
  const form = e.form
  const usable = w.accounts.filter(a => !a.archived)
  const accountOptions = (first, current) => {
    const list = usable.map(a => [a.id, a.name.trim()])
    const kept = current !== null && !usable.some(a => a.id === current) ? w.accountById.get(current) : null
    if (kept) list.push([kept.id, kept.name.trim()])
    return [['', first], ...list]
  }
  const toId = v => (v === '' ? null : Number(v))
  const takeCurrency = id => {
    const a = w.accountById.get(id)
    if (a) form.currency = a.currency
  }

  const tabs = h('div', { class: 'tabs', role: 'tablist' }, [['Expenses', EXPENSE], ['Income', INCOME], ['Transfer', TRANSFER]].map(([name, type]) =>
    h('button', { class: `tab${form.type === type ? ' on' : ''}`, type: 'button', role: 'tab', 'aria-selected': String(form.type === type), text: name, on: { click: () => setType(type) } })))

  let pick
  if (form.type === TRANSFER) {
    const from = w.accountById.get(form.accountId)
    const to = w.accountById.get(form.toAccountId)
    // Across currencies the phone moves the bill's currency with the accounts: not here yet.
    const canSwap = (!from || from.currency === form.currency) && (!to || to.currency === form.currency)
    const side = (label, account, value, onChange) => h('div', { class: 'transfer-side' }, h('div', { class: 'muted', text: label }),
      account ? accountBubble(account, 54) : h('div', { class: 'transfer-empty' }, icon('plus')),
      select(label, value ?? '', accountOptions('Choose', value), onChange))
    pick = h('div', { class: 'panel transfer' },
      side('Payment account', from, form.accountId, v => { form.accountId = toId(v); takeCurrency(form.accountId); drawEditor() }),
      h('button', { class: 'icon-button swap', type: 'button', 'aria-label': 'Swap accounts', disabled: !canSwap, on: { click: () => { [form.accountId, form.toAccountId] = [form.toAccountId, form.accountId]; drawEditor() } } }, icon('swap')),
      side('Receive account', to, form.toAccountId, v => { form.toAccountId = toId(v); drawEditor() }))
  } else {
    const chosenTop = w.topCategory(form.categoryId)?.id ?? null
    const grid = h('div', { class: 'category-grid' }, topCategories(form.type).map(c => h('button', { class: `category${c.id === chosenTop ? ' on' : ''}`, type: 'button', 'data-category': String(c.id), on: { click: () => { form.categoryId = c.id; drawEditor() } } },
      bubble(c.icon, 52), h('span', { class: 'category-name', text: c.name }))))
    const parent = w.topCategory(form.categoryId)
    const subs = parent ? w.categories.filter(c => c.parentId === parent.id && c.active) : []
    const subRow = subs.length ? h('div', { class: 'sub-row', role: 'group', 'aria-label': 'Subcategory' }, [parent, ...subs].map(c => h('button', { class: `pill${c.id === form.categoryId ? ' on' : ''}`, type: 'button', 'data-category': String(c.id), on: { click: () => { form.categoryId = c.id; drawEditor() } } }, glyph(c.icon, 18), h('span', { text: c.name })))) : null
    pick = h('div', { class: 'categories' }, grid, subRow)
  }

  const tagRow = w.tags.length ? h('div', { class: 'tag-picks', role: 'group', 'aria-label': 'Tags' }, icon('tag', 'icon small muted'), w.tags.map(t => {
    const on = form.tagIds.includes(t.id)
    return h('button', { class: `tag-chip pick${on ? ' on' : ''}`, type: 'button', 'aria-pressed': String(on), text: t.name, style: { color: argb(t.color), background: argb(t.color, on ? 0.32 : 0.1), 'border-color': on ? argb(t.color) : 'transparent' },
      on: { click: () => { form.tagIds = on ? form.tagIds.filter(x => x !== t.id) : [...form.tagIds, t.id]; drawEditor() } } })
  })) : null

  const chips = h('div', { class: 'chips' },
    form.type !== TRANSFER ? select('Account', form.accountId ?? '', accountOptions('No account', form.accountId), v => { form.accountId = toId(v); takeCurrency(form.accountId); drawEditor() }, 'accent-chip') : null,
    form.type === TRANSFER ? h('label', { class: 'fee accent-chip' }, h('span', { text: 'Fee' }), h('input', { class: 'fee-input', inputmode: 'decimal', 'aria-label': 'Fee', value: e.fee, placeholder: '0', on: { input: ev => { e.fee = ev.target.value } } })) : null,
    h('span', { class: 'chips-gap' }),
    form.type !== TRANSFER ? h('button', { class: `icon-chip${form.inBudget ? '' : ' lit'}`, type: 'button', 'aria-pressed': String(!form.inBudget), 'aria-label': form.inBudget ? 'Counted in the budget' : 'Left out of the budget', title: form.inBudget ? 'Counted in the budget' : 'Left out of the budget',
      on: { click: () => { form.inBudget = !form.inBudget; toast(form.inBudget ? 'Counted in the budget' : 'Left out of the budget', null, 2000); drawEditor() } } }, icon('donut')) : null)

  const photo = e.existing ? photoName(e.existing.photo) : null
  if (photo) loadPhoto(photo).then(url => {
    const b = document.querySelector('.photo-thumb')
    if (url && b && S.editor === e) b.replaceChildren(h('img', { src: url, alt: '' }))
  })
  const note = h('input', { class: 'note-input', type: 'text', placeholder: 'Add a note', 'aria-label': 'Note', value: form.note, maxlength: '500', on: { input: ev => { form.note = ev.target.value } } })
  const currencies = w.currencyChoices()
  if (!currencies.includes(form.currency)) currencies.push(form.currency)
  const amountBox = h('div', { class: 'amount-box' },
    photo ? h('button', { class: 'photo-thumb', type: 'button', 'aria-label': 'Photo', on: { click: () => showPhoto(photo) } }, icon('photo')) : null,
    note,
    h('div', { class: 'amount-side' },
      h('div', { class: 'amount-text', 'aria-label': 'Amount', role: 'status' }),
      h('div', { class: 'amount-sub' }, h('span', { class: 'estimate' }),
        select('Currency', form.currency, currencies.map(c => [c, `${flag(c)} ${c}`]), v => { form.currency = v; drawEditor() }, 'currency-select'))))

  const t = today()
  const latest = Math.max(t, e.existing ? billDay(e.existing) : t)
  const dateInput = h('input', { type: 'date', class: 'date-input', 'aria-label': 'Date', value: isoDay(e.at.day), max: isoDay(latest),
    on: { change: ev => { const d = parseIsoDay(ev.target.value); if (d !== null && d <= latest) { e.at = { ...e.at, day: d }; e.timeTouched = true; drawEditor() } } } })
  const hh = String(Math.floor(e.at.minutes / 60)).padStart(2, '0')
  const mm = String(e.at.minutes % 60).padStart(2, '0')
  const timeInput = h('input', { type: 'time', class: 'time-input', 'aria-label': 'Time', value: `${hh}:${mm}`,
    on: { change: ev => { const m = /^(\d{2}):(\d{2})/.exec(ev.target.value); if (m) { e.at = { ...e.at, minutes: +m[1] * 60 + +m[2] }; e.timeTouched = true } } } })

  const key = (label, run, cls = '', aria = null) => h('button', { class: `key ${cls}`, type: 'button', tabindex: '-1', 'aria-label': aria ?? label, text: label, on: { click: run } })
  const keypad = h('div', { class: 'keypad' },
    key('1', () => keyIn('1')), key('2', () => keyIn('2')), key('3', () => keyIn('3')),
    h('button', { class: 'key', type: 'button', tabindex: '-1', 'aria-label': 'Backspace', on: { click: () => { e.amount = backspace(e.amount); drawAmount() } } }, icon('backspace')),
    key('4', () => keyIn('4')), key('5', () => keyIn('5')), key('6', () => keyIn('6')),
    h('div', { class: 'key-pair' }, key('+', () => keyIn('+')), key('×', () => keyIn('×'))),
    key('7', () => keyIn('7')), key('8', () => keyIn('8')), key('9', () => keyIn('9')),
    h('div', { class: 'key-pair' }, key('-', () => keyIn('-')), key('÷', () => keyIn('÷'))),
    key(w.format.decimal, () => keyIn('.'), '', 'Decimal point'), key('0', () => keyIn('0')),
    key(e.at.day === t ? 'Today' : shortDay(e.at.day), () => { try { dateInput.showPicker() } catch { dateInput.focus() } }, 'key-date', 'Pick date'),
    h('button', { class: 'key key-ok', type: 'button', tabindex: '-1', 'aria-label': 'Save', disabled: e.busy, on: { click: () => (hasPendingSum(e.amount) ? equals() : saveEditor()) } }, '✓'))

  const head = h('div', { class: 'editor-head' },
    h('button', { class: 'icon-button', type: 'button', 'aria-label': 'Close', title: 'Close (Esc)', on: { click: closeEditor } }, icon('close')),
    tabs,
    h('div', { class: 'editor-actions' },
      e.existing ? h('button', { class: 'icon-button danger', type: 'button', 'aria-label': 'Delete', title: 'Delete', disabled: e.busy, on: { click: deleteBill } }, icon('trash')) : null,
      select('Ledger', form.ledgerId, w.ledgers.map(l => [l.id, l.name]), v => { form.ledgerId = Number(v) }, 'ledger-select')))

  const sheet = h('div', { class: `editor${e.busy ? ' busy' : ''}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': e.existing ? 'Edit bill' : 'Add bill', tabindex: '-1' },
    head,
    h('div', { class: 'editor-body' },
      h('div', { class: 'editor-pick' }, pick),
      h('div', { class: 'editor-entry' }, chips, tagRow, amountBox, h('div', { class: 'when' }, icon('calendar', 'icon small muted'), dateInput, timeInput), keypad)))

  const focused = ['note-input', 'fee-input'].find(c => document.activeElement?.classList?.contains(c))
  let veil = document.querySelector('.editor-veil')
  if (!veil) {
    veil = h('div', { class: 'editor-veil', on: { mousedown: ev => { if (ev.target === veil) closeEditor() } } })
    document.body.append(veil)
  }
  veil.replaceChildren(sheet)
  drawAmount()
  if (focused) sheet.querySelector(`.${focused}`)?.focus()
  else sheet.focus()
}

export function loadPhoto(name) {
  if (S.photos.has(name)) return Promise.resolve(S.photos.get(name))
  return api.photo(name).then(blob => {
    if (!blob) return null
    const url = URL.createObjectURL(blob)
    S.photos.set(name, url)
    return url
  }).catch(() => null)
}

export async function showPhoto(name) {
  const url = await loadPhoto(name)
  if (!url) return toast("The photo can't be read")
  const close = () => {
    veil.remove()
    dropLayer(layer)
  }
  const veil = h('div', { class: 'photo-veil', role: 'dialog', 'aria-label': 'Photo', on: { click: close } }, h('img', { src: url, alt: '' }))
  const layer = pushLayer({ el: veil, modal: true, close })
  document.body.append(veil)
}

const KEY_OPS = { '*': '×', x: '×', X: '×', '/': '÷', '+': '+', '-': '-' }

/** The editor's keys: Escape closes, Enter saves, digits and operators type into the keypad. */
function editorKey(ev) {
  if (ev.key === 'Escape') {
    ev.preventDefault()
    closeEditor()
    return true
  }
  if (ev.key === 'Enter') {
    ev.preventDefault()
    saveEditor()
    return true
  }
  if (typingIn(ev.target) || ev.ctrlKey || ev.metaKey || ev.altKey) return false
  const k = ev.key
  if (/^\d$/.test(k)) keyIn(k)
  else if (k === '.' || k === ',') keyIn('.')
  else if (KEY_OPS[k]) keyIn(KEY_OPS[k])
  else if (k === '=') equals()
  else if (k === 'Backspace') {
    S.editor.amount = backspace(S.editor.amount)
    drawAmount()
  } else return false
  ev.preventDefault()
  return true
}
