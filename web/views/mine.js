// Mine (ui/Mine.kt): the profile, all-time Expenses, Income and Records, and every other page, as the
// phone groups them. Pages only a phone can have (the app lock, haptics, its icon, its language and
// the bank notices it reads) aren't here; their data, where it is in the copy, is.

import { chooseDialog, promptDialog } from '../components.js'
import { AVATARS } from '../lib/seed.js'
import { totals, TRANSFER } from '../lib/wallet.js'
import { arrows, S, VERSION, write } from '../state.js'
import { glyph, h } from '../ui.js'

export const TILES = {
  'Commonly used': [
    ['🧭', 'Guide', 'guide'], ['📊', 'Budget', 'budget'], ['🐷', 'Savings Plan', 'savings'], ['🔁', 'Recurring Transactions', 'recurring'], ['📅', 'Calendar', 'calendar'],
    ['📈', 'Holdings', 'holdings'], ['📘', 'My Ledgers', 'ledgers'], ['🗂️', 'Category', 'categories'], ['🏷️', 'Tags', 'tags'], ['🔖', 'Templates', 'templates'], ['✅', 'Checklist', 'checklists'],
    // docs/next.md parts 4 and 5, where the phone has them
    ['🧾', 'Tax labels', 'tax-labels'], ['📦', 'Tax pack', 'taxpack'], ['🎫', 'Subscriptions', 'subscriptions']
  ],
  Assistive: [
    ['🎨', 'Appearance', 'appearance'], ['⏰', 'Reminders', 'reminders'], ['🏦', 'Shops', 'shops'], ['💱', 'Exchange Rate', 'exchange'],
    ['🔍', 'Filter', 'filter'], ['🔄', 'Data synchronization', 'sync'], ['📤', 'Export Data', 'export'], ['📥', 'Import Data', 'import'],
    ['🗓️', 'Start of Month', 'start-of-month'], ['➕', 'Balance Carryover', 'carryover'], ['⚙️', 'Preference Settings', 'preferences']
  ],
  Other: [
    ['💲', 'Currencies and exchange rates', 'currencies']
  ]
}

function mineView() {
  const w = S.wallet
  const s = w.settings
  // The ledgers in use: an archived ledger's bills count only on its own page (docs/archived.md).
  const t = totals(w.billsInUse)
  const records = w.billsInUse.filter(b => b.type !== TRANSFER).length
  const a = arrows(s)
  const nickname = s.nickname ?? 'Me'
  const avatar = s.avatar ?? '🦊'
  const editName = async () => {
    const name = await promptDialog({ title: 'Nickname', value: nickname, maxlength: 60 })
    if (name && name !== nickname) write({ kind: 'settings', changed: { nickname: name } })
  }
  const editAvatar = async () => {
    const picked = await chooseDialog({ title: 'Avatar', selected: avatar, size: 'small', options: AVATARS.map(x => ({ value: x, label: x, icon: `e:${x}` })) })
    if (picked && picked !== avatar) write({ kind: 'settings', changed: { avatar: picked } })
  }
  return h('div', { class: 'mine' },
    h('div', { class: 'mine-top' },
      h('div', { class: 'panel profile' },
        h('button', { class: 'avatar', type: 'button', 'aria-label': 'Avatar', title: 'Avatar', disabled: !!S.readOnly, on: { click: editAvatar } }, glyph(`e:${avatar}`, 40)),
        h('button', { class: 'nickname', type: 'button', title: 'Nickname', disabled: !!S.readOnly, on: { click: editName } }, h('span', { text: nickname }))),
      h('div', { class: 'panel mine-stats' },
        h('div', { class: 'stat' }, h('span', { class: 'stat-label' }, h('span', { class: 'arrow expense-arrow', text: a.expense }), 'Expenses'), h('div', { class: 'stat-value', text: w.money(t.expense) })),
        h('div', { class: 'stat' }, h('span', { class: 'stat-label' }, h('span', { class: 'arrow income-arrow', text: a.income }), 'Income'), h('div', { class: 'stat-value', text: w.money(t.income) })),
        h('div', { class: 'stat' }, h('span', { class: 'stat-label', text: 'Records' }), h('div', { class: 'stat-value', text: String(records) })))),
    Object.entries(TILES).map(([title, tiles]) => h('section', { class: 'tile-section' }, h('h2', { class: 'section-title', text: title }),
      h('div', { class: 'panel tile-grid' }, tiles.map(([iconText, label, route]) => h('a', { class: 'mine-tile', href: `#/${route}`, 'data-route': route }, glyph(iconText, 40), h('span', { text: label })))))),
    h('div', { class: 'mine-foot muted', text: `Laptop page ${VERSION}` }))
}

export const routes = {
  mine: { nav: 'mine', title: 'Mine', view: mineView }
}
