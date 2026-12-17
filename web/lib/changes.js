// Sync by changes (docs/feature-spec.md, "Sending changes"): what an edit changed in the copy, as the
// changes POST /changes takes, and the server's changes applied to the copy, as GET /changes and the
// answer to a POST give them. The page keeps the whole copy as the server keeps it; these two turn a
// copy into changes and changes into a copy, by the server's own rules (server/xrnwal-sync.py: diff,
// merge, ROW_KEYS, sort_key), so the page's copy stays the server's, row for row.

/** The fields that name a row, per table; any other table's by `id` (the server's ROW_KEYS). */
export const ROW_KEYS = {
  rates: ['code'],
  billTags: ['billId', 'tagId'],
  billParts: ['billId', 'categoryId'],
  billShares: ['billId', 'accountId'],
  valuations: ['holdingId', 'epochDay'],
  prices: ['symbol', 'epochDay']
}

/** Keys of a copy that hold no rows (the server's NOT_TABLES). */
export const NOT_TABLES = ['settings', 'version', 'photos']

export const keyFields = table => ROW_KEYS[table] ?? ['id']

/** A value a key can hold: a whole number or a string (never true or false). */
const isKeyValue = v => typeof v === 'string' || Number.isSafeInteger(v)

/** The values naming [row] of [table], in its key's order, or null when it has none. */
export function keyOfRow(table, row) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return null
  const values = keyFields(table).map(f => row[f])
  return values.every(isKeyValue) ? values : null
}

/** A change's `id` as its key's values, or null: bare for a one-field key, an object of the fields for two. */
export function keyOfId(table, id) {
  const fields = keyFields(table)
  let values
  if (id && typeof id === 'object' && !Array.isArray(id)) {
    const names = Object.keys(id)
    if (names.length !== fields.length || !fields.every(f => names.includes(f))) return null
    values = fields.map(f => id[f])
  } else if (fields.length === 1) {
    values = [id]
  } else {
    return null
  }
  return values.every(isKeyValue) ? values : null
}

/** The `id` a change names a row by, from its key's values. */
export function idOfKey(table, key) {
  const fields = keyFields(table)
  return fields.length === 1 ? key[0] : Object.fromEntries(fields.map((f, i) => [f, key[i]]))
}

const keyText = key => JSON.stringify(key)

/** Rows in the order the phone writes them, by key: numbers as numbers, before strings (sort_key). */
export function compareKeys(a, b) {
  for (let i = 0; i < a.length; i++) {
    const x = a[i]
    const y = b[i]
    const sx = typeof x === 'string'
    const sy = typeof y === 'string'
    if (sx !== sy) return sx ? 1 : -1
    if (x < y) return -1
    if (x > y) return 1
  }
  return 0
}

/** Whether two JSON values are the same (the server's same()): true isn't 1, objects by their keys. */
export function same(a, b) {
  if (a === b) return true
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  if (Array.isArray(a)) return a.length === b.length && a.every((v, i) => same(v, b[i]))
  const ka = Object.keys(a)
  if (ka.length !== Object.keys(b).length) return false
  return ka.every(k => Object.hasOwn(b, k) && same(a[k], b[k]))
}

/** {keyText: row} for [rows] of [table], or null when one has no key or two share one. */
function rowsByKey(table, rows) {
  const found = new Map()
  for (const row of rows) {
    const key = keyOfRow(table, row)
    if (!key) return null
    const k = keyText(key)
    if (found.has(k)) return null
    found.set(k, row)
  }
  return found
}

function readSettings(text) {
  if (typeof text !== 'string') return null
  try {
    const s = JSON.parse(text)
    return s && typeof s === 'object' && !Array.isArray(s) ? s : null
  } catch {
    return null
  }
}

const copyOf = v => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)))

