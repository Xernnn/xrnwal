// Accounts and balance corrections, ledgers, categories, tags and checklists, as the phone's
// Repository and pages save them. See lib/edits.js for how a handler works.

import { insert, nameOf, registerEdit, remove, rowOf, rows } from '../edits.js'

// ---- tags (ui/Manage.kt's TagsScreen and TagEditor, Repository.deleteTag) ----

/**
 * {kind: 'tag.save', id?, name, color}: a tag made (id absent, placed after the others as the
 * phone's `sort = s.tags.size`) or renamed and recoloured. The bill editor makes one this way too.
 */
registerEdit('tag.save', (doc, edit) => {
  const name = nameOf(edit.name)
  const tags = rows(doc, 'tags')
  if (edit.id === undefined || edit.id === null) return insert(doc, 'tags', { name, color: edit.color, sort: tags.length })
  const tag = rowOf(tags, edit.id)
  tag.name = name
  tag.color = edit.color
  return tag.id
})

/** {kind: 'tag.delete', id}: the tag and its links to bills; the bills stay. */
registerEdit('tag.delete', (doc, edit) => {
  remove(doc, 'tags', edit.id)
  doc.billTags = rows(doc, 'billTags').filter(t => t.tagId !== edit.id)
  return edit.id
})
