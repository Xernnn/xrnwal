// Tags (ui/Manage.kt's TagsScreen and TagEditor): Show on bill card, every tag in its colour with the
// bills it is on, dragged into another order, and the editor: a name and one of twelve colours.

import { colourGrid, confirmDialog, emptyNote, listRow, pageHead, sheet, toggle } from '../components.js'
import { billCount, tagBills } from '../lib/manage.js'
import { TAG_COLORS } from '../lib/seed.js'
import { argb } from '../lib/wallet.js'
import { S, write } from '../state.js'
import { h, icon } from '../ui.js'
import { grip, isNew, pageKeys, saveOrder, sortable, withMenu } from './manage-kit.js'

export const tagChip = (name, color, cls = '') => h('span', { class: `tag-chip ${cls}`, text: name, style: { color: argb(color), background: argb(color, 0.22) } })

function tagMenu(t) {
  return [
    { label: 'Edit', icon: 'edit', run: () => tagSheet(t) },
    null,
    { label: 'Delete', icon: 'trash', danger: true, run: () => deleteTag(t) }
  ]
}

function tagsView() {
  const w = S.wallet
  const list = h('div', { class: 'tag-grid' }, w.tags.map(t => withMenu(h('button', {
    class: 'panel tag-item',
    type: 'button',
    'data-id': String(t.id),
    'data-tag': String(t.id),
    'data-focus': `tag-${t.id}`,
    on: { click: () => tagSheet(t) }
  }, grip(), tagChip(t.name, t.color, 'big'), h('span', { class: 'tag-count muted', text: billCount(tagBills(w, t.id)) })), () => tagMenu(t))))
  sortable(list, { items: '.tag-item', onMove: ids => saveOrder('tag.reorder', ids) })
  const page = h('div', { class: 'manage-tags' },
    pageHead({ title: 'Tags', back: '#/mine', actions: S.readOnly ? [] : [h('button', { class: 'icon-button', type: 'button', 'aria-label': 'New tag', title: 'New tag (N)', on: { click: () => tagSheet(null) } }, icon('plus'))] }),
    h('div', { class: 'panel list switch-list' },
      listRow({ title: 'Show on bill card', end: toggle(w.settings.showTagsOnCard, on => write({ kind: 'settings', changed: { showTagsOnCard: on } }), 'Show on bill card') })),
    w.tags.length ? list : emptyNote('No tags yet'))
  return pageKeys(page, (ev, typing) => {
    if (!isNew(ev, typing) || S.readOnly) return false
    tagSheet(null)
    return true
  })
}

/** TagEditor: the name, the twelve colours, Save once it has a name, and Delete. */
export function tagSheet(tag) {
  if (S.readOnly) return
  let color = tag?.color ?? TAG_COLORS[0]
  const name = h('input', { class: 'field-input', type: 'text', value: tag?.name ?? '', placeholder: 'Tag name', 'aria-label': 'Tag name', maxlength: '30', on: { input: () => draw() } })
  const preview = h('div', { class: 'tag-preview' })
  const swatches = h('div', { class: 'tag-swatches' })
  const s = sheet({ title: tag ? 'Edit tag' : 'New tag', size: 'small', className: 'tag-sheet', body: [name, swatches, preview] })
  function draw() {
    const text = name.value.trim()
    preview.replaceChildren(tagChip(text || 'Tag name', color, `big${text ? '' : ' faint'}`))
    swatches.replaceChildren(colourGrid(TAG_COLORS, color, c => { color = c; draw() }, { label: 'Colour' }))
    s.setActions([
      tag ? { label: 'Delete', danger: true, run: () => deleteTag(tag, s) } : null,
      { label: 'Cancel', run: () => s.close() },
      { label: 'Save', primary: true, disabled: !text, run: () => save() }
    ])
  }
  async function save() {
    if (!name.value.trim()) return
    if ((await write({ kind: 'tag.save', id: tag?.id ?? null, name: name.value, color })) !== null) s.close()
  }
  draw()
}

async function deleteTag(tag, editor = null) {
  const n = tagBills(S.wallet, tag.id)
  const ok = await confirmDialog({ title: `Delete ${tag.name}?`, text: `It comes off ${billCount(n)}. This cannot be undone.` })
  if (!ok) return
  editor?.close()
  await write({ kind: 'tag.delete', id: tag.id })
}

export const routes = {
  tags: { nav: 'mine', title: 'Tags', view: tagsView }
}
