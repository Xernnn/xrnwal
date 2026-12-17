// The bill editor (ui/BillEdit.kt's BillEditScreen): Expenses, Income and Transfer; the templates on a
// new bill; the category grid with the parent's subcategories, and Income's Edit tile; the account, or
// Payment and Receive accounts with a swap and a fee; tags (made here too), Same time as last, Counted
// in the budget, note recommendations, a photo, the note, the amount with its ≈ base estimate and the
// currency, the time with the other bills' times of the day, and the keypad with + − × ÷ and the date.
// Editing a bill adds Add again today and Delete, each with Undo; Save as template is always there.
// It sits over the page as a layer (components.js) and takes the keyboard while open: digits type
// the amount, Enter saves, Ctrl+Enter saves and starts the next bill, Alt+1/2/3 switch the tabs.

import { confirmDialog, datePicker, dropLayer, menu, popover, pushLayer, sheet, typingIn } from './components.js'
import { problemText, SignedOut } from './lib/api.js'
import { amountOf, changes, formOf, PROBLEMS } from './lib/doc.js'
import { baseEstimate, fill, fittingSize, minuteStops, newTagColour, noteSuggestions, photoFileName, photoSize, sameTimeFor, stepMinute, swapped, templateLabel, templateOf, timesOn, typedMinutes } from './lib/editor.js'
import { backspace, centsText, currencyName, display, evaluate, flag, hasPendingSum, keypadText, parseMoney, press, sumCents, wholeUnits } from './lib/money.js'
import { browserOffset, localMinutes, shortDay, timeText, uses24Hour } from './lib/periods.js'
import { TAG_COLORS } from './lib/seed.js'
import { argb, billDay, billMinutes, CREDIT, EXPENSE, INCOME, TRANSFER } from './lib/wallet.js'
import { coverBubble } from './parts.js'
import { taxChip } from './tax-chip.js'
import { accountBubble, againToday, deleteWithUndo } from './rows.js'
import { api, billStart, go, hooks, recorded, S, shown, shownLedger, today, write } from './state.js'
import { bubble, glyph, h, icon, toast } from './ui.js'

export const topCategories = type => S.wallet.categories.filter(c => c.type === type && c.parentId === null && c.active)
const nowMinutes = ms => localMinutes(ms, browserOffset(ms))
const TABS = [['Expenses', EXPENSE], ['Income', INCOME], ['Transfer', TRANSFER]]

// The amount's size: the largest that keeps it in its room, down to the smallest (AmountText).
const AMOUNT_LARGEST = 32
const AMOUNT_SMALLEST = 14

/**
 * The bill this page saved last as a new one, and when: for five minutes the next new bill offers its
 * time (AppUi.lastEntry). Kept while the page is open, never stored or synced.
 */
let lastEntry = null

// ---- opening and closing ----------------------------------------------------------------------

/**
 * Opens the editor on bill [billId], or on a new bill: on [day], filled from template [template] (an
 * id), from another bill [again] (an id; its ledger too), or from [fill] (form fields: type,
 * categoryId, accountId, toAccountId, amountCents, currency, feeCents, note, inBudget, tagIds,
 * ledgerId), each as the phone's add page fills itself.
 */
export function openEditor(billId = null, { day = null, template = null, fill: given = null, again = null } = {}) {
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
      photo: null,
      when: null,
      tagIds: []
    }
  }
  const at = existing ? { day: billDay(existing), minutes: billMinutes(existing) } : { day: day ?? today(), minutes: nowMinutes(openedAt) }
  const e = {
    existing,
    original: existing ? formOf(w, existing) : null,
    openedAt,
    form,
    amount: existing ? centsText(existing.amountCents) : '0',
    at,
    timeTouched: !existing && day !== null && day !== today(),
    keptMinute: at.minutes, // the minute stops keep it, as the wheel keeps the time it opened on
    // The bill as stored, or as a swap of its accounts left it: saving keeps its rate and fixed amount where they still fit.
    basis: existing,
    swappedBasis: false,
    sameTime: null,
    timeBefore: null,
    busy: false,
    uploading: null,
    bounce: null,
    layer: null
  }
  S.editor = e
  if (!existing) {
    if (given) fillWith(given)
    const t = template === null ? null : w.templates.find(x => x.id === template)
    if (t) useTemplate(t)
    const from = again === null ? null : w.billById.get(again)
    if (from) {
      useTemplate(templateOf(from, w.tagIdsOf(from.id)))
      if (w.ledgerById.has(from.ledgerId)) e.form.ledgerId = from.ledgerId
    }
    fixCategory()
    e.sameTime = sameTimeFor(lastEntry, e.at, openedAt)
  }
  e.layer = pushLayer({ el: null, modal: true, close: () => closeEditor(), onKey: editorKey })
  document.addEventListener('paste', onPaste)
  draw()
}

export function closeEditor() {
  if (!S.editor) return
  dropLayer(S.editor.layer)
  S.editor = null
  document.removeEventListener('paste', onPaste)
  document.querySelector('.editor-veil')?.remove()
}

/** A new bill started from [given] fields, as another page asks for one. */
function fillWith(given) {
  const e = S.editor
  const w = S.wallet
  const f = e.form
  for (const k of ['type', 'categoryId', 'accountId', 'toAccountId', 'currency', 'feeCents', 'note', 'inBudget', 'ledgerId']) if (k in given) f[k] = given[k]
  if (Array.isArray(given.tagIds)) f.tagIds = given.tagIds.filter(id => w.tagById.has(id))
  if ('accountId' in given && !('currency' in given)) {
    const a = w.accountById.get(given.accountId)
    if (a) f.currency = a.currency
  }
  if (Number.isSafeInteger(given.amountCents) && given.amountCents > 0) e.amount = centsText(given.amountCents)
  if (!w.ledgerById.has(f.ledgerId)) f.ledgerId = w.newBillLedger(shownLedger())
}

/** Fills the page from template [t], as BillEditScreen's use() does: the date and photo stay the page's. */
function useTemplate(t) {
  const e = S.editor
  const page = fill(S.wallet, t)
  const f = e.form
  f.type = page.type
  if (page.categoryId !== null) f.categoryId = page.categoryId
  if (page.accountId !== null) f.accountId = page.accountId
  if (page.type === TRANSFER && page.toAccountId !== null) f.toAccountId = page.toAccountId
  e.amount = page.amount
  f.currency = page.currency
  f.feeCents = page.feeCents
  f.note = page.note
  f.inBudget = page.inBudget
  f.tagIds = page.tagIds
  e.basis = null
  e.swappedBasis = false
  fixCategory()
}

/** A tab other than Transfer always has one of its own categories chosen, as the phone's page keeps it. */
function fixCategory() {
  const f = S.editor.form
  if (f.type !== TRANSFER && S.wallet.categoryById.get(f.categoryId)?.type !== f.type) f.categoryId = topCategories(f.type)[0]?.id ?? null
}

// ---- the bill as the page holds it ------------------------------------------------------------

/** The page as a bill, valued as it will be saved (BillEditScreen's draft). */
function draft(cents) {
  const e = S.editor
  const w = S.wallet
  const f = e.form
  const transfer = f.type === TRANSFER
  const bill = {
    id: e.existing?.id ?? 0,
    ledgerId: f.ledgerId,
    type: f.type,
    categoryId: transfer ? null : f.categoryId,
    accountId: f.accountId,
    toAccountId: transfer ? f.toAccountId : null,
    amountCents: cents,
    currency: f.currency,
    rate: e.basis && e.basis.currency === f.currency ? e.basis.rate : w.rate(f.currency),
    feeCents: transfer ? f.feeCents : 0,
    note: f.note.trim(),
    photo: f.photo,
    inBudget: f.inBudget,
    recurringId: e.existing?.recurringId ?? null,
    toAmountCents: null
  }
  bill.toAmountCents = w.fixedAmount(bill, e.basis)
  return bill
}

