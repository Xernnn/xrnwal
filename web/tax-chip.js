// The bill editor's tax label (docs/next.md part 4): one chip beside Tags, shown while the wallet has
// labels and the bill isn't a transfer. A new bill shows its category's label (lib/edits/tax.js's
// categoryTax) until one is picked here; the form keeps taxId undefined till then, so saving it gives
// the category's, as lib/bills.js does. Picking None is a choice too: taxId null.

import { menu } from './components.js'
import { categoryTax } from './lib/edits/tax.js'
import { taxKindOf, taxKindsOf } from './lib/tax.js'
import { TRANSFER } from './lib/wallet.js'
import { S } from './state.js'
import { h, icon } from './ui.js'

/** The label [form] has now: the one picked, else (a new bill's) its category's. */
export function shownTax(form) {
  const doc = S.copy?.doc
  const id = form.taxId !== undefined ? form.taxId : categoryTax(doc ?? {}, form.categoryId)
  return taxKindOf(doc, id)
}

/** The chip, or null; [redraw] draws the editor's chips again once one is picked. */
export function taxChip(form, redraw) {
  const kinds = taxKindsOf(S.copy?.doc)
  if (!kinds.length || form.type === TRANSFER) return null
  const label = shownTax(form)
  const choose = anchor => menu(anchor, [
    ...kinds.map(k => ({ label: k.name, checked: label?.id === k.id, run: () => { form.taxId = k.id; redraw() } })),
    null,
    { label: 'None', checked: !label, run: () => { form.taxId = null; redraw() } }
  ])
  return h('button', {
    class: `icon-chip tax-chip${label ? ' on' : ''}`,
    type: 'button',
    'aria-haspopup': 'menu',
    'aria-label': label ? `Tax label: ${label.name}` : 'Tax label',
    title: label ? `Tax label: ${label.name}` : 'Tax label',
    'data-focus': 'ed-tax',
    on: { click: ev => choose(ev.currentTarget) }
  }, icon('receipt', 'icon small'), label ? h('span', { class: 'chip-text', text: label.name }) : null)
}
