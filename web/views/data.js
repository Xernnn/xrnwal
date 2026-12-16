// Export Data, Import Data and Data synchronization's earlier copies (ui/Assist.kt, ui/SyncScreen.kt).

import { emptyNote, pageHead } from '../components.js'
import { h } from '../ui.js'

const soon = title => () => h('div', { class: 'page' }, pageHead({ title, back: '#/mine' }), emptyNote('Not on the page yet'))

export const routes = {
  'export': { nav: 'mine', title: 'Export Data', view: soon('Export Data') },
  'import': { nav: 'mine', title: 'Import Data', view: soon('Import Data') },
  'sync': { nav: 'mine', title: 'Data synchronization', view: soon('Data synchronization') }
}