/**
 * The changes that make copy [before] into [after], each made at [at] (ms): {changes, copyVersion},
 * or null when changes can't say it and the whole copy must go instead (PUT /state).
 *
 * Rows by their key, only the fields that changed; a row made, with every field and `new: true`; a row
 * gone, `delete: true`; settings key by key, `null` for a key taken out. The copy's `version` going
 * up is [copyVersion]. Changes can't take a field out of a row (they set it to null, which isn't the
 * same copy), take a table away, lower the version, change a key that holds no rows, name rows that
 * have no key or share one, or leave a table they change out of key order (the server writes it in
 * key order): for those null. A list the edit made empty, where the copy had
 * none, says nothing: the server makes a table once it has a row.
 */
export function diffCopies(before, after, at) {
  const changes = []
  let copyVersion = null
  const names = [...Object.keys(after), ...Object.keys(before).filter(k => !Object.hasOwn(after, k))]
  for (const name of names) {
    const had = Object.hasOwn(before, name)
    const has = Object.hasOwn(after, name)
    const a = before[name]
    const b = after[name]
    if (name === 'settings') {
      if (had && has && a === b) continue
      const was = had ? readSettings(a) : {}
      const now = has ? readSettings(b) : null
      if (!was || !now) return null
      const set = {}
      for (const [k, v] of Object.entries(now)) if (!Object.hasOwn(was, k) || !same(was[k], v)) set[k] = copyOf(v)
      for (const k of Object.keys(was)) if (!Object.hasOwn(now, k)) set[k] = null
      if (Object.keys(set).length) changes.push({ settings: set, at })
      continue
    }
    if (name === 'version') {
      if (had && has && same(a, b)) continue
      if (has && Number.isSafeInteger(b) && (!had || (Number.isSafeInteger(a) && b > a))) {
        copyVersion = b
        continue
      }
      return null
    }
    if (!NOT_TABLES.includes(name) && (!had || Array.isArray(a)) && (!has || Array.isArray(b))) {
      if (!has) return null // a table taken away
      if (!had && b.length === 0) continue
      const was = rowsByKey(name, had ? a : [])
      const now = rowsByKey(name, b)
      if (!was || !now) {
        if (had && same(a, b)) continue
        return null
      }
      for (const [k, row] of now) {
        const old = was.get(k)
        const id = idOfKey(name, JSON.parse(k))
        if (!old) {
          changes.push({ table: name, id, set: copyOf(row), new: true, at })
          continue
        }
        if (Object.keys(old).some(f => !Object.hasOwn(row, f))) return null
        const set = {}
        for (const [f, v] of Object.entries(row)) if (!Object.hasOwn(old, f) || !same(old[f], v)) set[f] = copyOf(v)
        if (Object.keys(set).length) changes.push({ table: name, id, set, at })
      }
      const count = changes.length
      for (const k of was.keys()) if (!now.has(k)) changes.push({ table: name, id: idOfKey(name, JSON.parse(k)), delete: true, at })
      // The server writes a table it changed in key order: one the edit left in another can only go whole.
      if (changes.length > count || changes.some(c => c.table === name)) {
        const keys = b.map(row => keyOfRow(name, row))
        if (keys.some((key, i) => i > 0 && compareKeys(keys[i - 1], key) >= 0)) return null
      }
      continue
    }
    if (had && has && same(a, b)) continue
    return null
  }
  return { changes, copyVersion }
}

/**
 * [doc] with [changes] applied in order, as the server applied them: a new copy, [doc] left as it was
 * (rows and lists it shares are never changed in place). The shapes are those the server logs and
 * answers with: `{table, id, set, new?}`, `{table, id, delete: true}`, `{settings}` (null takes a key
 * out) and `{top: {key: value}}` (a key of the copy replaced whole, null taking it out). A table a
 * change altered is written in key order, as the server writes it; a set for a row that isn't here
 * changes nothing (it was deleted), and a row made that is here already takes the fields given.
 */
