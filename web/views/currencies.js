// Currencies and exchange rates, and the Exchange Rate converter (ui/Assist.kt).

import { emptyNote, pageHead } from '../components.js'
import { h } from '../ui.js'

const soon = title => () => h('div', { class: 'page' }, pageHead({ title, back: '#/mine' }), emptyNote('Not on the page yet'))

export const routes = {
  'currencies': { nav: 'mine', title: 'Currencies and exchange rates', view: soon('Currencies and exchange rates') },
  'exchange': { nav: 'mine', title: 'Exchange Rate', view: soon('Exchange Rate') }
}
