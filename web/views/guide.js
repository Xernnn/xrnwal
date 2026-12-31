// The Guide, in Mine (the phone's ui/Guide.kt): chapters from the first bill to the deep end, each step
// with a picture and Try it, and every feature, one line each. Its text is guide.json, the phone's
// too, and these are the only pages that explain anything.
//
// A picture is one of the page's own views, or the editor, drawn from a made-up wallet
// (lib/guide-wallet.js) that stands in S only while the view builds its elements. They go into a
// shadow root of their own, so no other code finds them, and they are inert: nothing in one can be
// clicked, and no write can come of it.

import { editorPicture } from '../editor.js'
import { pageHead } from '../components.js'
import { onLaptop, searchGuide } from '../lib/guide.js'
import { COFFEE, EVERYDAY, guideDoc, SAM, SHARED, SPLIT, TO_SAVINGS } from '../lib/guide-wallet.js'
import { calendarMonth } from '../lib/periods.js'
import { pickPart, startSplit, typeSplit } from '../lib/splits.js'
import { INCOME, TRANSFER, Wallet } from '../lib/wallet.js'
import { selectable } from '../select.js'
import { go, local, openEditor, render, S, setLocal, today } from '../state.js'
import { glyph, h, icon } from '../ui.js'
import * as accounts from './accounts.js'
import * as analysis from './analysis.js'
import * as budget from './budget.js'
import * as calendar from './calendar.js'
import * as categories from './categories.js'
import * as checklists from './checklists.js'
import * as currencies from './currencies.js'
import * as data from './data.js'
import * as filter from './filter.js'
import * as holdings from './holdings.js'
import * as home from './home.js'
import * as ledgers from './ledgers.js'
import * as people from './people.js'
import * as recurring from './recurring.js'
import * as reminders from './reminders.js'
import * as reports from './reports.js'
import * as savings from './savings.js'
import * as settings from './settings.js'
import * as subscriptions from './subscriptions.js'
import * as tags from './tags.js'
import * as tax from './tax.js'
import * as templates from './templates.js'

const VIEWS = Object.assign({}, ...[accounts, analysis, budget, calendar, categories, checklists, currencies, data, filter, holdings, home, ledgers, people, recurring, reminders, reports, savings, settings, subscriptions, tags, tax, templates].map(m => m.routes))

// ---- the pictures -----------------------------------------------------------------------------

/** Page [route] as a window [width] wide shows it, cut at [height]; or the element with [part] in it alone. */
const page = (route, height, { width = 1000, part = null, args = [], settings: changed = {}, ui = null } = {}) => ({ width, height, part, changed, draw: () => {
  if (ui) S.ui = ui()
  return VIEWS[route].view(args)
} })
// The month of the bills written for the pictures, yesterday's: on the 1st, this one has next to nothing in it.
const lately = view => () => ({ [view]: { period: { kind: 'month', ym: calendarMonth(today() - 1) } } })
const editor = (options = () => ({})) => ({ width: 1010, height: 680, part: null, changed: {}, bare: true, draw: () => editorPicture(options()) })
const own = more => ({ fill: { accountId: EVERYDAY, ...more } })
const categoryNamed = name => S.wallet.categories.find(c => c.type === 0 && c.name === name).id
const row = id => `.bill-row[data-bill="${id}"]`

