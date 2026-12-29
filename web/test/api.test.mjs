// The page's writes against the real server: never over a newer copy, the owner's one edit done
// again on it instead; and the logins the page is reached with.

import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { commit, makeApi, problemText, ServerError, SignedOut, unreachable } from '../lib/api.js'
import { freshId } from '../lib/edits.js'
import { dayOf } from '../lib/periods.js'
import { Wallet } from '../lib/wallet.js'
import { receiptPng, sampleDoc } from './sample.mjs'
import { startServer } from './support.mjs'

const TODAY = dayOf(2026, 12, 16)
let server
before(async () => {
  server = await startServer()
})
after(() => server?.stop())

const pageApi = (auth = server.auth) => makeApi({ base: server.base, auth })

test("the page reads the phone's copy and writes one edit on top of it, which the phone then follows", async () => {
  const phone = await server.phonePut(sampleDoc(TODAY))
  const api = pageApi()
  const copy = await api.state()
  assert.equal(copy.version, phone.version)
  assert.equal(copy.tag, phone.tag)
  assert.deepEqual(copy.doc, sampleDoc(TODAY))
  const written = await commit(api, copy, { kind: 'update', id: 5, changed: { amountCents: 1550 } })
  assert.equal(Number(written.version), Number(phone.version) + 1)
  const stored = server.stored()
  assert.equal(stored.by, 'Laptop')
  const expected = sampleDoc(TODAY)
  expected.bills.find(b => b.id === 5).amountCents = 1550
  assert.deepEqual(stored.data, expected)
  // The phone, asking with the copy it last saw, is told the page's was written on top of it: it
  // takes it without asking which to keep.
  const seen = await server.phoneGet({ 'If-None-Match': `"${phone.version}"`, 'X-Base-Tag': phone.tag })
  assert.equal(seen.status, 200)
  assert.equal(seen.follows, '1')
  assert.deepEqual(seen.doc, expected)
})

test('another device writing first makes the page do its edit again on the newer copy', async () => {
  await server.phonePut(sampleDoc(TODAY))
  const api = pageApi()
  const copy = await api.state()
  // The phone adds a bill after the page read the copy.
  const newer = sampleDoc(TODAY)
  newer.bills.push({ ...newer.bills[0], id: 14, note: 'From the phone' })
  await server.phonePut(newer, `"${copy.version}"`, copy.tag)
  const written = await commit(api, copy, { kind: 'update', id: 5, changed: { note: 'From the laptop' } })
  const stored = server.stored().data
  assert.equal(stored.bills.find(b => b.id === 14).note, 'From the phone')
  assert.equal(stored.bills.find(b => b.id === 5).note, 'From the laptop')
  assert.deepEqual(written.doc, stored)
  // A new bill made then gets a new id, past the phone's.
  const added = await commit(api, copy, { kind: 'add', at: Date.now(), form: { type: 0, categoryId: 1, accountId: 1, toAccountId: null, amountCents: 100, currency: 'AUD', feeCents: 0, note: '', ledgerId: 1, inBudget: true, when: null, tagIds: [] } })
  assert.ok(added.id > 14)
  assert.equal(server.stored().data.bills.length, 15)
  assert.equal(server.stored().data.bills.at(-1).id, added.id)
})

/** [api], whose next save reaches the server and loses its answer on the way back. */
function losingOne(api) {
  let lost = false
  return {
    ...api,
    async postChanges(body) {
      const answer = await api.postChanges(body)
      if (lost) return answer
      lost = true
      throw new TypeError('Failed to fetch')
    }
  }
}

for (const heard of [false, true]) {
  test(`a new bill whose answer was lost is one bill when saved again${heard ? ', also once the page has heard of it' : ''}`, async () => {
    await server.phonePut(sampleDoc(TODAY))
    const was = server.stored().data
    const api = losingOne(pageApi())
    const copy = await api.state()
    const form = { type: 0, categoryId: 1, accountId: 1, toAccountId: null, amountCents: 1250, currency: 'AUD', feeCents: 0, note: 'Lunch', ledgerId: 1, inBudget: true, when: null, tagIds: [1, 2] }
    const edit = { kind: 'add', at: Date.now(), form, id: freshId(copy.doc, 'bills') }
    await assert.rejects(commit(api, copy, edit), TypeError)
    // The amount is typed right and a tag taken off before the second try.
    const again = { ...edit, form: { ...form, amountCents: 1520, tagIds: [2] } }
    const done = await commit(api, heard ? await api.state() : copy, again)
    const { data } = server.stored()
    assert.deepEqual(data.bills.slice(0, -1), was.bills)
    assert.deepEqual([data.bills.at(-1).id, data.bills.at(-1).note, data.bills.at(-1).amountCents], [edit.id, 'Lunch', 1520])
    assert.deepEqual(data.billTags.filter(t => t.billId === edit.id).map(t => t.tagId), [2])
    assert.deepEqual([done.id, done.doc], [edit.id, data])
    // Saved a third time as it is, nothing is written.
    const { version } = server.stored()
    assert.equal((await commit(api, done, again)).id, edit.id)
    assert.equal(server.stored().version, version)
  })
}

