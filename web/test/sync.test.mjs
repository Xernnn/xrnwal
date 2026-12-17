// The page's writes by changes against the real server (server/xrnwal-sync.py): each edit sends what
// it changed and the copy it gets back is the server's, row for row; two devices' changes made at once
// both stand; and the server's refusals (410, 409) are met as docs/feature-spec.md says.

import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { commit, makeApi } from '../lib/api.js'
import { applyChanges } from '../lib/changes.js'
import { applyEdit, readOnlyReason } from '../lib/doc.js'
import { dayOf } from '../lib/periods.js'
import { caseDoc, editCases } from './edit-cases.mjs'
import { sampleDoc } from './sample.mjs'
import { startServer } from './support.mjs'

const TODAY = dayOf(2026, 12, 16)
let server
before(async () => {
  server = await startServer()
})
after(() => server?.stop())

/** The page's api, keeping each POST /changes it sends. */
function pageApi(on = server) {
  const api = makeApi({ base: on.base, auth: on.auth })
  const sent = []
  const post = api.postChanges
  api.postChanges = async body => {
    sent.push(body)
    return post(body)
  }
  return { api, sent }
}

/** What a device hears after its [copy]: the copy with the changes applied, as GET /changes gives them. */
async function heard(api, copy) {
  const got = await api.changes(copy.version, copy.tag, 0)
  if (got.status === 204) return copy
  assert.equal(got.status, 200)
  return { ...copy, doc: applyChanges(copy.doc, got.answer.changes), version: String(got.answer.version), tag: got.answer.tag }
}

for (const c of editCases(TODAY)) {
  test(`${c.name}: sent as changes, stored as the edit made it, and the page's copy is the server's`, async () => {
    // One that makes the copy newer (an archived ledger: version 5) on a server of its own, which then
    // takes no older copy over it.
    const newer = applyEdit(caseDoc(TODAY), c.edit).doc.version > caseDoc(TODAY).version
    const on = newer ? await startServer() : server
    try {
      await editCase(on, c)
    } finally {
      if (newer) await on.stop()
    }
  })
}

async function editCase(server, c) {
  const phone = await server.phonePut(caseDoc(TODAY))
  const { api, sent } = pageApi(server)
  const copy = await api.state()
  const done = await commit(api, copy, c.edit)
  const stored = server.stored()
  assert.equal(String(stored.version), String(Number(phone.version) + 1), 'one new version')
  assert.equal(stored.by, 'Laptop')
  assert.deepEqual(done.doc, stored.data, "the page's copy is the server's")
  assert.equal(done.version, String(stored.version))
  assert.equal(done.tag, stored.tag)
  if (c.kind === 'copy.restore') {
    assert.equal(sent.length, 0, 'going back to an earlier copy goes whole')
    assert.deepEqual(stored.data, c.edit.doc)
    return
  }
  if (c.whole) {
    assert.equal(sent.length, 0, 'what changes cannot say goes whole')
    assert.deepEqual(stored.data, applyEdit(copy.doc, c.edit).doc)
    return
  }
  assert.equal(sent.length, 1)
  const [body] = sent
  assert.equal(Number(body.base), Number(phone.version))
  assert.equal(body.tag, phone.tag)
  // What the server stored is the copy the edit made: its changes applied to the copy it was made on.
  const top = body.copyVersion === null ? [] : [{ top: { version: body.copyVersion } }]
  assert.deepEqual(stored.data, applyChanges(copy.doc, [...body.changes, ...top]))
}

test('two devices changing one bill at once: each field changed stands, and both end with the server\'s copy', async () => {
  await server.phonePut(caseDoc(TODAY))
  const a = makeApi({ base: server.base, auth: server.auth })
  const b = makeApi({ base: server.base, auth: server.auth })
  const start = await a.state()
  const one = await commit(a, start, { kind: 'update', id: 5, changed: { note: 'From one' } })
  // The other still holds the copy from before.
  const two = await commit(b, start, { kind: 'update', id: 5, changed: { amountCents: 2222, tagIds: [1, 2] } })
  const stored = server.stored().data
  const bill = stored.bills.find(x => x.id === 5)
  assert.deepEqual([bill.note, bill.amountCents], ['From one', 2222])
  assert.deepEqual(stored.billTags.filter(t => t.billId === 5), [{ billId: 5, tagId: 1 }, { billId: 5, tagId: 2 }])
  assert.deepEqual(two.others.map(o => o.table), ['bills'], "the first one's change came with the answer")
  assert.deepEqual(two.doc, stored)
  // The first hears of the second's.
  assert.deepEqual((await heard(a, one)).doc, stored)
})

test('a bill deleted on one device while another changes it: the delete stands, the change is named gone', async () => {
  await server.phonePut(caseDoc(TODAY))
  const a = makeApi({ base: server.base, auth: server.auth })
  const b = makeApi({ base: server.base, auth: server.auth })
  const start = await a.state()
  const one = await commit(a, start, { kind: 'delete', id: 5 })
  const two = await commit(b, start, { kind: 'update', id: 5, changed: { note: 'Too late' } })
  assert.deepEqual(two.gone, [{ table: 'bills', id: 5 }])
  const stored = server.stored().data
  assert.equal(stored.bills.some(x => x.id === 5), false)
  assert.equal(stored.billTags.some(t => t.billId === 5), false, 'its tags went with it')
  assert.deepEqual(two.doc, stored)
  assert.equal(two.version, one.version, 'nothing new was written')
})

