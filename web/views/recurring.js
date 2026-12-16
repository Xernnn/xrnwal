// Recurring transactions (ui/Planning.kt): the rules, a rule's page with the bills it recorded, and its editor.

import { emptyNote, pageHead } from '../components.js'
import { h } from '../ui.js'

const soon = title => () => h('div', { class: 'page' }, pageHead({ title, back: '#/mine' }), emptyNote('Not on the page yet'))

export const routes = {
  'recurring': { nav: 'mine', title: 'Recurring Transactions', view: soon('Recurring Transactions') }
}
