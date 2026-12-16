// Appearance, Start of Month, Balance Carryover and Preference Settings (ui/Assist.kt), and the profile.

import { emptyNote, pageHead } from '../components.js'
import { h } from '../ui.js'

const soon = title => () => h('div', { class: 'page' }, pageHead({ title, back: '#/mine' }), emptyNote('Not on the page yet'))

export const routes = {
  'appearance': { nav: 'mine', title: 'Appearance', view: soon('Appearance') },
  'start-of-month': { nav: 'mine', title: 'Start of Month', view: soon('Start of Month') },
  'carryover': { nav: 'mine', title: 'Balance Carryover', view: soon('Balance Carryover') },
  'preferences': { nav: 'mine', title: 'Preference Settings', view: soon('Preference Settings') }
}
