// Settings, currencies and rates, reminders, the profile, imports and earlier copies, as the phone's
// Repository and pages save them. See lib/edits.js for how a handler works.

import { addProblems, EditProblem, putSettings, registerEdit } from '../edits.js'
import { parseMonth } from '../periods.js'

/**
 * The synced settings the page may change, each with what it must be (Settings.problem). The app
 * lock and how a phone looks at the wallet (its ledger, the eye, the trend, its last account) never
 * travel; the base currency changes only with every rate and budget (its own edit); homeLedger is the
 * phone's to say.
 */
const bool = v => typeof v === 'boolean'
const int = (lo, hi) => v => Number.isInteger(v) && v >= lo && v <= hi
const colour = v => Number.isInteger(v) && v >= 0 && v <= 0xffffffff
export const SETTING_RULES = {
  nickname: v => typeof v === 'string' && v.trim().length > 0 && v.length <= 60,
  avatar: v => typeof v === 'string' && v.length > 0 && v.length <= 16,
  themeMode: int(0, 2),
  accent: int(0, 4),
  budgetEnabled: bool,
  showTagsOnCard: bool,
  checklistOnHome: bool,
  startDay: int(1, 31),
  weekendRule: int(0, 2),
  belonging: int(0, 1),
  carryover: bool,
  showBaseSymbol: bool,
  separators: int(0, 2),
  decimals: int(0, 2),
  firstDayOfWeek: int(1, 7),
  cardStyle: int(1, 4),
  noteSuggestions: bool,
  showAccountOnCard: bool,
  expenseColor: colour,
  incomeColor: colour,
  expenseArrowColor: colour,
  incomeArrowColor: colour,
  arrowsReversed: bool,
  includeFuture: bool,
  welcomeSeen: bool,
  // "2026-12", or undefined to take it out (rollover off).
  rolloverFrom: v => v === undefined || parseMonth(v) !== null
}

addProblems({ setting: "That setting can't be changed here" })

/** {kind: 'settings', changed: {key: value}}: the settings named, nothing else. */
registerEdit('settings', (doc, edit) => {
  const changed = { ...edit.changed }
  for (const [k, v] of Object.entries(changed)) {
    const ok = SETTING_RULES[k]
    if (!ok || !ok(v)) throw new EditProblem('setting', k)
    if (k === 'nickname') changed[k] = v.trim()
  }
  putSettings(doc, changed)
})
