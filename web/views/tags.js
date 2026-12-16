// Tags (ui/Manage.kt): every tag with its colour, Show on bill card, and the editor.

import { emptyNote, pageHead } from '../components.js'
import { h } from '../ui.js'

const soon = title => () => h('div', { class: 'page' }, pageHead({ title, back: '#/mine' }), emptyNote('Not on the page yet'))

export const routes = {
  'tags': { nav: 'mine', title: 'Tags', view: soon('Tags') }
}
