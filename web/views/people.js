// People (docs/next.md part 3): a person's page, from their row on Accounts. Their balance, what
// they owe you or you owe them; everything between you, each bill with what it did to that balance;
// Settle, which opens the editor on the transfer that evens it; and Rename, Archive and Delete.
// Add person and the person's menu are here too, for the Accounts page.

import { confirmDialog, emptyNote, listRow, pageHead, promptDialog } from '../components.js'
import { openEditor } from '../editor.js'
import { dayHeader } from '../lib/periods.js'
import { owesLabel, settleFill } from '../lib/splits.js'
import { billDay } from '../lib/wallet.js'
import { accountBubble, billRow, lazyDays } from '../rows.js'
import { billStart, go, S, shown, today, write } from '../state.js'
import { h, icon, toast } from '../ui.js'
import { moreButton, pageKeys, withMenu } from './manage-kit.js'

/** Add person: a name, then their page. */
export async function addPerson() {
  if (S.readOnly) return
  const name = await promptDialog({ title: 'Add person', placeholder: 'Name', confirm: 'Add' })
  if (name === null) return
  const id = await write({ kind: 'person.save', name }, { quiet: true })
  if (id !== null) go(`#/people/${id}`)
}

async function rename(p) {
  const name = await promptDialog({ title: 'Rename', value: p.name.trim(), placeholder: 'Name', confirm: 'Save' })
  if (name !== null && name !== p.name.trim()) await write({ kind: 'person.save', id: p.id, name })
}

async function deletePerson(p) {
  const ok = await confirmDialog({ title: `Delete ${p.name.trim()}?`, text: 'Their bills stay, but no longer with them. This cannot be undone.' })
  if (!ok) return
  if ((await write({ kind: 'person.delete', id: p.id }, { quiet: true })) === null) return
  toast('Person deleted')
  go('#/accounts')
}

/** Settle: the editor on the transfer that brings the balance to 0, with your usual account. */
export function settle(p) {
  const fill = settleFill(S.wallet, p, billStart().accountId)
  if (fill) openEditor(null, { fill })
}

/** A person's menu, on their row and their page. */
export function personMenu(p, { onPage = false } = {}) {
  const settled = S.wallet.balance(p) === 0
  return [
    ...(onPage ? [] : [{ label: 'Open', icon: 'next', run: () => go(`#/people/${p.id}`) }]),
    ...(settled ? [] : [{ label: 'Settle', icon: 'check', run: () => settle(p) }]),
    { label: 'Rename', icon: 'edit', run: () => rename(p) },
    { label: p.archived ? 'Unarchive' : 'Archive', icon: 'archive', run: () => write({ kind: 'person.archive', id: p.id, archived: !p.archived }) },
    null,
    { label: 'Delete', icon: 'trash', danger: true, run: () => deletePerson(p) }
  ]
}

/** A person's balance as their row and page show it: the amount owed either way, and which way. */
export function owedFigure(p) {
  const w = S.wallet
  const cents = w.balance(p)
  return { cents, label: owesLabel(cents), amount: shown(w.money(Math.abs(cents), p.currency)), tone: cents > 0 ? 'income' : cents < 0 ? 'expense' : 'muted' }
}

// ---- a person's page --------------------------------------------------------------------------

function personView(id) {
  const w = S.wallet
  const p = w.personById.get(id)
  if (!p) return h('div', { class: 'account person' }, pageHead({ title: 'Person', back: '#/accounts' }), emptyNote('This person no longer exists'))
  const owed = owedFigure(p)
  const days = new Map()
  for (const b of w.billsWith(p)) {
    const d = billDay(b)
    if (!days.has(d)) days.set(d, [])
    days.get(d).push(b)
  }
  const card = withMenu(h('div', { class: 'panel account-card person-card', tabindex: '-1' },
    h('div', { class: 'account-ticket' }, accountBubble(p, 56),
      h('div', { class: 'account-head-text' },
        h('div', { class: 'account-title', text: p.name.trim() }),
        p.archived ? h('div', { class: 'info-chips' }, h('span', { class: 'info-chip', text: 'Archived' })) : null)),
    h('div', { class: 'person-owed', 'data-owed': String(owed.cents) },
      h('span', { class: 'muted', text: owed.label }),
      owed.cents !== 0 ? h('span', { class: `person-owed-amount ${owed.tone}`, text: owed.amount }) : null),
    p.currency !== w.base && owed.cents !== 0 ? h('div', { class: 'list' }, listRow({ title: `In ${w.base}`, value: shown(w.money(Math.abs(w.balanceInBase(p)))) })) : null,
    S.readOnly || owed.cents === 0 ? null : h('div', { class: 'person-actions' },
      h('button', { class: 'solid settle-button', type: 'button', text: 'Settle', 'data-focus': 'person-settle', on: { click: () => settle(p) } }))),
  () => personMenu(p, { onPage: true }))
  const history = days.size
    ? lazyDays([...days].sort((a, b) => b[0] - a[0]).map(([day, bills]) => () => dayCard(day, bills, p)))
    : [emptyNote('Nothing between you yet')]
  const page = h('div', { class: 'account person' },
    pageHead({
      title: p.name.trim(),
      back: '#/accounts',
      actions: S.readOnly ? [] : [
        h('button', { class: 'icon-button', type: 'button', 'aria-label': 'Rename', title: 'Rename (E)', on: { click: () => rename(p) } }, icon('edit')),
        moreButton(() => personMenu(p, { onPage: true }))
      ]
    }),
    h('div', { class: 'split' }, h('aside', { class: 'split-side' }, card), h('div', { class: 'split-main account-history' }, history)))
  return pageKeys(page, (ev, typing) => {
    if (typing || ev.ctrlKey || ev.metaKey || ev.altKey || S.readOnly || (ev.key !== 'e' && ev.key !== 'E')) return false
    rename(p)
    return true
  })
}

/** A day between you: its bills by time, each with what it did to the balance, and the day's together. */
function dayCard(day, bills, p) {
  const w = S.wallet
  const list = [...bills].sort((x, y) => y.atMillis - x.atMillis || y.id - x.id)
  const net = list.reduce((s, b) => s + w.personEffect(b, p), 0)
  return h('section', { class: 'day', 'data-day': String(day) },
    h('div', { class: 'day-head' }, h('span', { class: 'day-name', text: (day === today() ? 'Today ' : '') + dayHeader(day) }),
      h('span', { class: `day-total ${net < 0 ? 'expense' : 'income'}`, text: shown(w.signed(net, p.currency)) })),
    h('div', { class: 'panel rows' }, list.map(b => billRow(b, { account: p }))))
}

export const routes = {
  people: {
    nav: 'accounts',
    title: 'Person',
    view: args => personView(Number(args[0]))
  }
}