/** By the name guide.json gives each. */
export const PICTURES = {
  add: editor(() => own({})),
  typed: editor(() => ({ template: COFFEE })),
  income: editor(() => own({ type: INCOME })),
  templates: editor(() => own({})),
  sum: editor(() => ({ ...own({}), amount: '12.5+3' })),
  transfer: editor(() => ({ template: TO_SAVINGS })),
  split: editor(() => ({ ...own({}), split: typeSplit(pickPart(startSplit(categoryNamed('Food'), '84.2'), categoryNamed('Daily nes.')), '22') })),
  home: page('', 640),
  days: page('', 260, { part: '.day', width: 640 }),
  splitrow: page('', 112, { part: row(SPLIT), width: 640 }),
  sharedrow: page('', 92, { part: row(SHARED), width: 640, ui: lately('home') }),
  accounts: page('accounts', 640),
  account: page('accounts', 300, { args: ['2'] }),
  people: page('accounts', 205, { part: '[data-group=People]', width: 640 }),
  person: page('people', 330, { args: [String(SAM)] }),
  templatespage: page('templates', 220, { width: 760 }),
  tags: page('tags', 270, { width: 760 }),
  calendar: page('calendar', 680),
  filter: page('filter', 620),
  budget: page('budget', 380),
  rollover: page('budget', 420, { settings: { rollover: true } }),
  recurring: page('recurring', 340),
  upcoming: page('', 220, { part: '.upcoming', width: 640 }),
  savings: page('savings', 380),
  plan: page('savings', 520, { args: ['1'] }),
  subscriptions: page('subscriptions', 420),
  reminders: page('reminders', 200),
  checklists: page('checklists', 380),
  ranking: page('reports', 520, { part: '.report-card.ranking', width: 640 }),
  pace: page('reports', 325, { part: '[data-card="pace"]', width: 640 }),
  daily: page('reports', 395, { part: '[data-card="daily"]', width: 640 }),
  flow: page('reports', 335, { part: '[data-card="flow"]', width: 640 }),
  export: page('export', 520),
  holdings: page('holdings', 520),
  taxlabels: page('tax-labels', 340),
  taxpack: page('taxpack', 520),
  currencies: page('currencies', 480),
  exchange: page('exchange', 420),
  ledgers: page('ledgers', 400),
  categories: page('categories', 480),
  appearance: page('appearance', 460),
  month: page('start-of-month', 360),
  analysis: page('analysis', 620)
}

let sample = null

/** What [draw] makes with the made-up wallet standing in S, everything put back before anything else runs. */
function withSample(changed, draw) {
  const t = today()
  if (sample?.day !== t) sample = { day: t, doc: guideDoc(t) }
  const mine = { copy: S.copy, wallet: S.wallet, readOnly: S.readOnly, ui: S.ui }
  const own = S.wallet.settings
  // The owner's colours and separators; the rest is the made-up wallet's.
  const { rollover = false, ...more } = changed
  const look = Object.fromEntries(['accent', 'separators', 'decimals', 'expenseColor', 'incomeColor', 'expenseArrowColor', 'incomeArrowColor'].filter(k => own[k] !== undefined).map(k => [k, own[k]]))
  const from = new Date(Date.UTC(1970, 0, 1 + t))
  from.setUTCDate(1)
  from.setUTCMonth(from.getUTCMonth() - 2)
  const doc = { ...sample.doc, settings: JSON.stringify({ ...JSON.parse(sample.doc.settings), ...look, ...more, ...(rollover ? { rolloverFrom: from.toISOString().slice(0, 7) } : {}) }) }
  S.copy = { ...mine.copy, doc }
  S.wallet = new Wallet(doc)
  S.readOnly = null
  S.ui = {}
  try {
    return draw()
  } finally {
    Object.assign(S, mine)
    // A list drawn there holds bills nobody has: Ctrl+A mustn't pick them.
    selectable([])
  }
}

let sheets = null

/** The page's own styles, for the shadow roots. */
function styles() {
  sheets ??= [...document.styleSheets].map(from => {
    const sheet = new CSSStyleSheet()
    sheet.replaceSync([...from.cssRules].filter(r => !(r instanceof CSSImportRule || r instanceof CSSFontFaceRule)).map(r => r.cssText).join('\n'))
    return sheet
  })
  return sheets
}

/** Picture [name], as wide as its place: null when it can't be drawn. */
export function picture(name) {
  const p = PICTURES[name]
  let el
  try {
    el = withSample(p.changed, () => {
      const all = p.draw()
      return p.part ? all.querySelector(p.part) : all
    })
  } catch (err) {
    console.error(err)
    return null
  }
  if (!el) return null
  const host = h('div', { class: 'guide-picture', 'data-picture': name, 'aria-hidden': 'true', style: { 'aspect-ratio': `${p.width} / ${p.height}` } })
  host.inert = true
  const inner = h('div', { class: `guide-inner${p.bare ? ' bare' : ''}${p.part ? ' part' : ''}`, style: { width: `${p.width}px`, height: `${p.height}px` } }, el)
  const root = host.attachShadow({ mode: 'open' })
  root.adoptedStyleSheets = styles()
  root.append(inner)
  new ResizeObserver(() => inner.style.setProperty('zoom', String(host.clientWidth / p.width || 1))).observe(host)
  return host
}

