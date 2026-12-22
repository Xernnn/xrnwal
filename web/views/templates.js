// Templates of everyday bills (ui/Templates.kt): a template's face, the sheet that names one, and the
// page that puts them in order. The editor (editor.js) shows them over its categories.

import { emptyNote, iconDialog, pageHead, sheet } from '../components.js'
import { named, templateIcon, templateLabel, templateRow } from '../lib/editor.js'
import { parseMoney, wholeUnits } from '../lib/money.js'
import { S, write } from '../state.js'
import { bubble, h, toast } from '../ui.js'
import { grip, saveOrder, sortable, withMenu } from './manage-kit.js'

/** What a template shows everywhere: its icon, its name, and its amount when it has one. */
export function templateFace(w, t) {
  return [bubble(templateIcon(w, t), 48),
    h('span', { class: 'template-label', text: templateLabel(w, t) }),
    t.amountCents > 0 ? h('span', { class: 'template-amount', text: w.money(t.amountCents, t.currency) }) : null]
}

/** [cents] as typed: "5.5", with the wallet's decimal mark. */
const typed = cents => (cents > 0 ? String(cents / 100).replace('.', S.wallet.format.decimal) : '')

/**
 * Names template [t], new (no id) or kept: its icon, its name, which starts as what it would be called
 * anyway, and its amount, which can be left out for a price that changes. [onDone] runs once it is
 * saved or deleted.
 */
export function templateSheet(t, onDone = null) {
  if (S.readOnly) return
  const w = S.wallet
  let iconText = templateIcon(w, t)
  const pick = h('button', { class: 'template-icon', type: 'button', 'aria-label': 'Icon', title: 'Icon', on: { click: async () => {
    const chosen = await iconDialog({ selected: iconText })
    if (chosen === undefined) return
    iconText = chosen
    pick.replaceChildren(bubble(iconText, 72))
  } } }, bubble(iconText, 72))
  const name = h('input', { class: 'field-input', type: 'text', value: templateLabel(w, t), placeholder: 'Name', 'aria-label': 'Name', maxlength: '60' })
  const amount = h('input', { class: 'field-input', type: 'text', inputmode: 'decimal', value: typed(t.amountCents), placeholder: `Amount (${t.currency})`, 'aria-label': 'Amount', autocomplete: 'off', maxlength: '24' })
  const s = sheet({ title: t.id ? 'Edit template' : 'New template', size: 'small', className: 'template-sheet', body: h('div', { class: 'template-form' }, pick, name, amount) })
  async function save() {
    const cents = amount.value.trim() ? parseMoney(amount.value, w.format.decimal, wholeUnits(t.currency)) : 0
    if (cents === null || cents < 0) return toast('Please enter the amount')
    if ((await write({ kind: 'template.save', template: named(w, templateRow(t), name.value, iconText, cents) })) === null) return
    s.close()
    toast('Template saved')
    onDone?.()
  }
  s.setActions([
    t.id ? { label: 'Delete', danger: true, run: () => { s.close(); deleteTemplate(t, onDone) } } : null,
    { label: 'Cancel', run: () => s.close() },
    { label: 'Save', primary: true, run: save }
  ])
  requestAnimationFrame(() => name.select())
}

/** Takes template [t] off, with Undo; [onDone] runs after each. */
export async function deleteTemplate(t, onDone = null) {
  const row = S.copy.doc.templates?.find(r => r.id === t.id)
  if (!row) return
  if ((await write({ kind: 'template.delete', id: t.id })) === null) return
  onDone?.()
  toast('Template deleted', { label: 'Undo', run: async () => { if ((await write({ kind: 'template.restore', row })) !== null) onDone?.() } }, 6000)
}

function templatesView() {
  const w = S.wallet
  const grid = h('div', { class: 'template-grid' }, w.templates.map(t => withMenu(h('button', {
    class: 'panel template-tile template-item',
    type: 'button',
    'data-id': String(t.id),
    'data-template': String(t.id),
    'data-focus': `template-${t.id}`,
    on: { click: () => templateSheet(t) }
  }, grip(), templateFace(w, t)), () => [
    { label: 'Edit', icon: 'edit', run: () => templateSheet(t) },
    null,
    { label: 'Delete', icon: 'trash', danger: true, run: () => deleteTemplate(t) }
  ])))
  sortable(grid, { items: '.template-item', onMove: ids => saveOrder('template.reorder', ids) })
  return h('div', { class: 'manage-templates' }, pageHead({ title: 'Templates', back: '#/mine' }), w.templates.length ? grid : emptyNote('No templates'))
}

export const routes = {
  templates: { nav: 'mine', title: 'Templates', view: templatesView }
}
