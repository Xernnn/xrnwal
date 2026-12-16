// Checklists (ui/Manage.kt): every list, a list's items, and Show incomplete lists on Home.

import { emptyNote, pageHead } from '../components.js'
import { h } from '../ui.js'

const soon = title => () => h('div', { class: 'page' }, pageHead({ title, back: '#/mine' }), emptyNote('Not on the page yet'))

export const routes = {
  'checklists': { nav: 'mine', title: 'Checklist', view: soon('Checklist') }
}