test('a whole copy a phone put over the page\'s is heard as changes, which give the phone\'s copy', async () => {
  await server.phonePut(caseDoc(TODAY))
  const page = makeApi({ base: server.base, auth: server.auth })
  const copy = await page.state()
  const newer = caseDoc(TODAY)
  newer.bills[3].note = 'Changed on the phone'
  newer.bills.push({ ...newer.bills[0], id: newer.bills.at(-1).id + 1, note: 'Made on the phone' })
  newer.bills = newer.bills.filter(x => x.id !== 2)
  newer.billTags.push({ billId: 13, tagId: 1 })
  newer.billTags.sort((x, y) => x.billId - y.billId || x.tagId - y.tagId)
  newer.settings = JSON.stringify({ ...JSON.parse(newer.settings), cardStyle: 2 })
  newer.taxKinds = []
  await server.phonePut(newer, `"${copy.version}"`, copy.tag)
  const now = await heard(page, copy)
  assert.deepEqual(now.doc, server.stored().data)
  assert.deepEqual(now.doc, newer)
})

test('a base the server can no longer reach back to (410): the copy is read again and the edit done on it', async () => {
  await server.phonePut(caseDoc(TODAY))
  const { api, sent } = pageApi()
  const copy = await api.state()
  const newer = caseDoc(TODAY)
  newer.bills[0].note = 'From the phone'
  await server.phonePut(newer, `"${copy.version}"`, copy.tag)
  // A tag that isn't that version's, as a server put back from a backup gives.
  const done = await commit(api, { ...copy, tag: 'ffffffffffffffff' }, { kind: 'update', id: 5, changed: { note: 'From the laptop' } })
  const stored = server.stored().data
  assert.equal(stored.bills.find(x => x.id === 5).note, 'From the laptop')
  assert.equal(stored.bills.find(x => x.id === 1).note, 'From the phone')
  assert.deepEqual(done.doc, stored)
  assert.equal(sent.length, 2, 'sent again with the new base')
  assert.equal(Number(sent[1].base), Number(sent[0].base) + 1)
})

test('a copy the server cannot change row by row (409) is written whole, on the newest copy', async () => {
  await server.phonePut(caseDoc(TODAY))
  const { api, sent } = pageApi()
  const copy = await api.state()
  // The phone (or an older app) wrote checklists two rows of which share an id.
  const odd = caseDoc(TODAY)
  odd.checklists.push({ ...odd.checklists[0], name: 'Twin' })
  await server.phonePut(odd, `"${copy.version}"`, copy.tag)
  const done = await commit(api, copy, { kind: 'checklist.save', name: 'Moving' })
  assert.equal(sent.length, 1)
  const stored = server.stored()
  assert.equal(stored.by, 'Laptop')
  assert.deepEqual(stored.data.checklists.map(c => c.name).sort(), ['Before the trip', 'Groceries', 'Moving', 'Twin'])
  assert.deepEqual(done.doc, stored.data)
})

test('a copy an edit makes version 4 is marked so on the server', async () => {
  // A server of its own: one holding a version 4 copy takes no version 3 copy over it.
  const own = await startServer()
  try {
    await own.phonePut(sampleDoc(TODAY))
    const api = makeApi({ base: own.base, auth: own.auth })
    const sent = []
    const post = api.postChanges
    api.postChanges = body => (sent.push(body), post(body))
    const copy = await api.state()
    assert.equal(copy.doc.version, 3)
    const done = await commit(api, copy, { kind: 'person.save', name: 'Jo' })
    assert.equal(sent[0].copyVersion, 4)
    assert.equal(own.stored().data.version, 4)
    assert.deepEqual(done.doc, own.stored().data)
  } finally {
    await own.stop()
  }
})

test('an answer holding a number the page cannot keep makes the copy read whole, and read only', async () => {
  await server.phonePut(caseDoc(TODAY))
  const api = makeApi({ base: server.base, auth: server.auth })
  const copy = await api.state()
  const text = JSON.stringify(caseDoc(TODAY)).replace('"openingCents":350000', '"openingCents":9007199254740993')
  const res = await fetch(`${server.origin}/state`, { method: 'PUT', headers: { Authorization: server.auth, 'If-Match': `"${copy.version}"`, 'X-Base-Tag': copy.tag, 'Content-Type': 'application/json' }, body: text })
  assert.equal(res.status, 200)
  const done = await commit(api, copy, { kind: 'update', id: 5, changed: { note: 'x' } })
  assert.equal(readOnlyReason(done.doc, done.text), 'numbers')
})

test("an edit that changes nothing sends nothing", async () => {
  await server.phonePut(caseDoc(TODAY))
  const { api, sent } = pageApi()
  const copy = await api.state()
  const done = await commit(api, copy, { kind: 'update', id: 5, changed: { note: copy.doc.bills[4].note } })
  assert.equal(sent.length, 0)
  assert.equal(done.version, copy.version)
  assert.equal(done.id, 5)
})