// ---- the pages --------------------------------------------------------------------------------

let guide = null
let asked = false

function load() {
  if (asked) return
  asked = true
  fetch(new URL('../guide.json', import.meta.url)).then(r => {
    if (!r.ok) throw new Error(`guide.json: ${r.status}`)
    return r.json()
  }).then(g => {
    guide = onLaptop(g)
    if (location.hash.startsWith('#/guide')) render()
  }).catch(() => {
    // Asked again when the page is next opened.
    asked = false
  })
}

const finished = () => new Set(local('guideDone', []))

/** Opens what a step or a feature is about: a page, or the editor. */
function openLink(link) {
  if (link === 'add') openEditor()
  else if (link === 'add:transfer') openEditor(null, { fill: { type: TRANSFER } })
  else go(`#/${link}`)
}

let search = ''

function found() {
  const g = searchGuide(guide, search)
  const done = finished()
  const levels = [...new Set(g.chapters.map(c => c.level))]
  if (!g.chapters.length && !g.features.length) return [h('div', { class: 'panel empty', text: 'Nothing found' })]
  return [
    h('div', { class: 'guide-levels' }, levels.map(level => h('section', {},
      h('h2', { class: 'section-title', text: level }),
      h('div', { class: 'panel guide-list' }, g.chapters.filter(c => c.level === level).map(c =>
        h('a', { class: 'guide-chapter', href: `#/guide/${c.id}`, 'data-chapter': c.id }, glyph(c.icon, 28), h('span', { text: c.title }), done.has(c.id) ? h('span', { class: 'guide-done', title: 'Read', 'aria-label': 'Read' }, icon('check', 'icon small')) : null)))))),
    g.features.length ? h('h2', { class: 'guide-all', text: 'Everything it can do' }) : null,
    h('div', { class: 'guide-levels' }, g.features.map(group => h('section', {},
      h('h3', { class: 'section-title', text: group.title }),
      h('div', { class: 'panel guide-list' }, group.items.map(i => h('button', { class: 'guide-feature', type: 'button', on: { click: () => openLink(i.link) } }, h('span', { text: i.title }), icon('next', 'icon small')))))))
  ].filter(Boolean)
}

function listView() {
  const body = h('div', { class: 'guide-body' }, found())
  const input = h('input', { class: 'field-input guide-search', type: 'search', placeholder: 'Search', 'aria-label': 'Search the Guide', value: search, 'data-focus': 'guide-search', on: { input: ev => {
    search = ev.target.value
    body.replaceChildren(...found())
  } } })
  return h('div', { class: 'guide' }, pageHead({ title: 'Guide', back: '#/mine' }), input, body)
}

function chapterView(at) {
  const chapter = guide.chapters[at]
  const next = guide.chapters[at + 1] ?? null
  return h('div', { class: 'guide' },
    pageHead({ title: chapter.title, back: '#/guide' }),
    chapter.steps.map(s => h('section', { class: 'guide-step' },
      h('div', { class: 'guide-words' },
        h('h2', { text: s.title }),
        h('p', { text: s.words }),
        s.link === null ? null : h('button', { class: 'pill guide-try', type: 'button', text: 'Try it', on: { click: () => openLink(s.link) } })),
      (s.pic && picture(s.pic)) || h('div', { class: 'guide-icon' }, glyph(s.icon ?? chapter.icon, 84)))),
    h('div', { class: 'guide-foot' }, h('button', { class: 'solid', type: 'button', text: next ? `Next: ${next.title}` : 'Done', on: { click: () => {
      setLocal('guideDone', [...finished().add(chapter.id)])
      go(next ? `#/guide/${next.id}` : '#/guide')
    } } })))
}

function guideView(args) {
  if (!guide) {
    load()
    return h('div', { class: 'guide' }, pageHead({ title: 'Guide', back: '#/mine' }))
  }
  const at = guide.chapters.findIndex(c => c.id === args[0])
  return at < 0 ? listView() : chapterView(at)
}

export const routes = {
  guide: { nav: 'mine', title: 'Guide', view: guideView }
}
