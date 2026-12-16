// The Calendar (ui/Home.kt's CalendarScreen): an accounting month's days with their totals, and the bills of the day picked.

import { emptyNote, pageHead } from '../components.js'
import { h } from '../ui.js'

const soon = title => () => h('div', { class: 'page' }, pageHead({ title, back: '#/mine' }), emptyNote('Not on the page yet'))

export const routes = {
  'calendar': { nav: 'calendar', title: 'Calendar', view: soon('Calendar') }
}
