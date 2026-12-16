// Filter (ui/Assist.kt's FilterScreen): every bill, narrowed by words, type, category, ledger, account, tags, amount and time.

import { emptyNote, pageHead } from '../components.js'
import { h } from '../ui.js'

const soon = title => () => h('div', { class: 'page' }, pageHead({ title, back: '#/mine' }), emptyNote('Not on the page yet'))

export const routes = {
  'filter': { nav: 'mine', title: 'Filter', view: soon('Filter') }
}
