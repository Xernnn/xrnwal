// Colours as words: every colour the owner can pick for the accent, amounts, arrows and tags reads on
// every grey the page puts it on, and on its own tint, in light and dark.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { blackFrom, chipStyle, contrast, mix, READABLE, rgbOf, words } from '../lib/colour.js'
import { TAG_COLORS } from '../lib/seed.js'
import { DEFAULT_EXPENSE, DEFAULT_INCOME, SWATCHES } from '../lib/settings.js'
import { ACCENTS } from '../state.js'

// style.css's --surface, --background and --variant.
const LIGHT = ['#FFFFFF', '#F4F4F6', '#EDEDF0'].map(rgbOf)
const DARK = ['#1E1E20', '#000000', '#121214', '#2C2C2F'].map(rgbOf)
const PICKS = [...ACCENTS, DEFAULT_EXPENSE, DEFAULT_INCOME, ...SWATCHES, ...TAG_COLORS]

const pair = text => {
  const m = /^light-dark\(rgb\((\d+) (\d+) (\d+)\), rgb\((\d+) (\d+) (\d+)\)\)$/.exec(text)
  assert.ok(m, text)
  const n = m.slice(1).map(Number)
  return [n.slice(0, 3), n.slice(3)]
}

test('contrast is as WCAG counts it', () => {
  assert.equal(contrast([0, 0, 0], [255, 255, 255]), 21)
  assert.equal(contrast([255, 255, 255], [255, 255, 255]), 1)
  assert.equal(contrast(rgbOf('#767676'), [255, 255, 255]).toFixed(2), '4.54')
})

test('a colour as words reads on every grey of the page, in light and dark', () => {
  for (const c of PICKS) {
    const [light, dark] = pair(words(c))
    for (const ground of LIGHT) assert.ok(contrast(light, ground) >= READABLE, `${rgbOf(c)} on light ${ground}`)
    for (const ground of DARK) assert.ok(contrast(dark, ground) >= READABLE, `${rgbOf(c)} on dark ${ground}`)
  }
})

test('a tag reads on its own chip', () => {
  for (const c of PICKS) {
    const { color, background } = chipStyle(c)
    const [light, dark] = pair(color)
    assert.equal(background, `rgb(${rgbOf(c).join(' ')} / 0.22)`)
    for (const ground of LIGHT) assert.ok(contrast(light, mix(rgbOf(c), ground, 0.22)) >= READABLE, `${rgbOf(c)} light`)
    for (const ground of DARK) assert.ok(contrast(dark, mix(rgbOf(c), ground, 0.22)) >= READABLE, `${rgbOf(c)} dark`)
  }
})

test('a colour that reads already stays as it was picked', () => {
  const [light, dark] = pair(words('#8B0000'))
  assert.deepEqual(light, rgbOf('#8B0000'))
  assert.notDeepEqual(dark, rgbOf('#8B0000'))
  assert.deepEqual(pair(words('#FFD633'))[1], rgbOf('#FFD633'))
})

test('Analysis: white figures on a light shade of the accent and black on a deep one both read', () => {
  for (const accent of ACCENTS) {
    const from = blackFrom(accent)
    for (let pct = 8; pct <= 72; pct++) {
      const ground = mix(rgbOf(accent), rgbOf('#1E1E20'), pct / 100)
      assert.ok(contrast(pct >= from ? [0, 0, 0] : [255, 255, 255], ground) >= READABLE, `${accent} ${pct}%`)
    }
  }
})
