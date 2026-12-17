// Tax labels and the tax pack (docs/next.md part 4), as the phone's TaxLabelsScreen and TaxPackScreen:
// the labels made, renamed, dragged into order and deleted; and, for a financial year, each label's
// bills with their total and receipt photos, income by category, and Save pack, which downloads the
// pack's CSV and a zip of its receipts (lib/tax.js, lib/zip.js).

import { confirmDialog, emptyNote, listRow, pageHead, periodSwitcher, promptDialog } from '../components.js'
import { photoName } from '../lib/api.js'
import { toBase } from '../lib/allocation.js'
import { emptyQuery, filterHash } from '../lib/filter.js'
import { billCount } from '../lib/manage.js'
import { fyOf, shortDay } from '../lib/periods.js'
import { packCsv, packName, receiptNames, taxKindsOf, taxPack } from '../lib/tax.js'
import { zipStored } from '../lib/zip.js'
import { billDay, INCOME } from '../lib/wallet.js'
import { api, go, openEditor, render, S, today, uiOf, write } from '../state.js'
import { bubble, h, icon, toast } from '../ui.js'
import { download } from './data.js'
import { grip, isNew, pageKeys, saveOrder, sortable, withMenu } from './manage-kit.js'

const doc = () => S.copy?.doc ?? {}

// ---- Tax labels ---------------------------------------------------------------------------------

function labelMenu(t) {
  return [
    { label: 'Rename', icon: 'edit', run: () => renameLabel(t) },
    { label: 'Bills', icon: 'filter', run: () => go(filterHash({ ...emptyQuery(), taxKinds: [t.id] })) },
    null,
    { label: 'Delete', icon: 'trash', danger: true, run: () => deleteLabel(t) }
  ]
}

const labelBills = id => S.wallet.billsInUse.filter(b => b.taxId === id).length

function labelsView() {
  const w = S.wallet
  const kinds = taxKindsOf(doc())
  const list = h('div', { class: 'panel list tax-labels' }, kinds.map(t => {
    const categories = w.categories.filter(c => c.taxId === t.id).map(c => c.name)
    return withMenu(h('button', {
      class: 'list-row tax-label',
      type: 'button',
      'data-id': String(t.id),
      'data-tax': String(t.id),
      'data-focus': `tax-${t.id}`,
      on: { click: () => renameLabel(t) }
    }, grip(), h('span', { class: 'row-text' }, h('span', { class: 'row-label', text: t.name }), categories.length ? h('span', { class: 'row-sub', text: categories.join(', ') }) : null),
    h('span', { class: 'row-value', text: billCount(labelBills(t.id)) })), () => labelMenu(t))
  }))
  sortable(list, { items: '.tax-label', onMove: ids => saveOrder('taxKind.reorder', ids) })
  const page = h('div', { class: 'tax-page' },
    pageHead({ title: 'Tax labels', back: '#/mine', actions: S.readOnly ? [] : [h('button', { class: 'icon-button', type: 'button', 'aria-label': 'New tax label', title: 'New tax label (N)', on: { click: () => newLabel() } }, icon('plus'))] }),
    kinds.length ? list : emptyNote('No tax labels yet'),
    kinds.length ? h('div', { class: 'tax-foot' }, h('a', { class: 'text-button', href: '#/taxpack', text: 'Tax pack' })) : null)
  return pageKeys(page, (ev, typing) => {
    if (!isNew(ev, typing) || S.readOnly) return false
    newLabel()
    return true
  })
}

const sameName = (name, except = null) => taxKindsOf(doc()).some(t => t.id !== except && t.name.trim().toLowerCase() === name.toLowerCase())

async function newLabel() {
  if (S.readOnly) return
  const name = await promptDialog({ title: 'New tax label', placeholder: 'Name', confirm: 'Add', maxlength: 40, check: t => (!t ? 'Please enter a name' : sameName(t) ? 'A tax label of that name is there already' : null) })
  if (name) await write({ kind: 'taxKind.save', name })
}

async function renameLabel(t) {
  if (S.readOnly) return
  const name = await promptDialog({ title: 'Rename', value: t.name, confirm: 'Save', maxlength: 40, check: x => (!x ? 'Please enter a name' : sameName(x, t.id) ? 'A tax label of that name is there already' : null) })
  if (name && name !== t.name) await write({ kind: 'taxKind.save', id: t.id, name })
}

async function deleteLabel(t) {
  const ok = await confirmDialog({ title: `Delete ${t.name}?`, text: `It comes off ${billCount(labelBills(t.id))}. This cannot be undone.` })
  if (ok) await write({ kind: 'taxKind.delete', id: t.id })
}

// ---- Tax pack -----------------------------------------------------------------------------------

const packUi = () => uiOf('taxpack', () => ({ year: null, saving: false }))

