// Savings plans (ui/Planning.kt): My Plans, a plan's page with its deposits and schedule, and its editor.

import { emptyNote, pageHead } from '../components.js'
import { h } from '../ui.js'

const soon = title => () => h('div', { class: 'page' }, pageHead({ title, back: '#/mine' }), emptyNote('Not on the page yet'))

export const routes = {
  'savings': { nav: 'mine', title: 'Savings Plan', view: soon('Savings Plan') }
}
