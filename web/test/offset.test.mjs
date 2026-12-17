import { test } from 'node:test'
import assert from 'node:assert/strict'
import { browserOffset } from '../lib/periods.js'

// In UTC getTimezoneOffset() is 0, and minus 0 is -0, which a copy that went through JSON holds as 0.
// A bill made in UTC then differed from the same bill as the server stored it.
test('a browser in UTC is at offset 0, never -0', () => {
  const zone = process.env.TZ
  try {
    process.env.TZ = 'UTC'
    assert.ok(Object.is(browserOffset(Date.UTC(2026, 11, 18, 9)), 0))
    process.env.TZ = 'Australia/Sydney'
    assert.equal(browserOffset(Date.UTC(2026, 11, 18, 9)), 11 * 3600)
  } finally {
    if (zone === undefined) delete process.env.TZ
    else process.env.TZ = zone
  }
})
