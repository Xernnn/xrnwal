// The phone's fixed lists (data/Seed.kt, ui/Art.kt): the icons its pickers offer, account types,
// tag colours, ledger covers, avatars and the categories a new wallet starts with.

import { CREDIT, EXPENSE, INCOME, SAVINGS } from './wallet.js'

/** The subjects every icon picker offers, in the phone's order. */
export const OFFERED_ICONS = [
  '🍗', '🍔', '🍕', '🍜', '🍣', '🍱', '🥗',
  '🥕', '🍬', '🍰', '🍺', '☕', '🧃', '🥤', '🍷',
  '🏠', '🛋', '🧺', '🧴', '🧹', '🔌', '💡', '🔧',
  '🛒', '🧾', '🪴', '🐾', '👶', '🧸', '🚿', '🛏',
  '🚌', '🚇', '🚕', '🚗', '⛽', '✈', '🚲', '🛵',
  '🏨', '🗺', '🧳', '🚢', '🏖', '⛰', '🎫', '🅿',
  '💊', '🏋', '🎓', '📚', '✏', '💈', '👕', '👟',
  '👜', '💄', '🎁', '🎬', '🎮', '🎵', '📷', '🎨',
  '💰', '👛', '💳', '🏦', '🪙', '📈', '🐖',
  '🏆', '🧧', '🤝', '🍀', '🔥', '💎', '🧰', '📦',
  '⭐', '💵', '📉', '🏪'
]

export const isEmojiIcon = icon => String(icon ?? '').startsWith('e:')

/** True when both name the same icon, whichever way their emoji were typed. */
export const sameIcon = (a, b) => String(a ?? '').replace(/\uFE0F/g, '') === String(b ?? '').replace(/\uFE0F/g, '')

export const TAG_COLORS = [
  0xffffb300, 0xffff7043, 0xffef5350, 0xffec407a, 0xffab47bc, 0xff7e57c2,
  0xff5c6bc0, 0xff42a5f5, 0xff26a69a, 0xff66bb6a, 0xff9ccc65, 0xff8d6e63
]

/** Each ledger cover: its icon and the colour behind it. */
export const LEDGER_COVER_COLORS = [0xffe0bc9c, 0xff9fcbff, 0xffa8d8a0, 0xfff6b8c8, 0xff7fd3d8, 0xff8d86c9]

export const AVATARS = '🦊 🐻 🐼 🐨 🐯 🦁 🐸 🐵 🐧 🐢 🦉 🐙 🍎 🍑 🍋 🌵'.split(' ')

/** The account types Create account offers: name, kind, icon, colour, and whether its name is typed. */
export const ACCOUNT_PRESETS = [
  { name: 'PayPal', kind: SAVINGS, icon: '🅿️', color: 0xff1f3a93 },
  { name: 'Google Wallet', kind: SAVINGS, icon: '👛', color: 0xff34a853 },
  { name: 'Amazon Pay', kind: SAVINGS, icon: '📦', color: 0xff232f3e },
  { name: 'Cash', kind: SAVINGS, icon: '💵', color: 0xff4caf50 },
  { name: 'Apple Card', kind: SAVINGS, icon: '🍎', color: 0xff8e8e93 },
  { name: 'Bank Card', kind: SAVINGS, icon: '💳', color: 0xff7c83fd, custom: true },
  { name: 'Other', kind: SAVINGS, icon: '🪙', color: 0xffffc107, custom: true },
  { name: 'Apple Card', kind: CREDIT, icon: '🍎', color: 0xff8e8e93 },
  { name: 'Debt', kind: CREDIT, icon: '📉', color: 0xffff9800 },
  { name: 'Credit Card', kind: CREDIT, icon: '💳', color: 0xff7c83fd, custom: true },
  { name: 'Other', kind: CREDIT, icon: '🪙', color: 0xff8bc34a, custom: true }
]

export const EXPENSE_CATEGORIES = [
  ['Food', '🍗'], ['Membership', '🎫'], ['Trans', '🚌'], ['Daily nes.', '🧴'],
  ['Snacks', '🍬'], ['Gaming', '🎮'], ['Digital', '📷'], ['Drink', '🍺'],
  ['Fun', '🎬'], ['Service', '💎'], ['Education', '🎓'], ['Rent', '🏠'],
  ['Health', '💊'], ['Appliances', '🧺'], ['Fitness', '🏋️'], ['Clothing', '👕'],
  ['Stationery', '✏️'], ['Gift', '🎁'], ['Secret', '🧰'], ['Lending', '🤝']
]

export const INCOME_CATEGORIES = [
  ['Received', '🥕'], ['Fun', '🔥'], ['Salary', '👛'], ['Side job', '🏪'],
  ['Investment', '🐖'], ['Bonus', '🏆'], ['Dividend', '🪙'], ['Rent', '🏠'],
  ['Gift', '🧧'], ['Borrowing', '🤝'], ['Receipt', '🧾'], ['Windfall', '🍀']
]

/** The best icon for a category name met during an import, else a star. */
export function iconFor(name, type) {
  const list = type === INCOME ? [...INCOME_CATEGORIES, ...EXPENSE_CATEGORIES] : [...EXPENSE_CATEGORIES, ...INCOME_CATEGORIES]
  return list.find(([n]) => n.toLowerCase() === String(name).toLowerCase())?.[1] ?? '⭐'
}

export { EXPENSE, INCOME }
