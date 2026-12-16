// Categories (ui/Manage.kt): Expenses and Income, In use and Not used, subcategories, and the editor.

import { emptyNote, pageHead } from '../components.js'
import { h } from '../ui.js'

const soon = title => () => h('div', { class: 'page' }, pageHead({ title, back: '#/mine' }), emptyNote('Not on the page yet'))

export const routes = {
  'categories': { nav: 'mine', title: 'Category', view: soon('Category') }
}