function packRow(w, bill, counted) {
  const category = w.categoryById.get(bill.categoryId)
  return h('button', { class: 'bill-row tax-bill', type: 'button', 'data-bill': String(bill.id), on: { click: () => openEditor(bill.id) } },
    bubble(category?.icon ?? '⭐', 40),
    h('div', { class: 'row-middle' }, h('div', { class: 'row-title', text: bill.note || w.categoryLabel(bill.categoryId) }),
      h('div', { class: 'row-detail', text: `${shortDay(billDay(bill))}${bill.note ? `  ${w.categoryLabel(bill.categoryId)}` : ''}` })),
    h('div', { class: 'row-end' },
      // An income isn't in the label's total; it reads as income does everywhere, +$.
      h('div', { class: `row-amount${bill.type === INCOME ? ' income' : ''}`, text: bill.type === INCOME ? w.signed(toBase(bill.amountCents, bill.rate ?? 1)) : w.money(counted) }),
      bill.currency !== w.base ? h('div', { class: 'row-detail', text: w.money(bill.amountCents, bill.currency) }) : null),
    h('span', { class: `tax-receipt${bill.photo ? ' has' : ''}`, title: bill.photo ? 'Receipt' : 'No receipt', 'aria-label': bill.photo ? 'Receipt' : 'No receipt' }, icon(bill.photo ? 'photo' : 'receipt', 'icon small')))
}

function packView() {
  const w = S.wallet
  const t = today()
  const u = packUi()
  if (u.year === null) u.year = fyOf(t, w.rules)
  const d = doc()
  const kinds = taxKindsOf(d)
  const pack = taxPack(w, d, u.year)
  const switcher = periodSwitcher({ period: { kind: 'fy', year: u.year }, kinds: ['fy'], rules: w.rules, today: t, label: 'Financial year', onChange: p => { u.year = p.year; render() } })
  const save = h('button', { class: 'solid tax-save', type: 'button', disabled: !pack.count || u.saving, 'data-action': 'save-pack', title: 'Save pack', on: { click: () => savePack(u.year) } }, icon('download', 'icon small'), h('span', { text: u.saving ? 'Saving…' : 'Save pack' }))
  const head = pageHead({ title: 'Tax pack', back: '#/mine', children: [switcher], actions: [save] })
  if (!kinds.length) return h('div', { class: 'tax-page' }, head, emptyNote('No tax labels yet', h('a', { class: 'text-button', href: '#/tax-labels', text: 'Tax labels' })))

  const incomeTotal = pack.income.reduce((s, i) => s + i.cents, 0)
  const summary = h('div', { class: 'panel summary tax-summary' }, h('div', { class: 'stats-row' },
    h('div', { class: 'stat' }, h('span', { class: 'stat-label', text: 'Labelled' }), h('span', { class: 'stat-value', 'data-figure': 'count', text: String(pack.count) })),
    h('div', { class: 'stat' }, h('span', { class: 'stat-label', text: 'No receipt' }), h('span', { class: `stat-value${pack.missing ? ' expense' : ''}`, 'data-figure': 'missing', text: String(pack.missing) })),
    h('div', { class: 'stat' }, h('span', { class: 'stat-label', text: 'Income' }), h('span', { class: 'stat-value income', 'data-figure': 'income', text: w.money(incomeTotal) }))))

  const labels = pack.labels.map(l => h('section', { class: 'tax-group', 'data-label': String(l.kind.id) },
    h('div', { class: 'tax-group-head' }, h('h2', { class: 'section-title', text: l.kind.name }), h('span', { class: 'tax-total', 'data-total': String(l.kind.id), text: w.money(l.total) })),
    h('div', { class: 'panel rows' }, l.bills.map(x => packRow(w, x.bill, x.counted)))))
  const income = h('section', { class: 'tax-income' }, h('h2', { class: 'section-title', text: 'Income' }),
    pack.income.length
      ? h('div', { class: 'panel list' }, pack.income.map(i => listRow({ icon: w.categoryById.get(i.categoryId)?.icon ?? '⭐', title: i.name, value: w.money(i.cents), attrs: { 'data-income': String(i.categoryId) } })))
      : emptyNote('No income'))
  return h('div', { class: 'tax-page tax-pack' }, head,
    h('div', { class: 'tax-grid' },
      h('div', { class: 'tax-main' }, summary, labels.length ? labels : emptyNote('No labelled bills')),
      h('div', { class: 'tax-side' }, income)))
}

/** The pack's CSV and a zip of its receipts, downloaded together once every photo has been fetched. */
async function savePack(year) {
  const u = packUi()
  if (u.saving) return
  u.saving = true
  render()
  try {
    const w = S.wallet
    const d = doc()
    const pack = taxPack(w, d, year)
    const blobs = new Map()
    for (const l of pack.labels) {
      for (const { bill } of l.bills) {
        const name = bill.photo ? photoName(bill.photo) : null
        if (!name || blobs.has(name)) continue
        const blob = await api.photo(name).catch(() => null)
        blobs.set(name, blob ? new Uint8Array(await blob.arrayBuffer()) : null)
      }
    }
    const readable = photo => !!blobs.get(photoName(photo))
    const names = receiptNames(pack, w, readable)
    const entries = []
    for (const l of pack.labels) {
      for (const { bill } of l.bills) if (names.has(bill.id)) entries.push({ name: names.get(bill.id), bytes: blobs.get(photoName(bill.photo)), day: billDay(bill) })
    }
    const name = packName(year, w.rules)
    download(`${name}.csv`, packCsv(pack, w, names))
    if (entries.length) download(`${name}.zip`, zipStored(entries), 'application/zip')
    toast(entries.length ? `Saved with ${entries.length === 1 ? '1 receipt' : `${entries.length} receipts`}` : 'Saved')
  } finally {
    u.saving = false
    render()
  }
}

export const routes = {
  'tax-labels': { nav: 'mine', title: 'Tax labels', view: labelsView },
  taxpack: { nav: 'mine', title: 'Tax pack', view: packView }
}