export function applyChanges(doc, changes) {
  const out = { ...doc }
  const tables = new Map() // name -> {rows: Map(keyText -> row), loose: rows without a key, changed}
  let settings = null

  const table = name => {
    let t = tables.get(name)
    if (!t) {
      const list = Array.isArray(out[name]) ? out[name] : []
      const rows = new Map()
      const loose = []
      for (const row of list) {
        const key = keyOfRow(name, row)
        if (key) rows.set(keyText(key), row)
        else loose.push(row)
      }
      t = { rows, loose, changed: false }
      tables.set(name, t)
    }
    return t
  }

  for (const c of changes ?? []) {
    if (!c || typeof c !== 'object') continue
    if (c.top && typeof c.top === 'object') {
      for (const [name, value] of Object.entries(c.top)) {
        // A table replaced whole: what changed in it before goes with it, and it is read again.
        tables.delete(name)
        if (name === 'settings') settings = null
        if (value === null) delete out[name]
        else out[name] = copyOf(value)
      }
      continue
    }
    if (c.settings && typeof c.settings === 'object') {
      if (!settings) {
        settings = readSettings(out.settings ?? '{}')
        if (!settings) continue
        settings = { ...settings }
      }
      let changed = false
      for (const [k, v] of Object.entries(c.settings)) {
        if (v === null) {
          if (Object.hasOwn(settings, k)) {
            delete settings[k]
            changed = true
          }
        } else if (!Object.hasOwn(settings, k) || !same(settings[k], v)) {
          settings[k] = copyOf(v)
          changed = true
        }
      }
      if (changed) out.settings = JSON.stringify(settings)
      continue
    }
    const name = c.table
    if (typeof name !== 'string' || NOT_TABLES.includes(name)) continue
    if (Object.hasOwn(out, name) && !Array.isArray(out[name])) continue
    const key = keyOfId(name, c.id)
    if (!key) continue
    const k = keyText(key)
    const t = table(name)
    const row = t.rows.get(k)
    if (c.delete === true) {
      if (row) {
        t.rows.delete(k)
        t.changed = true
      }
      continue
    }
    if (!c.set || typeof c.set !== 'object') continue
    if (!row) {
      if (c.new !== true) continue
      const made = Object.fromEntries(keyFields(name).map((f, i) => [f, key[i]]))
      Object.assign(made, copyOf(c.set), Object.fromEntries(keyFields(name).map((f, i) => [f, key[i]])))
      t.rows.set(k, made)
      t.changed = true
      continue
    }
    const fields = keyFields(name)
    let next = null
    for (const [f, v] of Object.entries(c.set)) {
      if (fields.includes(f)) continue
      if (Object.hasOwn(row, f) && same(row[f], v)) continue
      next ??= { ...row }
      next[f] = copyOf(v)
    }
    if (next) {
      t.rows.set(k, next)
      t.changed = true
    }
  }
  for (const [name, t] of tables) if (t.changed) out[name] = written(name, t)
  return out
}

/** A table's rows as the server writes them: in key order, any without a key after them. */
function written(name, t) {
  const keyed = [...t.rows.values()].map(row => [keyOfRow(name, row), row])
  keyed.sort((x, y) => compareKeys(x[0], y[0]))
  return [...keyed.map(([, row]) => row), ...t.loose]
}

/**
 * The copy a POST /changes answer leaves: [doc] (the copy at the version sent as `base`) with the
 * answer's `others` applied in order, then `applied`, then the rows named in `gone` taken away. It is
 * then the server's copy, at the answer's version and tag.
 */
export function applyAnswer(doc, answer) {
  const gone = (answer.gone ?? []).map(g => ({ table: g.table, id: g.id, delete: true }))
  return applyChanges(doc, [...(answer.others ?? []), ...(answer.applied ?? []), ...gone])
}

/**
 * Whether [changes] take row [id] of [table] away, or replace the table whole (a whole copy put over
 * it): for a page holding that row open, to see whether it may have gone on another device.
 */
export function removesRow(changes, table, id) {
  return (changes ?? []).some(c => (c?.table === table && c.delete === true && same(c.id, id)) || (c?.top && Object.hasOwn(c.top, table)))
}
