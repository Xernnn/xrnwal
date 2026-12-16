// Shops learned from banks' notices (ui/Notices.kt's ShopsScreen): each shop's category, account and tags.

import { emptyNote, pageHead } from '../components.js'
import { h } from '../ui.js'

const soon = title => () => h('div', { class: 'page' }, pageHead({ title, back: '#/mine' }), emptyNote('Not on the page yet'))

export const routes = {
  'shops': { nav: 'mine', title: 'Shops', view: soon('Shops') }
}