test('a page edit to a bill the phone deleted meanwhile is dropped and named, and nothing is written', async () => {
  await server.phonePut(sampleDoc(TODAY))
  const api = pageApi()
  const copy = await api.state()
  const newer = sampleDoc(TODAY)
  newer.bills = newer.bills.filter(b => b.id !== 5)
  newer.billTags = newer.billTags.filter(t => t.billId !== 5)
  const phone = await server.phonePut(newer, `"${copy.version}"`, copy.tag)
  const done = await commit(api, copy, { kind: 'update', id: 5, changed: { note: 'x' } })
  assert.deepEqual(done.gone, [{ table: 'bills', id: 5 }])
  assert.equal(String(server.stored().version), phone.version)
  // The page's copy is the phone's, as heard in the answer.
  assert.equal(done.version, phone.version)
  assert.deepEqual(done.doc, server.stored().data)
  // Done again on that copy, the edit is refused as the phone's own page would.
  await assert.rejects(commit(api, done, { kind: 'update', id: 5, changed: { note: 'x' } }), e => e.code === 'gone')
})

test('a copy with numbers the page cannot keep is never written', async () => {
  const doc = sampleDoc(TODAY)
  const text = JSON.stringify(doc).replace('"openingCents":350000', '"openingCents":9007199254740993')
  const res = await fetch(`${server.origin}/state`, { method: 'PUT', headers: { Authorization: server.auth, 'If-Match': '*', 'Content-Type': 'application/json' }, body: text })
  assert.equal(res.status, 200)
  const api = pageApi()
  const copy = await api.state()
  await assert.rejects(commit(api, copy, { kind: 'update', id: 5, changed: { note: 'x' } }), e => e.message === 'numbers')
  assert.match(JSON.stringify(server.stored().data), /"openingCents":9007199254740992|"openingCents":9007199254740993/)
})

test("the page reads a bill's photo", async () => {
  await server.phonePut(sampleDoc(TODAY))
  const png = receiptPng()
  const put = await fetch(`${server.origin}/photos/receipt-1.png`, { method: 'PUT', headers: { Authorization: server.auth }, body: png })
  assert.ok(put.ok, String(put.status))
  const api = pageApi()
  const blob = await api.photo('receipt-1.png')
  assert.equal(blob.type, 'image/png')
  assert.deepEqual(Buffer.from(await blob.arrayBuffer()), png)
  assert.equal(await api.photo('missing.jpg'), null)
})

test("the xrnhub window's device login reads and writes the wallet; one for other services sends the page to its sign-in", async () => {
  await server.phonePut(sampleDoc(TODAY))
  const token = server.deviceToken(['xrnwal'])
  const api = pageApi(`Bearer ${token}`)
  const copy = await api.state()
  assert.equal(new Wallet(copy.doc).bills.length, 13)
  await commit(api, copy, { kind: 'update', id: 6, changed: { note: 'Takeaway' } })
  assert.equal(server.stored().data.bills.find(b => b.id === 6).note, 'Takeaway')
  // Right, but for the hub only (403), or wrong (401): the page shows its own sign-in.
  await assert.rejects(pageApi(`Bearer ${server.deviceToken(['xrnhub'])}`).state(), SignedOut)
  await assert.rejects(pageApi('Bearer xrndev_00000000_' + 'a'.repeat(43)).state(), SignedOut)
  await assert.rejects(pageApi(null).state(), SignedOut)
})

test('signing in with a wrong password is refused, and a right one makes the cookie', async () => {
  const res = await fetch(`${server.base}api/session`, { method: 'POST', headers: { Authorization: server.auth, 'X-Xrn-Client': 'xrnwal-web' } })
  assert.equal(res.status, 200)
  const cookie = res.headers.get('set-cookie').split(';')[0]
  const state = await fetch(`${server.base}state`, { headers: { Cookie: cookie, 'X-Xrn-Client': 'xrnwal-web' } })
  assert.equal(state.status, 200)
  await assert.rejects(makeApi({ base: server.base }).signIn('alex', 'wrong'), SignedOut)
})

test('the page keeps a photo on the server, refusing a name the server would not keep', async () => {
  await server.phonePut(sampleDoc(TODAY))
  const api = pageApi()
  const jpeg = new Blob([receiptPng()], { type: 'image/jpeg' })
  await api.putPhoto('IMG_20261216_101500.jpg', jpeg)
  const back = await api.photo('IMG_20261216_101500.jpg')
  assert.equal(back.type, 'image/jpeg')
  assert.deepEqual(Buffer.from(await back.arrayBuffer()), receiptPng())
  await assert.rejects(api.putPhoto('../up.jpg', jpeg), /bad photo name/)
})

test('the page lists the earlier copies and reads one back', async () => {
  const first = sampleDoc(TODAY)
  await server.phonePut(first)
  const api = pageApi()
  const copy = await api.state()
  await commit(api, copy, { kind: 'delete', id: 1 })
  const now = await api.state()
  assert.match(now.updated, /^\d{4}-\d{2}-\d{2}T/, 'when the copy was written')
  const list = await api.versions()
  assert.ok(list.length >= 1)
  for (const key of ['id', 'version', 'updated', 'by', 'bills']) assert.ok(key in list[0], key)
  const older = list.find(e => e.bills === first.bills.length)
  assert.ok(older, JSON.stringify(list))
  const doc = await api.earlier(older.id)
  assert.equal(doc.bills.length, first.bills.length)
  assert.equal(await api.earlier('20991231'), null)
})

test('a server that is away says so in words, whoever answers for it', () => {
  // Funnel answers 502 for a service that is down; the network gone is a TypeError.
  for (const err of [new ServerError(502, ''), new ServerError(503, ''), new ServerError(504, ''), new TypeError('Failed to fetch'), new DOMException('late', 'TimeoutError')]) {
    assert.equal(unreachable(err), true)
    assert.equal(problemText(err), "Can't reach the server")
  }
  assert.equal(unreachable(new ServerError(500, 'boom')), false)
  assert.equal(problemText(new ServerError(500, 'boom')), 'Server error 500')
  assert.equal(unreachable(new SignedOut('x')), false)
})
