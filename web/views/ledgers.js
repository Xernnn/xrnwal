// My Ledgers (ui/Manage.kt): every ledger with its cover, a ledger's page, and its editor.

import { emptyNote, pageHead } from '../components.js'
import { h } from '../ui.js'

const soon = title => () => h('div', { class: 'page' }, pageHead({ title, back: '#/mine' }), emptyNote('Not on the page yet'))

export const routes = {
  'ledgers': { nav: 'mine', title: 'My Ledgers', view: soon('My Ledgers') }
}
