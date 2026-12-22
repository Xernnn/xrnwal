// Hearing other devices' changes while the page is open (lib/live.js) against the real server: a
// change heard within moments, asked again from the copy it left; nothing asked while hidden and what
// came meanwhile heard once shown; a 410 reading the copy again; errors waited out; a refused login.

import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { makeApi, ServerError, SignedOut } from '../lib/api.js'
import { applyChanges } from '../lib/changes.js'
import { Listener } from '../lib/live.js'
import { dayOf } from '../lib/periods.js'
import { caseDoc } from './edit-cases.mjs'
import { startServer } from './support.mjs'

const TODAY = dayOf(2026, 12, 16)
let server
before(async () => {
  server = await startServer()
})
// A test that fails leaves its page listening, which would keep this process alive for good.
const pages = []
after(async () => {
  for (const p of pages) p.listener?.stop()
  await server?.stop()
})

const until = async (check, what, ms = 5000) => {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await new Promise(r => setTimeout(r, 20))
  }
}

/** A page's copy and a listener keeping it up to date, as state.js does. */
async function page({ wait = 25, api = makeApi({ base: server.base, auth: server.auth }), visible = () => true, delays } = {}) {
  const p = { copy: await api.state(), heard: [], rereads: 0, signedOut: 0 }
  pages.push(p)
  p.listener = new Listener({
    api,
    wait,
    visible,
    delays,
    position: () => ({ version: p.copy.version, tag: p.copy.tag }),
    hear: async (answer, version, tag) => {
      assert.equal(version, p.copy.version)
      assert.equal(tag, p.copy.tag)
      p.heard.push(answer)
      p.copy = { ...p.copy, doc: applyChanges(p.copy.doc, answer.changes), version: String(answer.version), tag: answer.tag }
    },
    reread: async () => {
      p.copy = await api.state()
      p.rereads++ // once it is here: a test waiting on this looks at the copy next
    },
    signedOut: () => p.signedOut++
  })
  return p
}

/** The phone writing a change over the copy as stored. */
async function phoneChange(change) {
  const cur = server.stored()
  const doc = JSON.parse(JSON.stringify(cur.data))
  change(doc)
  return server.phonePut(doc, `"${cur.version}"`, cur.tag)
}

test('a change made on another device is heard at once, and the copy is then the server\'s', async () => {
  await server.phonePut(caseDoc(TODAY))
  const p = await page()
  p.listener.start()
  // Waiting on the server: nothing heard until something changes.
  await new Promise(r => setTimeout(r, 300))
  assert.equal(p.heard.length, 0)
  const started = Date.now()
  await phoneChange(d => (d.bills[0].note = 'From the phone'))
  await until(() => p.heard.length === 1, 'the change')
  assert.ok(Date.now() - started < 2000, 'within moments')
  assert.deepEqual(p.copy.doc, server.stored().data)
  // And the next, asked from the copy the first left.
  await phoneChange(d => d.bills.pop())
  await until(() => p.heard.length === 2, 'the next change')
  assert.deepEqual(p.copy.doc, server.stored().data)
  await p.listener.stop()
  assert.equal(p.rereads, 0)
})

test('hidden, it asks nothing; shown again, it hears what came meanwhile', async () => {
  await server.phonePut(caseDoc(TODAY))
  let shown = true
  let asked = 0
  const api = makeApi({ base: server.base, auth: server.auth })
  const changes = api.changes
  api.changes = (...a) => (asked++, changes(...a))
  const p = await page({ api, visible: () => shown })
  p.listener.start()
  await until(() => asked === 1, 'the first ask')
  shown = false
  p.listener.nudge()
  await new Promise(r => setTimeout(r, 200))
  await phoneChange(d => (d.bills[0].note = 'While hidden'))
  await new Promise(r => setTimeout(r, 300))
  assert.equal(p.heard.length, 0, 'the request waiting was let go')
  assert.equal(asked, 1)
  shown = true
  p.listener.nudge()
  await until(() => p.heard.length === 1, 'what came meanwhile')
  assert.deepEqual(p.copy.doc, server.stored().data)
  await p.listener.stop()
})

test('a copy the server can no longer say what came after (410) is read again', async () => {
  await server.phonePut(caseDoc(TODAY))
  const p = await page()
  p.copy = { ...p.copy, tag: 'ffffffffffffffff' }
  p.listener.start()
  await until(() => p.rereads === 1, 'the copy read again')
  assert.equal(p.copy.tag, server.stored().tag)
  await phoneChange(d => (d.bills[0].note = 'After the 410'))
  await until(() => p.heard.length === 1, 'the change after')
  assert.deepEqual(p.copy.doc, server.stored().data)
  await p.listener.stop()
})

test('errors are waited out, each a little longer, and then it hears again', async () => {
  await server.phonePut(caseDoc(TODAY))
  const api = makeApi({ base: server.base, auth: server.auth })
  const changes = api.changes
  let failing = 3
  const tries = []
  api.changes = (...a) => {
    tries.push(Date.now())
    if (failing > 0) {
      failing--
      return Promise.reject(failing % 2 ? new TypeError('fetch failed') : new ServerError(502, 'Bad Gateway'))
    }
    return changes(...a)
  }
  const p = await page({ api, delays: [50, 100, 200] })
  p.listener.start()
  await until(() => tries.length === 4, 'the fourth try')
  const gaps = tries.slice(1).map((t, i) => t - tries[i])
  assert.ok(gaps[0] >= 45 && gaps[1] >= 95 && gaps[2] >= 195, `gaps ${gaps}`)
  await phoneChange(d => (d.bills[0].note = 'After the errors'))
  await until(() => p.heard.length === 1, 'the change')
  await p.listener.stop()
})

test('a refused login stops it and says so; stopped, it asks no more', async () => {
  await server.phonePut(caseDoc(TODAY))
  const p = await page()
  const refused = makeApi({ base: server.base, auth: 'Basic ' + Buffer.from('alex:wrong').toString('base64') })
  p.listener.api = refused
  p.listener.start()
  await until(() => p.signedOut === 1, 'signed out')
  assert.equal(p.listener.on, false)
  // Started again (signed in again), and stopped: the request waiting is let go at once.
  p.listener.api = makeApi({ base: server.base, auth: server.auth })
  p.listener.start()
  await new Promise(r => setTimeout(r, 200))
  const t = Date.now()
  await p.listener.stop()
  assert.ok(Date.now() - t < 1000, 'stopped without waiting out the request')
  await phoneChange(d => (d.bills[0].note = 'Unheard'))
  await new Promise(r => setTimeout(r, 300))
  assert.equal(p.heard.length, 0)
})

test('stopped and started again at once, only one listener runs', async () => {
  await server.phonePut(caseDoc(TODAY))
  const p = await page()
  p.listener.start()
  await new Promise(r => setTimeout(r, 100))
  p.listener.stop()
  p.listener.start()
  await new Promise(r => setTimeout(r, 100))
  await phoneChange(d => (d.bills[0].note = 'Once'))
  await until(() => p.heard.length === 1, 'the change')
  await new Promise(r => setTimeout(r, 300))
  assert.equal(p.heard.length, 1, 'heard once')
  await p.listener.stop()
})

test('SignedOut is what a refused login gives', async () => {
  const api = makeApi({ base: server.base, auth: 'Basic ' + Buffer.from('alex:wrong').toString('base64') })
  await assert.rejects(api.changes(0, '', 0), SignedOut)
})
