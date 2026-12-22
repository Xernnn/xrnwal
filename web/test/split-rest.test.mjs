// A split as it is typed (lib/splits.js), on the cases the phone runs too (docs/cases/split-rest.json).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { choosePart, pickPart, removePart, splitCents, splitFits, splitTyping, startSplit, storedSplit, typeSplit } from '../lib/splits.js'
import { sumCents } from '../lib/money.js'

const { cases } = JSON.parse(readFileSync(new URL('../../docs/cases/split-rest.json', import.meta.url), 'utf8'))
const steps = { start: (_, id, text) => startSplit(id, text), stored: (_, parts) => storedSplit(parts), pick: pickPart, choose: choosePart, type: typeSplit, remove: removePart }

test('every shared case comes out the same', () => {
  assert.ok(cases.length >= 9)
  for (const c of cases) {
    let s = null
    c.steps.forEach(({ do: [name, ...args], ...want }, i) => {
      s = steps[name](s, ...args)
      const held = splitCents(s)
      assert.deepEqual({ total: sumCents(s.total) ?? 0, parts: s.parts.map((p, at) => [p.categoryId, held[at]]), rest: s.rest, chosen: s.chosen, ok: splitFits(s) }, want, `${c.name}, step ${i + 1}`)
    })
  }
})

test('the keypad shows what is chosen', () => {
  const s = typeSplit(pickPart(startSplit(1, '80+4.2'), 2), '20+2')
  assert.equal(splitTyping(s), '20+2')
  assert.equal(splitTyping(choosePart(s, 0)), '62.2')
  assert.equal(splitTyping(choosePart(s, null)), '80+4.2')
  assert.equal(storedSplit([]), null)
})