/** A form as saving reads it: a transfer has no category, the others no second account and no fee. */
function plain(form) {
  const transfer = form.type === TRANSFER
  return { ...form, categoryId: transfer ? null : form.categoryId, toAccountId: transfer ? form.toAccountId : null, feeCents: transfer ? form.feeCents : 0, tagIds: [...form.tagIds] }
}

/** The editor's fields as a bill's: what Save would record. */
function currentForm() {
  const e = S.editor
  return plain({ ...e.form, amountCents: sumCents(e.amount) ?? 0 })
}

const moved = e => (e.existing ? e.at.day !== billDay(e.existing) || e.at.minutes !== billMinutes(e.existing) : e.timeTouched)

export function editorDirty() {
  const e = S.editor
  if (!e) return false
  if (e.busy || e.uploading) return true
  const form = currentForm()
  if (!e.existing) return e.amount !== '0' || form.note.trim() !== '' || form.tagIds.length > 0 || form.photo !== null
  return Object.keys(changes(plain(e.original), form)).length > 0 || moved(e)
}

/** The rate the bill will be saved at, for its ≈ estimate: its own while in its currency. */
const savedRate = () => {
  const e = S.editor
  return e.basis && e.basis.currency === e.form.currency ? e.basis.rate : S.wallet.knownRate(e.form.currency)
}

// ---- what the page does -----------------------------------------------------------------------

