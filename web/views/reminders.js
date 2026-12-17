// Reminders (ui/Assist.kt's RemindersScreen and ReminderEditScreen): each reminder's name, time,
// repeat and words, switched on or off; they ring on the phone. On a wide window the list and the
// reminder being edited sit side by side (#/reminders/<id>, #/reminders/new). Beyond the phone, the
// weekday or day of the month a reminder comes on can be picked; the phone takes it from the day
// it counts from, which is what the pick sets.

import { chooseDialog, menu, segmented, toggle } from '../components.js'
import { isoDay, timeText, weekday, ymd } from '../lib/periods.js'
import { PRESETS, REPEATS, reminderDay, reminderStart, WEEKDAY_LONG } from '../lib/settings.js'
import { go, readOnlyNow, render, S, today, uiOf, write } from '../state.js'
import { h, icon, toast } from '../ui.js'
import { onMenu, settingsPage, sideCard } from './settings.js'

const NEW = { name: '', minuteOfDay: 1200, repeat: 0, title: PRESETS[0][0], body: PRESETS[0][1] }

const timeValue = minute => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`

/** What the editor holds: the reminder as stored, or a new one, until saved or let go. */
function draftFor(state, key, existing) {
  if (state.key !== key) {
    state.key = key
    state.draft = existing
      ? { name: existing.name, minuteOfDay: existing.minuteOfDay ?? 1200, repeat: existing.repeat ?? 0, title: existing.title ?? '', body: existing.body ?? '', start: existing.startEpochDay ?? today(), picked: false }
      : { ...NEW, start: today(), picked: false }
    state.problem = null
  }
  return state.draft
}

/** The day the draft counts from: the one picked, the one it had when its repeat is unchanged, else today. */
function draftStart(d, existing) {
  if (d.picked) return d.start
  if (existing && (existing.repeat ?? 0) === d.repeat) return existing.startEpochDay ?? today()
  return today()
}

async function save(existing) {
  const state = uiOf('reminders')
  const d = state.draft
  if (!d.name.trim()) {
    state.problem = 'Please enter a name'
    render()
    document.querySelector('[data-focus="reminder-name"]')?.focus()
    return
  }
  const edit = { kind: 'reminder.save', name: d.name.trim(), minuteOfDay: d.minuteOfDay, repeat: d.repeat, title: d.title, body: d.body, today: today() }
  if (existing) edit.id = existing.id
  if (d.picked) edit.startEpochDay = d.start
  const id = await write(edit, { quiet: true })
  if (id !== null) {
    state.key = null
    go('#/reminders')
  }
}

/** Gone at once, as the phone's delete is, with Undo making it again as it was. */
async function remove(r) {
  if (readOnlyNow()) return
  if (await write({ kind: 'reminder.delete', id: r.id }, { quiet: true })) {
    uiOf('reminders').key = null
    go('#/reminders')
    toast(`${r.name} deleted`, {
      label: 'Undo',
      run: () => write({ kind: 'reminder.save', name: r.name, minuteOfDay: r.minuteOfDay, repeat: r.repeat, title: r.title, body: r.body, enabled: r.enabled, startEpochDay: r.startEpochDay, today: today() })
    })
  }
}

const setOn = (r, on) => write({ kind: 'reminder.save', id: r.id, enabled: on, today: today() })

function reminderMenu(r, at) {
  menu(at, [
    { label: 'Edit', icon: 'edit', run: () => go(`#/reminders/${r.id}`) },
    { label: r.enabled ? 'Turn off' : 'Turn on', icon: 'bell', run: () => setOn(r, !r.enabled) },
    null,
    { label: 'Delete', icon: 'trash', danger: true, run: () => remove(r) }
  ])
}

function reminderRow(r, chosen) {
  const row = h('div', { class: `list-row reminder-row${chosen ? ' on' : ''}${r.enabled ? '' : ' off'}`, 'data-reminder': String(r.id) },
    h('a', { class: 'reminder-main', href: `#/reminders/${r.id}`, 'data-focus': `reminder-${r.id}` },
      h('span', { class: 'reminder-time', text: timeText(r.minuteOfDay ?? 1200) }),
      h('span', { class: 'row-text' }, h('span', { class: 'row-label', text: r.name }), h('span', { class: 'row-sub', text: [REPEATS[r.repeat ?? 0], reminderDay(r)].filter(Boolean).join('  ·  ') }))),
    toggle(!!r.enabled, on => { if (!readOnlyNow()) setOn(r, on) }, r.name))
  return onMenu(row, at => reminderMenu(r, at))
}

/** The day picker beside Repeat: a weekday for a weekly reminder, a day of the month for a monthly one. */
function dayPick(d, existing) {
  const start = draftStart(d, existing)
  if (d.repeat === 1) {
    return segmented(WEEKDAY_LONG.map((name, i) => [i + 1, name.slice(0, 3)]), weekday(start), pick => {
      d.start = reminderStart(1, pick, today())
      d.picked = true
      render()
    }, { label: 'Day', className: 'weekday-pick' })
  }
  if (d.repeat === 2) {
    const dom = ymd(start).d
    return h('button', {
      class: 'pill day-pill',
      type: 'button',
      'data-focus': 'reminder-dom',
      text: String(dom),
      on: {
        click: async () => {
          const pick = await chooseDialog({ title: 'Day', selected: dom, options: Array.from({ length: 31 }, (_, i) => ({ value: i + 1, label: String(i + 1) })) })
          if (pick === undefined) return
          d.start = reminderStart(2, pick, today())
          d.picked = true
          render()
        }
      }
    })
  }
  return null
}

