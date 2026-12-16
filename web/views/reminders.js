// Reminders (ui/Assist.kt): each reminder's time, repeat and words; they ring on the phone.

import { emptyNote, pageHead } from '../components.js'
import { h } from '../ui.js'

const soon = title => () => h('div', { class: 'page' }, pageHead({ title, back: '#/mine' }), emptyNote('Not on the page yet'))

export const routes = {
  'reminders': { nav: 'mine', title: 'Reminders', view: soon('Reminders') }
}