function setType(type, focusTab = false) {
  const e = S.editor
  if (e.form.type === type) return
  e.form.type = type
  fixCategory()
  draw(focusTab ? { focus: `ed-tab-${type}` } : {})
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

function clearAmount() {
  S.editor.amount = '0'
  drawAmount()
}

function pickCategory(id, focus = null) {
  const e = S.editor
  if (S.wallet.topCategory(id)?.id !== S.wallet.topCategory(e.form.categoryId)?.id) e.bounce = S.wallet.topCategory(id)?.id ?? null
  e.form.categoryId = id
  draw(focus ? { focus } : {})
}

/** Swaps a transfer's accounts; the currency and what was fixed go with them (Snapshot.swapped). */
function swapAccounts() {
  const e = S.editor
  const cents = Math.max(sumCents(e.amount) ?? 0, 0)
  const turned = swapped(S.wallet, draft(cents))
  e.form.accountId = turned.accountId
  e.form.toAccountId = turned.toAccountId
  if (turned.currency !== e.form.currency) {
    e.form.currency = turned.currency
    if (cents > 0) e.amount = centsText(turned.amountCents)
    e.form.feeCents = turned.feeCents
  }
  e.basis = turned
  e.swappedBasis = true
  draw({ focus: 'ed-swap' })
}

/** What a swapped basis carries into its edit: only what saving against it reads. */
const basisOf = b => ({ type: b.type, currency: b.currency, rate: b.rate, accountId: b.accountId, toAccountId: b.toAccountId, amountCents: b.amountCents, toAmountCents: b.toAmountCents ?? null })

async function saveEditor({ again = false } = {}) {
  const e = S.editor
  if (!e || e.busy) return
  if (e.uploading) {
    e.busy = true
    draw()
    await e.uploading.catch(() => {})
    if (S.editor !== e) return
    e.busy = false
  }
  const a = amountOf(e.amount, evaluate)
  if (a.problem) return toast(PROBLEMS[a.problem])
  const form = currentForm()
  if (form.type === TRANSFER) {
    if (form.accountId === null || form.toAccountId === null) return toast(PROBLEMS.accounts)
    if (form.accountId === form.toAccountId) return toast(PROBLEMS.same)
  }
  form.when = moved(e) ? { ...e.at } : null
  let edit
  if (e.existing) {
    const changed = changes(plain(e.original), form)
    if (!Object.keys(changed).length) {
      closeEditor()
      if (again) openNext(form, e)
      return
    }
    edit = { kind: 'update', id: e.existing.id, changed }
  } else {
    edit = { kind: 'add', form, at: e.openedAt }
  }
  if (e.swappedBasis) edit = { kind: 'batch', edits: [edit, { kind: 'bill.basis', id: e.existing?.id ?? null, basis: basisOf(e.basis) }] }
  e.busy = true
  draw()
  const made = await write(edit)
  if (made !== null && !e.existing) {
    recorded(form)
    lastEntry = { day: e.at.day, minutes: e.at.minutes, savedMillis: Date.now() }
  }
  if (S.editor !== e) return
  e.busy = false
  if (made === null) return draw()
  closeEditor()
  if (again) openNext(form, e)
}

/** After Ctrl+Enter: the next bill, on the same tab, ledger and day. */
function openNext(form, e) {
  const day = e.at.day !== today() ? e.at.day : null
  openEditor(null, { day, fill: { type: form.type, ledgerId: form.ledgerId } })
}

async function deleteBill() {
  const e = S.editor
  if (!e?.existing || e.busy) return
  e.busy = true
  draw()
  const ok = await deleteWithUndo(e.existing.id)
  if (S.editor !== e) return
  e.busy = false
  if (ok) closeEditor()
  else draw()
}

/** The bill as stored, again for today, with Undo on the page underneath (BillUndo.copyToToday). */
function addAgainToday() {
  const e = S.editor
  if (!e?.existing || e.busy) return
  const id = e.existing.id
  closeEditor()
  againToday(id)
}

/** Save as template: what the page holds but its date, photo and ledger, kept once (Repository.saveTemplate). */
async function saveAsTemplate() {
  const e = S.editor
  if (!e || e.busy) return
  const cents = sumCents(e.amount)
  if (cents === null || cents <= 0) return toast(PROBLEMS.amount)
  const made = await write({ kind: 'template.save', template: templateOf(draft(cents), e.form.tagIds, 0) })
  if (made !== null) toast('Template saved')
  if (S.editor === e) draw({ focus: 'ed-template' })
}

async function deleteTemplate(t) {
  const row = S.copy.doc.templates?.find(r => r.id === t.id)
  if (!row) return
  const done = await write({ kind: 'template.delete', id: t.id })
  if (done === null) return
  if (S.editor) draw()
  toast('Template deleted', { label: 'Undo', run: async () => { if ((await write({ kind: 'template.restore', row })) !== null && S.editor) draw() } }, 6000)
}

/** Goes to another page: first asking, when the bill holds something not saved. */
async function leaveFor(hash) {
  if (editorDirty()) {
    const e = S.editor
    const ok = await confirmDialog({ title: e?.existing ? 'Discard changes?' : 'Discard this bill?', confirm: 'Discard' })
    if (!ok) return
  }
  closeEditor()
  go(hash)
}

// ---- photos (BillEdit.kt's photo picker, camera and savePhoto) --------------------------------

/** [file] upright and shrunk to 1600 px on its long side, as a JPEG at the phone's quality. */
async function shrinkPhoto(file) {
  const picture = await createImageBitmap(file, { imageOrientation: 'from-image' })
  try {
    const { width, height } = photoSize(picture.width, picture.height)
    const canvas = h('canvas', { width: String(width), height: String(height) })
    const g = canvas.getContext('2d')
    g.fillStyle = '#ffffff'
    g.fillRect(0, 0, width, height)
    g.imageSmoothingQuality = 'high'
    g.drawImage(picture, 0, 0, width, height)
    return await new Promise((resolve, reject) => canvas.toBlob(b => (b ? resolve(b) : reject(new Error('no jpeg'))), 'image/jpeg', 0.85))
  } finally {
    picture.close()
  }
}

/** Attaches [file]: shrunk, sent to the server under a new name, then named on the bill. */
function attachPhoto(file) {
  const e = S.editor
  if (!e || !file) return
  if (!/^image\//.test(file.type)) return toast("The photo can't be read")
  const job = (async () => {
    let blob
    try {
      blob = await shrinkPhoto(file)
    } catch {
      toast("The photo can't be read")
      return
    }
    const name = photoFileName()
    try {
      await api.putPhoto(name, blob)
    } catch (err) {
      if (err instanceof SignedOut) return hooks.signedOut()
      toast(problemText(err))
      return
    }
    S.photos.set(name, URL.createObjectURL(blob))
    if (S.editor === e) e.form.photo = name
  })()
  e.uploading = job
  draw()
  job.finally(() => {
    if (e.uploading === job) e.uploading = null
    if (S.editor === e && !e.busy) draw()
  })
}

function pickPhoto() {
  document.querySelector('.editor .photo-file')?.click()
}

const imageIn = data => [...(data?.files ?? [])].find(f => /^image\//.test(f.type)) ?? null

function onPaste(ev) {
  if (!S.editor || S.editor.busy || document.querySelector('.sheet-veil')) return
  const file = imageIn(ev.clipboardData)
  if (!file) return
  ev.preventDefault()
  attachPhoto(file)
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

/** The attached photo, as large as the window allows, with Replace and Remove (PhotoDialog). */
async function showPhoto() {
  const e = S.editor
  const name = e?.form.photo
  if (!name) return
  const url = await loadPhoto(name)
  if (S.editor !== e) return
  const s = sheet({
    title: 'Photo',
    size: 'large',
    className: 'photo-sheet',
    body: url ? h('img', { class: 'photo-large', src: url, alt: 'Attached photo' }) : h('p', { class: 'dialog-text', text: "The photo can't be read" }),
    actions: [
      { label: 'Remove photo', danger: true, run: () => { s.close(); e.form.photo = null; draw({ focus: 'ed-photo' }) } },
      { label: 'Replace', run: () => { s.close(); pickPhoto() } },
      { label: 'Close', primary: true, run: () => s.close() }
    ]
  })
}

// ---- pickers ----------------------------------------------------------------------------------

/**
 * Select Account (AccountDialog): cards grouped Savings and Credit, each with its balance and the
 * current one outlined; + makes one; "Do not bind personal accounts" leaves the bill on none.
 */
function accountSheet(target) {
  const e = S.editor
  const w = S.wallet
  const selected = target === 'to' ? e.form.toAccountId : e.form.accountId
  const usable = w.accounts.filter(a => !a.archived)
  const pick = id => {
    s.close()
    if (target === 'to') {
      e.form.toAccountId = id
    } else {
      e.form.accountId = id
      const a = w.accountById.get(id)
      if (a && (target === 'from' || e.form.type !== TRANSFER)) e.form.currency = a.currency
    }
    draw({ focus: `ed-${target}` })
  }
  const card = a => h('button', { class: `account-card${a.id === selected ? ' on' : ''}`, type: 'button', 'data-account': String(a.id), 'aria-pressed': String(a.id === selected), on: { click: () => pick(a.id) } },
    accountBubble(a, 44),
    h('span', { class: 'account-card-name', text: a.name.trim() }),
    h('span', { class: 'account-card-balance' }, h('span', { class: 'account-card-label', text: 'Balance' }), h('span', { class: 'account-card-amount', text: shown(w.money(w.balance(a), a.currency)) })))
  const groups = [[false, 'Savings Account'], [true, 'Credit Account']].map(([credit, title]) => {
    const list = usable.filter(a => (a.kind === CREDIT) === credit)
    return list.length ? h('section', { class: 'account-group' }, h('h3', { class: 'section-title', text: title }), h('div', { class: 'account-cards' }, list.map(card))) : null
  })
  const none = target === 'account'
    ? h('button', { class: `no-account${selected === null ? ' on' : ''}`, type: 'button', on: { click: () => pick(null) } }, h('span', { class: 'struck' }, icon('accounts', 'icon small')), h('span', { text: 'Do not bind personal accounts' }))
    : null
  const body = h('div', { class: 'account-pick', on: { keydown: ev => arrowFocus(ev, body, '.account-card, .no-account') } }, groups, none)
  const s = sheet({
    title: 'Select Account',
    size: 'medium',
    className: 'account-sheet',
    head: h('button', { class: 'icon-button', type: 'button', 'aria-label': 'New account', title: 'New account', on: { click: () => { s.close(); leaveFor('#/accounts/new') } } }, icon('plus')),
    body
  })
  requestAnimationFrame(() => requestAnimationFrame(() => (body.querySelector('.on') ?? body.querySelector('button'))?.focus()))
}

/** Up and Down (and Left and Right) move between [selector]'s buttons inside [box]. */
function arrowFocus(ev, box, selector) {
  const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[ev.key]
  if (!step) return
  const list = [...box.querySelectorAll(selector)]
  const at = list.indexOf(document.activeElement)
  if (at < 0) return
  ev.preventDefault()
  list[Math.max(0, Math.min(list.length - 1, at + step))].focus()
}

/** Tags (TagDialog): several picked at once, and a new one made in place with one of the phone's colours. */
function tagPopover(anchor) {
  const e = S.editor
  let colour = newTagColour(S.wallet.tags)
  const box = h('div', { class: 'tag-pick' })
  const name = h('input', { class: 'field-input tag-name', type: 'text', placeholder: 'New tag', 'aria-label': 'New tag', maxlength: '30',
    on: { keydown: ev => { if (ev.key === 'Enter' && !ev.isComposing) { ev.preventDefault(); ev.stopPropagation(); make() } }, input: () => drawList() } })
  const list = h('div', { class: 'choice-list tag-list', role: 'listbox', 'aria-multiselectable': 'true', 'aria-label': 'Tags', on: { keydown: ev => arrowFocus(ev, list, '.choice') } })
  const swatches = h('div', { class: 'tag-swatches', role: 'radiogroup', 'aria-label': 'Colour' })
  const add = h('button', { class: 'solid tag-add', type: 'button', text: 'Add', on: { click: () => make() } })
  function drawList() {
    const typed = name.value.trim().toLowerCase()
    const tags = S.wallet.tags.filter(t => !typed || t.name.toLowerCase().includes(typed))
    list.replaceChildren(...tags.map(t => {
      const on = e.form.tagIds.includes(t.id)
      return h('button', { class: `choice tag-option${on ? ' on' : ''}`, type: 'button', role: 'option', 'aria-selected': String(on), 'data-tag': String(t.id),
        on: { click: () => {
          e.form.tagIds = on ? e.form.tagIds.filter(x => x !== t.id) : [...e.form.tagIds, t.id]
          drawList()
          list.querySelector(`[data-tag="${t.id}"]`)?.focus()
          drawPart('chips')
        } } },
      h('span', { class: 'tag-chip', text: t.name, style: { color: argb(t.color), background: argb(t.color, 0.18) } }),
      on ? icon('check', 'icon small accent-text tag-check') : null)
    }))
    if (!tags.length) list.append(h('div', { class: 'tag-none muted', text: S.wallet.tags.length ? 'No match' : 'No tags yet' }))
    add.disabled = !name.value.trim()
  }
  function drawSwatches() {
    swatches.replaceChildren(...TAG_COLORS.map(c => h('button', { class: `tag-swatch${(c >>> 0) === (colour >>> 0) ? ' on' : ''}`, type: 'button', role: 'radio', 'aria-checked': String((c >>> 0) === (colour >>> 0)),
      'aria-label': `#${((c >>> 0) & 0xffffff).toString(16).padStart(6, '0')}`, style: { background: argb(c) }, on: { click: () => { colour = c; drawSwatches() } } })))
  }
  async function make() {
    const text = name.value.trim()
    if (!text) return
    const same = S.wallet.tags.find(t => t.name.trim().toLowerCase() === text.toLowerCase())
    let id = same?.id ?? null
    if (id === null) {
      add.disabled = true
      id = await write({ kind: 'tag.save', name: text, color: colour })
      if (id === null) return drawList()
    }
    if (S.editor !== e) return
    if (!e.form.tagIds.includes(id)) e.form.tagIds = [...e.form.tagIds, id]
    name.value = ''
    colour = newTagColour(S.wallet.tags)
    drawSwatches()
    drawList()
    drawPart('chips')
    name.focus()
  }
  box.append(h('div', { class: 'tag-head', text: 'Tags' }), list, h('div', { class: 'tag-new' }, h('div', { class: 'tag-new-row' }, name, add), swatches))
  drawList()
  drawSwatches()
  popover(anchor, box, { className: 'tag-pop', modal: true })
  requestAnimationFrame(() => (list.querySelector('.choice') ?? name).focus())
}

/** A one-line amount over the chip: the transfer's fee, typed in the bill's currency (InputDialog "Fee"). */
function feePopover(anchor) {
  const e = S.editor
  const w = S.wallet
  if (e.form.accountId === null) return toast(PROBLEMS.accounts)
  const input = h('input', { class: 'field-input fee-field', type: 'text', inputmode: 'decimal', 'aria-label': 'Fee', placeholder: '0',
    value: e.form.feeCents ? display(centsText(e.form.feeCents), '', w.format.decimal) : '',
    on: { keydown: ev => { if (ev.key === 'Enter' && !ev.isComposing) { ev.preventDefault(); ev.stopPropagation(); ok() } } } })
  const ok = () => {
    const text = input.value.trim()
    e.form.feeCents = text ? parseMoney(text, w.format.decimal, wholeUnits(e.form.currency)) ?? 0 : 0
    p.close()
    draw({ focus: 'ed-fee' })
  }
  const p = popover(anchor, h('div', { class: 'fee-pop' }, h('div', { class: 'tag-head', text: 'Fee' }),
    h('div', { class: 'fee-row' }, h('span', { class: 'fee-code', text: e.form.currency }), input, h('button', { class: 'solid', type: 'button', text: 'OK', on: { click: ok } }))), { className: 'fee-popover', modal: true })
  requestAnimationFrame(() => { input.focus(); input.select() })
}

/** The billing currencies (CurrencyDialog): the base, then those with a rate. */
function currencyPopover(anchor) {
  const e = S.editor
  const w = S.wallet
  const codes = w.currencyChoices()
  if (!codes.includes(e.form.currency)) codes.push(e.form.currency)
  const p = popover(anchor, h('div', { class: 'choice-list currency-list', role: 'listbox', 'aria-label': 'Currency', on: { keydown: ev => arrowFocus(ev, p.el, '.choice') } }, codes.map(code => {
    const on = code === e.form.currency
    return h('button', { class: `choice${on ? ' on' : ''}`, type: 'button', role: 'option', 'aria-selected': String(on), 'data-currency': code,
      on: { click: () => { p.close(); if (!on) { e.form.currency = code; draw({ focus: 'ed-currency' }) } } } },
    h('span', { class: 'currency-flag', text: flag(code) }), h('span', { class: 'currency-code', text: code }), h('span', { class: 'choice-label muted', text: currencyName(code) }),
    on ? icon('check', 'icon small accent-text') : null)
  })), { className: 'list-pop', align: 'end', modal: true })
}

/** The bill's ledger (LedgerDialog without All ledgers), and New ledger. */
function ledgerPopover(anchor) {
  const e = S.editor
  const w = S.wallet
  const p = popover(anchor, h('div', { class: 'choice-list ledger-list', role: 'listbox', 'aria-label': 'Ledger', on: { keydown: ev => arrowFocus(ev, p.el, '.choice') } },
    w.ledgers.map(l => {
      const on = l.id === e.form.ledgerId
      return h('button', { class: `choice${on ? ' on' : ''}`, type: 'button', role: 'option', 'aria-selected': String(on), 'data-ledger': String(l.id),
        on: { click: () => { p.close(); if (!on) { e.form.ledgerId = l.id; draw({ focus: 'ed-ledger' }) } } } },
      coverBubble(l, 30), h('span', { class: 'choice-label', text: l.name }), on ? icon('check', 'icon small accent-text') : null)
    }),
    h('button', { class: 'choice add-choice', type: 'button', on: { click: () => { p.close(); leaveFor('#/ledgers/new') } } }, h('span', { class: 'bubble add-bubble' }, icon('plus', 'icon small')), h('span', { class: 'choice-label', text: 'New ledger' }))),
  { className: 'list-pop', align: 'end', modal: true })
}

function pickDate(anchor) {
  const e = S.editor
  const t = today()
  const latest = Math.max(t, e.existing ? billDay(e.existing) : t)
  datePicker(anchor, { day: e.at.day, max: latest, firstDayOfWeek: S.wallet.settings.firstDayOfWeek, today: t }).then(d => {
    if (d === null || S.editor !== e || d > latest || d === e.at.day) return
    e.at = { ...e.at, day: d }
    e.timeTouched = true
    draw({ focus: 'ed-date' })
  })
}

function templateMenu(t, at) {
  menu(at, [{ label: 'Delete template', icon: 'trash', danger: true, run: () => deleteTemplate(t) }])
}

// ---- drawing ----------------------------------------------------------------------------------

/** Sets the time, from a chip or the fields; the time chips and Same time as last follow. */
function setTime(minutes, touched = true) {
  const e = S.editor
  e.at = { ...e.at, minutes }
  if (touched) e.timeTouched = true
}

function head() {
  const e = S.editor
  const w = S.wallet
  const form = e.form
  const ledger = w.ledgerById.get(form.ledgerId) ?? null
  const tabs = h('div', { class: 'tabs', role: 'tablist', 'aria-label': 'Type',
    on: { keydown: ev => {
      const step = { ArrowRight: 1, ArrowLeft: -1 }[ev.key]
      if (!step) return
      ev.preventDefault()
      const at = TABS.findIndex(([, t]) => t === form.type)
      setType(TABS[(at + step + TABS.length) % TABS.length][1], true)
    } } },
  TABS.map(([name, type], i) => h('button', { class: `tab${form.type === type ? ' on' : ''}`, type: 'button', role: 'tab', 'aria-selected': String(form.type === type), tabindex: form.type === type ? '0' : '-1',
    'data-focus': `ed-tab-${type}`, title: `${name} (Alt+${i + 1})`, text: name, on: { click: () => setType(type, true) } })))
  const action = (name, glyphName, label, run, cls = '') => h('button', { class: `icon-button ${cls}`, type: 'button', 'aria-label': label, title: label, 'data-focus': `ed-${name}`, disabled: e.busy, on: { click: run } }, icon(glyphName))
  return h('div', { class: 'editor-head', 'data-part': 'head' },
    h('button', { class: 'icon-button', type: 'button', 'aria-label': 'Close', title: 'Close (Esc)', 'data-focus': 'ed-close', on: { click: closeEditor } }, icon('close')),
    tabs,
    h('div', { class: 'editor-actions' },
      action('template', 'bookmark', 'Save as template', saveAsTemplate, 'save-template'),
      e.existing ? action('again', 'copy', 'Add again today', addAgainToday, 'again') : null,
      e.existing ? action('delete', 'trash', 'Delete', deleteBill, 'danger') : null,
      h('button', { class: 'bill-ledger', type: 'button', 'aria-haspopup': 'listbox', 'aria-label': 'Ledger', title: 'Ledger', 'data-focus': 'ed-ledger', on: { click: ev => ledgerPopover(ev.currentTarget) } },
        coverBubble(ledger, 24), h('span', { class: 'bill-ledger-name', text: ledger?.name ?? 'No ledger' }), icon('down', 'icon tiny muted'))))
}

/** The templates (TemplateRow): a click fills the page; the right button, Delete or the menu key take one off. */
function templateRow() {
  const e = S.editor
  const w = S.wallet
  if (e.existing || !w.templates.length) return null
  const row = h('div', { class: 'template-row', role: 'list', 'aria-label': 'Templates', 'data-scroll': 'templates', 'data-part': 'templates',
    on: {
      wheel: ev => {
        if (Math.abs(ev.deltaY) > Math.abs(ev.deltaX) && row.scrollWidth > row.clientWidth) {
          ev.preventDefault()
          row.scrollLeft += ev.deltaY
        }
      },
      keydown: ev => arrowFocus(ev, row, '.template-chip')
    } },
  w.templates.map(t => h('button', { class: 'template-chip', type: 'button', role: 'listitem', 'data-template': String(t.id), 'data-focus': `ed-tpl-${t.id}`,
    on: {
      click: () => { useTemplate(t); draw({ focus: `ed-tpl-${t.id}` }) },
      contextmenu: ev => { ev.preventDefault(); templateMenu(t, { x: ev.clientX, y: ev.clientY }) },
      keydown: ev => {
        if (ev.key === 'ContextMenu' || (ev.shiftKey && ev.key === 'F10')) {
          ev.preventDefault()
          templateMenu(t, ev.currentTarget)
        } else if (ev.key === 'Delete') {
          ev.preventDefault()
          ev.stopPropagation()
          deleteTemplate(t)
        }
      }
    } },
  glyph(t.type === TRANSFER ? '🪙' : w.categoryById.get(t.categoryId)?.icon ?? '⭐', 22),
  h('span', { class: 'template-label', text: templateLabel(w, t) }),
  h('span', { class: 'template-amount', text: w.money(t.amountCents, t.currency) }))))
  return row
}

/** The category grid (CategoryGrid): arrows move the choice, as in any group of radio buttons. */
function categoryPick() {
  const e = S.editor
  const w = S.wallet
  const form = e.form
  const tops = topCategories(form.type)
  const chosenTop = w.topCategory(form.categoryId)?.id ?? null
  const stop = tops.some(c => c.id === chosenTop) ? chosenTop : tops[0]?.id
  const size = matchMedia('(max-width: 900px)').matches ? 48 : 56
  const grid = h('div', { class: 'category-grid', role: 'radiogroup', 'aria-label': 'Category',
    on: { keydown: ev => {
      const tiles = [...grid.querySelectorAll('.category[data-category]')]
      const at = tiles.indexOf(document.activeElement)
      if (at < 0) return
      const columns = Math.max(1, tiles.filter(t => t.offsetTop === tiles[0].offsetTop).length)
      const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: columns, ArrowUp: -columns, Home: -at, End: tiles.length - 1 - at }[ev.key]
      if (step === undefined) return
      ev.preventDefault()
      const next = tiles[Math.max(0, Math.min(tiles.length - 1, at + step))]
      pickCategory(Number(next.dataset.category), next.dataset.focus)
    } } },
  tops.map(c => h('button', { class: `category${c.id === chosenTop ? ' on' : ''}${c.id === e.bounce ? ' pop' : ''}`, type: 'button', role: 'radio', 'aria-checked': String(c.id === chosenTop), tabindex: c.id === stop ? '0' : '-1',
    'data-category': String(c.id), 'data-focus': `ed-cat-${c.id}`, on: { click: () => pickCategory(c.id, `ed-cat-${c.id}`) } },
  bubble(c.icon, size), h('span', { class: 'category-name', text: c.name }))),
  form.type === INCOME ? h('button', { class: 'category edit-tile', type: 'button', 'data-focus': 'ed-cat-edit', on: { click: () => leaveFor('#/categories') } },
    h('span', { class: 'bubble edit-bubble', style: { width: `${size}px`, height: `${size}px` } }, icon('edit')), h('span', { class: 'category-name', text: 'Edit' })) : null)
  e.bounce = null
  const parent = w.topCategory(form.categoryId)
  const subs = parent ? w.categories.filter(c => c.parentId === parent.id && c.active) : []
  const choices = parent ? [parent, ...subs] : []
  const subRow = subs.length ? h('div', { class: 'sub-row', role: 'radiogroup', 'aria-label': 'Subcategory',
    on: { keydown: ev => {
      const step = { ArrowRight: 1, ArrowLeft: -1 }[ev.key]
      if (!step) return
      ev.preventDefault()
      const at = choices.findIndex(c => c.id === form.categoryId)
      const next = choices[(at + step + choices.length) % choices.length]
      pickCategory(next.id, `ed-sub-${next.id}`)
    } } },
  choices.map(c => h('button', { class: `pill${c.id === form.categoryId ? ' on' : ''}`, type: 'button', role: 'radio', 'aria-checked': String(c.id === form.categoryId), tabindex: c.id === form.categoryId ? '0' : '-1',
    'data-category': String(c.id), 'data-focus': `ed-sub-${c.id}`, on: { click: () => pickCategory(c.id, `ed-sub-${c.id}`) } }, glyph(c.icon, 18), h('span', { text: c.name })))) : null
  return h('div', { class: 'categories' }, grid, subRow)
}

/** A transfer (TransferForm): Payment and Receive accounts side by side, each a square with its logo, a swap between. */
function transferPick() {
  const e = S.editor
  const w = S.wallet
  const form = e.form
  const from = form.accountId === null ? null : w.accountById.get(form.accountId) ?? null
  const to = form.toAccountId === null ? null : w.accountById.get(form.toAccountId) ?? null
  const side = (target, label, account) => h('button', { class: `transfer-pick${account ? '' : ' empty'}`, type: 'button', 'data-focus': `ed-${target}`, 'aria-label': account ? `${label}: ${account.name.trim()}` : `Choose the ${label.toLowerCase()}`, title: label,
    on: { click: () => accountSheet(target) } }, account ? accountBubble(account, 54) : icon('plus'))
  return h('div', { class: 'panel transfer-card' },
    h('div', { class: 'transfer-label', text: 'Payment account' }), h('span'), h('div', { class: 'transfer-label', text: 'Receive account' }),
    side('from', 'Payment account', from),
    h('button', { class: 'swap', type: 'button', 'aria-label': 'Swap accounts', title: 'Swap accounts', 'data-focus': 'ed-swap', on: { click: swapAccounts } }, icon('swap')),
    side('to', 'Receive account', to),
    h('div', { class: 'transfer-name', text: from?.name?.trim() ?? '' }), h('span'), h('div', { class: 'transfer-name', text: to?.name?.trim() ?? '' }),
    h('div', { class: 'transfer-sub', text: from && from.currency !== w.base ? from.currency : '' }), h('span'),
    h('div', { class: 'transfer-sub transfer-lands', text: landsText() }))
}

/** What reaches a receiving account in another currency: as the swap fixed it, or at today's rates. */
function landsText() {
  const e = S.editor
  const w = S.wallet
  const to = e.form.toAccountId === null ? null : w.accountById.get(e.form.toAccountId) ?? null
  if (!to || to.currency === e.form.currency) return to && to.currency !== w.base ? to.currency : ''
  const cents = Math.max(sumCents(e.amount) ?? 0, 0)
  const lands = cents > 0 ? w.fixedAmount(draft(cents), e.basis) : null
  return lands === null ? to.currency : `≈ ${w.money(lands, to.currency)}`
}

/** The row over the note: account, tags, Same time as last, the fee; the budget switch at the end. */
function chips() {
  const e = S.editor
  const w = S.wallet
  const form = e.form
  const transfer = form.type === TRANSFER
  const account = form.accountId === null ? null : w.accountById.get(form.accountId) ?? null
  const tags = form.tagIds.map(id => w.tagById.get(id)).filter(Boolean)
  const taken = e.sameTime && e.sameTime.day === e.at.day && e.sameTime.minutes === e.at.minutes
  return h('div', { class: 'chips', 'data-part': 'chips' },
    transfer ? null : h('button', { class: 'accent-chip account-chip', type: 'button', 'aria-haspopup': 'dialog', 'aria-label': `Account: ${account?.name?.trim() ?? 'No account'}`, title: 'Account', 'data-focus': 'ed-account',
      on: { click: () => accountSheet('account') } }, account ? accountBubble(account, 22) : null, h('span', { class: 'chip-text', text: account?.name?.trim() ?? 'No account' })),
    h('button', { class: `icon-chip tags-chip${tags.length ? ' on' : ''}`, type: 'button', 'aria-haspopup': 'dialog', 'aria-label': tags.length ? `Tags: ${tags.map(t => t.name).join(', ')}` : 'Tags', title: 'Tags', 'data-focus': 'ed-tags',
      on: { click: ev => tagPopover(ev.currentTarget) } }, icon('tag', 'icon small'),
    tags.map(t => h('span', { class: 'tag-chip', text: t.name, style: { color: argb(t.color), background: argb(t.color, 0.2) } }))),
    taxChip(form, () => drawPart('chips')), // its tax label (tax-chip.js)
    e.sameTime ? h('button', { class: `icon-chip same-time${taken ? ' on' : ''}`, type: 'button', 'aria-pressed': String(!!taken), 'aria-label': 'Same time as last', title: 'Same time as last', 'data-focus': 'ed-same',
      on: { click: () => {
        if (taken) {
          if (e.timeBefore) {
            e.at = e.timeBefore.at
            e.timeTouched = e.timeBefore.touched
          }
        } else {
          e.timeBefore = { at: e.at, touched: e.timeTouched }
          e.at = { ...e.sameTime }
          e.timeTouched = true
        }
        draw({ focus: 'ed-same' })
      } } }, icon('history', 'icon small'), h('span', { class: 'chip-text', text: e.sameTime.day === today() ? timeText(e.sameTime.minutes) : `${shortDay(e.sameTime.day)} ${timeText(e.sameTime.minutes)}` })) : null,
    transfer ? h('button', { class: 'accent-chip fee-chip', type: 'button', 'aria-haspopup': 'dialog', title: 'Fee', 'data-focus': 'ed-fee', on: { click: ev => feePopover(ev.currentTarget) } },
      h('span', { class: 'chip-text', text: form.feeCents ? `Fee ${w.money(form.feeCents, form.currency)}` : 'Fee' })) : null,
    h('span', { class: 'chips-gap' }),
    transfer ? null : h('button', { class: `icon-chip budget-chip${form.inBudget ? '' : ' on'}`, type: 'button', 'aria-pressed': String(!form.inBudget), 'data-focus': 'ed-budget',
      'aria-label': form.inBudget ? 'Counted in the budget' : 'Left out of the budget', title: form.inBudget ? 'Counted in the budget' : 'Left out of the budget',
      on: { click: () => { form.inBudget = !form.inBudget; toast(form.inBudget ? 'Counted in the budget' : 'Left out of the budget', null, 2000); draw({ focus: 'ed-budget' }) } } },
    h('span', { class: form.inBudget ? '' : 'struck' }, icon('donut', 'icon small'))))
}

/** Note recommendations (Enable note recommendations): the category's notes, narrowed as one is typed. */
function suggestions() {
  const e = S.editor
  const w = S.wallet
  const form = e.form
  const on = !!w.settings.noteSuggestions
  const notes = on && form.type !== TRANSFER ? noteSuggestions(w, form.categoryId, form.note) : []
  // While they are on, their row keeps its room, so the page doesn't move as a note is typed.
  return h('div', { class: `note-picks${notes.length ? '' : ' none'}`, role: 'group', 'aria-label': 'Notes', 'data-part': 'notes', hidden: !on },
    notes.map(n => h('button', { class: 'note-pick', type: 'button', text: n, title: n, on: { click: () => { form.note = n; draw({ focus: 'ed-note' }) } } })))
}

/** The note box: the photo, the note, and the amount with its estimate and currency. */
function amountBox() {
  const e = S.editor
  const form = e.form
  const file = h('input', { class: 'photo-file', type: 'file', accept: 'image/*', hidden: true, tabindex: '-1',
    on: { change: ev => { const f = ev.target.files?.[0]; ev.target.value = ''; if (f) attachPhoto(f) } } })
  let photo
  if (e.uploading) {
    photo = h('button', { class: 'photo-thumb loading', type: 'button', disabled: true, 'aria-label': 'Photo' }, h('span', { class: 'spinner' }))
  } else if (form.photo) {
    const name = form.photo
    const cached = S.photos.get(name)
    photo = h('button', { class: 'photo-thumb', type: 'button', 'aria-label': 'Attached photo', title: 'Photo', 'data-focus': 'ed-photo', on: { click: showPhoto } }, cached ? h('img', { src: cached, alt: '' }) : icon('photo', 'icon small'))
    if (!cached) {
      loadPhoto(name).then(url => {
        const b = document.querySelector('.editor .photo-thumb')
        if (url && b && S.editor === e && e.form.photo === name) b.replaceChildren(h('img', { src: url, alt: '' }))
      })
    }
  } else {
    photo = h('button', { class: 'photo-add', type: 'button', 'aria-label': 'Attach photo', title: 'Attach photo', 'data-focus': 'ed-photo', on: { click: pickPhoto } }, icon('photo'))
  }
  const note = h('input', { class: 'note-input', type: 'text', placeholder: 'Add a note', 'aria-label': 'Note', value: form.note, maxlength: '500', 'data-focus': 'ed-note',
    on: { input: ev => { form.note = ev.target.value; drawPart('notes') } } })
  return h('div', { class: 'amount-box', 'data-part': 'amount' },
    file, photo, h('span', { class: 'note-line' }), icon('edit', 'icon tiny muted note-pen'), note,
    h('div', { class: 'amount-side' },
      h('div', { class: 'amount-text', 'aria-label': 'Amount', role: 'status' }),
      h('div', { class: 'amount-sub' }, h('span', { class: 'estimate' }),
        h('button', { class: 'currency-button', type: 'button', 'aria-haspopup': 'listbox', 'aria-label': `Currency: ${form.currency}`, title: 'Currency', 'data-focus': 'ed-currency', text: form.currency,
          on: { click: ev => currencyPopover(ev.currentTarget) } }))))
}

const hourText = (minutes, h24) => (h24 ? String(Math.floor(minutes / 60)).padStart(2, '0') : String(Math.floor(minutes / 60) % 12 || 12))

/** The time as typed, and the other bills' times on the day picked ("12:41 · Coles"). */
function when() {
  const e = S.editor
  const w = S.wallet
  const h24 = uses24Hour()
  const minutes = e.at.minutes
  const pm = minutes >= 720
  const hour = h('input', { class: 'time-field', type: 'text', inputmode: 'numeric', maxlength: '2', 'aria-label': 'Hour', value: hourText(minutes, h24), 'data-focus': 'ed-hour' })
  const minute = h('input', { class: 'time-field', type: 'text', inputmode: 'numeric', maxlength: '2', 'aria-label': 'Minute', value: String(minutes % 60).padStart(2, '0'), 'data-focus': 'ed-minute' })
  const typed = () => {
    const m = typedMinutes(hour.value, minute.value, { h24, pm: e.at.minutes >= 720 })
    if (m !== null && m !== e.at.minutes) {
      setTime(m)
      drawPart('chips')
      for (const b of document.querySelectorAll('.editor .day-time')) b.classList.toggle('on', Number(b.dataset.minutes) === m)
    }
  }
  const step = (field, dir) => {
    const m = e.at.minutes
    const next = field === hour ? ((Math.floor(m / 60) + dir + 24) % 24) * 60 + (m % 60) : Math.floor(m / 60) * 60 + stepMinute(m % 60, minuteStops(e.keptMinute), dir)
    setTime(next)
    draw({ focus: field === hour ? 'ed-hour' : 'ed-minute', select: true })
  }
  for (const field of [hour, minute]) {
    // A click into a field selects all of it, so what is typed replaces it.
    let fresh = false
    field.addEventListener('focus', () => { fresh = true; field.select() })
    field.addEventListener('mouseup', ev => { if (fresh) ev.preventDefault(); fresh = false })
    field.addEventListener('input', () => {
      fresh = false
      field.value = field.value.replace(/\D/g, '')
      typed()
      // On to the minutes once the hour can't take another digit: "12", or "7".
      if (field === hour && (field.value.length === 2 || Number(field.value) > (h24 ? 2 : 1))) minute.focus()
    })
    field.addEventListener('keydown', ev => {
      if (ev.key === 'ArrowUp' || ev.key === 'ArrowDown') {
        ev.preventDefault()
        step(field, ev.key === 'ArrowUp' ? 1 : -1)
      } else if (!h24 && /^[ap]$/i.test(ev.key) && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {
        // a or p sets the half of the day.
        ev.preventDefault()
        const after = /^p$/i.test(ev.key)
        if (after !== e.at.minutes >= 720) {
          setTime((e.at.minutes + 720) % 1440)
          draw({ focus: field.dataset.focus, select: true })
        }
      }
    })
    field.addEventListener('blur', () => {
      if (S.editor !== e) return
      hour.value = hourText(e.at.minutes, h24)
      minute.value = String(e.at.minutes % 60).padStart(2, '0')
    })
  }
  const others = timesOn(w, e.at.day, e.form.ledgerId, e.existing?.id ?? 0)
  return h('div', { class: 'when', 'data-part': 'when' },
    h('div', { class: 'time', role: 'group', 'aria-label': 'Time' }, icon('clock', 'icon small muted'), hour, h('span', { class: 'time-colon', text: ':' }), minute,
      h24 ? null : h('button', { class: 'ampm', type: 'button', 'aria-label': pm ? 'PM' : 'AM', text: pm ? 'PM' : 'AM', 'data-focus': 'ed-ampm',
        on: { click: () => { setTime((e.at.minutes + 720) % 1440); draw({ focus: 'ed-ampm' }) } } })),
    others.length ? h('div', { class: 'day-times', role: 'group', 'aria-label': 'Times of the day' }, others.map(o => h('button', {
      class: `day-time${o.minutes === e.at.minutes ? ' on' : ''}`, type: 'button', title: `${timeText(o.minutes)} · ${o.label}`, 'data-minutes': String(o.minutes),
      on: { click: () => { setTime(o.minutes); draw() } }
    }, h('span', { class: 'day-time-at', text: timeText(o.minutes) }), h('span', { class: 'day-time-label', text: ` · ${o.label}` })))) : null)
}

function keypad() {
  const e = S.editor
  const w = S.wallet
  const t = today()
  const key = (label, run, cls = '', aria = null) => h('button', { class: `key ${cls}`, type: 'button', tabindex: '-1', 'aria-label': aria ?? label, text: label, on: { click: run } })
  // Holding backspace clears, as on the phone; the right button too.
  let held = null
  let cleared = false
  const back = h('button', { class: 'key key-back', type: 'button', tabindex: '-1', 'aria-label': 'Backspace', title: 'Backspace (Shift+Backspace clears)',
    on: {
      pointerdown: () => { cleared = false; clearTimeout(held); held = setTimeout(() => { cleared = true; clearAmount() }, 500) },
      pointerup: () => clearTimeout(held),
      pointerleave: () => clearTimeout(held),
      contextmenu: ev => { ev.preventDefault(); clearTimeout(held); cleared = true; clearAmount() },
      click: () => {
        if (cleared) {
          cleared = false
          return
        }
        e.amount = backspace(e.amount)
        drawAmount()
      }
    } }, icon('backspace'))
  return h('div', { class: 'keypad', 'data-part': 'keypad' },
    key('1', () => keyIn('1')), key('2', () => keyIn('2')), key('3', () => keyIn('3')), back,
    key('4', () => keyIn('4')), key('5', () => keyIn('5')), key('6', () => keyIn('6')),
    h('div', { class: 'key-pair' }, key('+', () => keyIn('+')), key('×', () => keyIn('×'))),
    key('7', () => keyIn('7')), key('8', () => keyIn('8')), key('9', () => keyIn('9')),
    h('div', { class: 'key-pair' }, key('-', () => keyIn('-')), key('÷', () => keyIn('÷'))),
    key(w.format.decimal, () => keyIn('.'), '', 'Decimal point'), key('0', () => keyIn('0')),
    h('button', { class: 'key key-date', type: 'button', 'aria-label': 'Date', title: 'Date', 'data-focus': 'ed-date', text: e.at.day === t ? 'Today' : shortDay(e.at.day), on: { click: ev => pickDate(ev.currentTarget) } }),
    h('button', { class: 'key key-ok', type: 'button', 'aria-label': 'Save', title: 'Save (Enter) · Ctrl+Enter saves and adds another', disabled: e.busy, 'data-focus': 'ed-ok',
      on: { click: () => (hasPendingSum(e.amount) ? equals() : saveEditor()) } }, '✓'))
}

const PARTS = { head, templates: templateRow, chips, notes: suggestions, amount: amountBox, when, keypad }

/** Draws one part of the editor again, keeping the keyboard where it was. */
function drawPart(name) {
  const old = document.querySelector(`.editor [data-part="${name}"]`)
  if (!old || !S.editor) return
  const active = document.activeElement
  const key = old.contains(active) ? active.dataset?.focus ?? null : null
  const next = PARTS[name]()
  if (!next) return old.remove()
  old.replaceWith(next)
  if (name === 'amount') drawAmount()
  if (key) next.querySelector(`[data-focus="${CSS.escape(key)}"]`)?.focus({ preventScroll: true })
}

/**
 * Draws the editor from its state. The keyboard stays on the control it was on (by data-focus), or
 * goes to [focus]; scrolled parts keep their place.
 */
function draw({ focus = null, select = false } = {}) {
  const e = S.editor
  if (!e) return
  let veil = document.querySelector('.editor-veil')
  const active = document.activeElement
  const key = focus ?? (veil?.contains(active) ? active.dataset?.focus ?? null : null)
  const caret = !focus && key && typeof active.selectionStart === 'number' ? [active.selectionStart, active.selectionEnd] : null
  const scrolls = veil ? [...veil.querySelectorAll('[data-scroll]')].map(el => [el.dataset.scroll, el.scrollTop, el.scrollLeft]) : []
  const transfer = e.form.type === TRANSFER

  const sheetEl = h('div', { class: `editor${e.busy ? ' busy' : ''}${transfer ? ' is-transfer' : ''}${pointerMode ? ' pointer' : ''}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': e.existing ? 'Edit bill' : 'Add bill', tabindex: '-1' },
    head(),
    h('div', { class: 'editor-body' },
      h('div', { class: 'editor-pick', 'data-scroll': 'pick' }, templateRow(), transfer ? transferPick() : categoryPick()),
      h('div', { class: 'editor-entry' }, chips(), suggestions(), h('div', { class: 'entry-surface' }, amountBox(), when(), keypad()))))

  if (!veil) {
    let depth = 0
    veil = h('div', {
      class: 'editor-veil',
      on: {
        pointerdown: () => setPointer(true),
        mousedown: ev => { if (ev.target === veil) closeEditor() },
        dragenter: ev => { if ([...(ev.dataTransfer?.types ?? [])].includes('Files')) { depth++; veil.classList.add('dropping') } },
        dragleave: () => { if (--depth <= 0) { depth = 0; veil.classList.remove('dropping') } },
        dragover: ev => { if ([...(ev.dataTransfer?.types ?? [])].includes('Files')) ev.preventDefault() },
        drop: ev => {
          depth = 0
          veil.classList.remove('dropping')
          const file = imageIn(ev.dataTransfer)
          if (!file && ![...(ev.dataTransfer?.types ?? [])].includes('Files')) return
          ev.preventDefault()
          if (file && S.editor && !S.editor.busy) attachPhoto(file)
          else if (!file) toast("The photo can't be read")
        }
      }
    })
    document.body.append(veil)
  }
  veil.replaceChildren(sheetEl)
  drawAmount()
  for (const [k, top, left] of scrolls) {
    const el = sheetEl.querySelector(`[data-scroll="${k}"]`)
    if (el) {
      el.scrollTop = top
      el.scrollLeft = left
    }
  }
  const again = key ? sheetEl.querySelector(`[data-focus="${CSS.escape(key)}"]`) : null
  if (again && !again.disabled) {
    again.focus({ preventScroll: !focus })
    if (select && typeof again.select === 'function') again.select()
    else if (caret && typeof again.setSelectionRange === 'function') {
      try {
        again.setSelectionRange(...caret)
      } catch {
        // Not a field with a caret.
      }
    }
  } else {
    sheetEl.focus({ preventScroll: true })
  }
}

/** The amount, its ≈ estimate and the save key, drawn on each key without the rest. */
function drawAmount() {
  const e = S.editor
  const box = document.querySelector('.editor .amount-box')
  if (!e || !box) return
  const w = S.wallet
  const shownText = display(e.amount, w.format.group, w.format.decimal)
  const text = box.querySelector('.amount-text')
  text.textContent = shownText
  // As large as fits its room, smaller for a long one (AmountText's fittingSize), measured before it shows.
  fittingSize(AMOUNT_LARGEST, AMOUNT_SMALLEST, size => {
    text.style.setProperty('font-size', `${size}px`)
    return text.scrollWidth <= text.clientWidth + 0.5
  })
  const estimate = baseEstimate(e.amount, e.form.currency, w.base, savedRate())
  box.querySelector('.estimate').textContent = estimate === null ? '' : `≈ ${w.money(estimate)}`
  const ok = document.querySelector('.editor .key-ok')
  if (ok) {
    ok.textContent = hasPendingSum(e.amount) ? '=' : '✓'
    ok.setAttribute('aria-label', hasPendingSum(e.amount) ? 'Equals' : 'Save')
  }
  // A transfer's received amount follows the amount typed.
  const lands = document.querySelector('.editor .transfer-lands')
  if (lands) lands.textContent = landsText()
}

// ---- keys -------------------------------------------------------------------------------------

const KEY_OPS = { '*': '×', x: '×', X: '×', '/': '÷', '+': '+', '-': '-' }
const NAVIGATION_KEYS = new Set(['Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'])

/**
 * Whether the mouse moved the editor last: then the control a redraw puts the keyboard back on shows
 * no focus ring, which only Tab and the arrows bring back.
 */
let pointerMode = false
function setPointer(on) {
  pointerMode = on
  document.querySelector('.editor')?.classList.toggle('pointer', on)
}

/**
 * The editor's keys: Escape closes, Enter saves (Ctrl+Enter saves and starts the next bill), Alt+1/2/3
 * or Ctrl+1/2/3 switch the tabs, Tab stays inside, and away from a field digits and operators type
 * into the keypad, Backspace takes one off and Shift+Backspace or Delete clears.
 */
function editorKey(ev) {
  const e = S.editor
  if (!e) return false
  if (NAVIGATION_KEYS.has(ev.key)) setPointer(false)
  if (ev.key === 'Escape') {
    ev.preventDefault()
    closeEditor()
    return true
  }
  if (ev.key === 'Enter') {
    ev.preventDefault()
    if (ev.ctrlKey || ev.metaKey) saveEditor({ again: true })
    else if (!ev.altKey) saveEditor()
    return true
  }
  const digit = /^Digit([123])$/.exec(ev.code ?? '')?.[1] ?? (/^[123]$/.test(ev.key) ? ev.key : null)
  if (digit && (ev.altKey || ev.ctrlKey || ev.metaKey) && !ev.shiftKey) {
    ev.preventDefault()
    setType(TABS[Number(digit) - 1][1], document.activeElement?.getAttribute?.('role') === 'tab')
    return true
  }
  if (ev.key === 'Tab') return trapTab(ev)
  if (typingIn(ev.target) || ev.ctrlKey || ev.metaKey || ev.altKey) return false
  const k = ev.key
  if (/^\d$/.test(k)) keyIn(k)
  else if (k === '.' || k === ',') keyIn('.')
  else if (KEY_OPS[k]) keyIn(KEY_OPS[k])
  else if (k === '=') equals()
  else if (k === 'Delete' || (k === 'Backspace' && ev.shiftKey)) clearAmount()
  else if (k === 'Backspace') {
    e.amount = backspace(e.amount)
    drawAmount()
  } else return false
  ev.preventDefault()
  return true
}

/** Tab and Shift+Tab go round the editor's controls, never to the page under it. */
function trapTab(ev) {
  const sheetEl = document.querySelector('.editor')
  if (!sheetEl) return false
  const list = [...sheetEl.querySelectorAll('button, input, select, [tabindex]')].filter(el => el.tabIndex >= 0 && !el.disabled && !el.hidden && el.offsetParent !== null)
  if (!list.length) return false
  const at = list.indexOf(document.activeElement)
  if (ev.shiftKey && (at <= 0)) {
    ev.preventDefault()
    list[list.length - 1].focus()
    return true
  }
  if (!ev.shiftKey && (at === -1 || at === list.length - 1)) {
    ev.preventDefault()
    list[0].focus()
    return true
  }
  return false
}