function editor(existing) {
  const state = uiOf('reminders')
  const d = draftFor(state, existing ? `id:${existing.id}` : 'new', existing)
  const keys = ev => {
    if (ev.key === 'Enter' && !ev.isComposing && ev.target.tagName === 'INPUT') {
      ev.preventDefault()
      save(existing)
    } else if (ev.key === 'Escape') {
      ev.preventDefault()
      ev.stopPropagation()
      state.key = null
      go('#/reminders')
    }
  }
  const text = (key, label, max) => h('label', { class: 'field' }, h('span', { class: 'field-label', text: label }),
    h('input', { class: 'field-input', type: 'text', value: d[key], maxlength: String(max), 'aria-label': label, 'data-focus': `reminder-${key}`, on: {
      input: ev => {
        d[key] = ev.target.value
        if (key === 'title' || key === 'body') document.querySelector(`.notice-${key}`)?.replaceChildren(ev.target.value || ' ')
      }
    } }))
  const start = draftStart(d, existing)
  const form = h('div', { class: 'reminder-form', on: { keydown: keys } },
    text('name', 'Name', 40),
    state.problem ? h('div', { class: 'field-problem', role: 'alert', text: state.problem }) : null,
    h('div', { class: 'form-line' },
      h('label', { class: 'field time-field' }, h('span', { class: 'field-label', text: 'Time' }),
        h('input', { class: 'field-input', type: 'time', value: timeValue(d.minuteOfDay), required: true, 'aria-label': 'Time', 'data-focus': 'reminder-time', on: {
          change: ev => {
            const [hh, mm] = ev.target.value.split(':').map(Number)
            if (Number.isInteger(hh) && Number.isInteger(mm)) {
              d.minuteOfDay = hh * 60 + mm
              document.querySelector('.notice-time')?.replaceChildren(timeText(d.minuteOfDay))
            }
          }
        } })),
      h('div', { class: 'field' }, h('span', { class: 'field-label', text: 'Repeat' }),
        segmented(REPEATS.map((label, i) => [i, label]), d.repeat, v => { d.repeat = v; d.picked = false; render() }, { label: 'Repeat' }))),
    d.repeat ? h('div', { class: 'field' }, h('span', { class: 'field-label', text: 'Day' }), h('div', { class: 'day-line' }, dayPick(d, existing), h('span', { class: 'muted small', title: isoDay(start), text: reminderDay({ repeat: d.repeat, startEpochDay: start }) }))) : null,
    h('div', { class: 'field' }, h('span', { class: 'field-label', text: 'Notification content' }),
      h('div', { class: 'preset-line' }, PRESETS.map(([title, body]) => h('button', {
        class: `pill${d.title === title && d.body === body ? ' on' : ''}`,
        type: 'button',
        text: title,
        on: { click: () => { d.title = title; d.body = body; render() } }
      })))),
    text('title', 'Title', 80),
    text('body', 'Body', 120),
    h('div', { class: 'notice-preview', 'aria-hidden': 'true' },
      h('span', { class: 'notice-icon' }, icon('wallet', 'icon small')),
      h('span', { class: 'notice-text' }, h('span', { class: 'notice-title', text: d.title || ' ' }), h('span', { class: 'notice-body', text: d.body || ' ' })),
      h('span', { class: 'notice-time muted small', text: timeText(d.minuteOfDay) })),
    h('div', { class: 'form-actions' },
      existing ? h('button', { class: 'text-button danger-text', type: 'button', text: 'Delete', on: { click: () => remove(existing) } }) : null,
      h('span', { class: 'topbar-gap' }),
      h('a', { class: 'text-button', href: '#/reminders', text: 'Cancel', on: { click: () => { state.key = null } } }),
      h('button', { class: 'solid', type: 'button', text: 'Save', disabled: !!S.readOnly, 'data-save': '', on: { click: () => save(existing) } })))
  return sideCard(existing ? 'Edit reminder' : 'New reminder', form)
}

function remindersView(args) {
  const w = S.wallet
  const list = w.reminders
  const id = args[0] === 'new' ? 'new' : args[0] ? Number(args[0]) : null
  const existing = typeof id === 'number' ? list.find(r => r.id === id) ?? null : null
  const editing = id === 'new' || existing
  if (!editing) uiOf('reminders').key = null
  const main = list.length
    ? h('div', { class: 'panel list reminder-list' }, list.map(r => reminderRow(r, existing?.id === r.id)))
    : h('div', { class: 'panel empty', text: 'No reminders yet' })
  return settingsPage('reminders', {
    title: 'Reminders',
    back: '#/mine',
    actions: [h('a', { class: 'icon-button', href: '#/reminders/new', 'aria-label': 'New reminder', title: 'New reminder', 'data-add': '' }, icon('plus'))]
  }, main, editing ? editor(existing) : null)
}

export const routes = {
  'reminders': { nav: 'mine', title: 'Reminders', view: remindersView }
}
