// The page's way to the server (server/xrnwal-sync.py). Every call carries X-Xrn-Client, which
// makes the shared sign-in cookie count; the cookie itself is HttpOnly, so nothing here sees it.
// The xrnhub window may sign the page in instead with its device login, an Authorization: Bearer
// header it puts on the page's requests, which the server takes as the phone's. The tests give a
// Basic or Bearer login themselves, since node's fetch keeps no cookies.

import { applyEdit, readOnlyReason } from './doc.js'

const CLIENT = 'xrnwal-web'
const DEVICE = 'Laptop'
const HINT = 'xrn.signedIn' // shared with the other pages on this host, and set by the xrnhub window

export class SignedOut extends Error {}
export class LockedOut extends Error {}
export class ServerError extends Error {
  constructor(status, text) {
    super(`HTTP ${status}: ${String(text).slice(0, 200)}`)
    this.status = status
  }
}

/** A few words for what went wrong, as the phone's sync line says them. */
export function problemText(err) {
  if (err instanceof SignedOut) return 'Signed out'
  if (err instanceof LockedOut) return 'Too many wrong passwords'
  if (err instanceof ServerError) return err.status >= 500 ? `Server error ${err.status}` : `Server answered ${err.status}`
  if (err instanceof TypeError || err?.name === 'AbortError') return "Can't reach the server"
  return 'Something went wrong'
}

/**
 * The server at [base]: /xrnwal/ on the page (the server takes its paths with that prefix or without,
 * as Funnel strips it), a whole address in the tests. [auth] is a Basic header for the tests.
 */
export function makeApi({ base = '/xrnwal/', auth = null, fetch = globalThis.fetch.bind(globalThis) } = {}) {
  async function call(path, { method = 'GET', body, headers = {} } = {}) {
    const h = { 'X-Xrn-Client': CLIENT, ...headers }
    if (auth) h.Authorization = auth
    if (body !== undefined && !h['Content-Type']) h['Content-Type'] = 'application/json'
    const res = await fetch(base + path, { method, headers: h, body, cache: 'no-store', credentials: 'same-origin' })
    // 401: no login, or a wrong one. 403: a device login that is right but isn't for xrnwal (the
    // xrnhub window then sends this page the cookie instead); either way the page signs in itself.
    if (res.status === 401 || (res.status === 403 && path !== 'api/session')) {
      forget()
      throw new SignedOut('signed out')
    }
    if (res.status === 429) throw new LockedOut('too many wrong passwords')
    return res
  }

  async function ok(res) {
    if (res.status < 200 || res.status >= 300) throw new ServerError(res.status, await res.text())
    return res
  }

  const version = res => (res.headers.get('ETag') || '').replace(/^W\//, '').replace(/"/g, '')

  return {
    async signIn(user, password) {
      const basic = 'Basic ' + btoa(String.fromCharCode(...new TextEncoder().encode(`${user}:${password}`)))
      await ok(await call('api/session', { method: 'POST', headers: { Authorization: basic } }))
      remember()
    },

    async signOut() {
      forget()
      try {
        await call('api/session', { method: 'DELETE' })
      } catch {
        // Offline: the cookie ends here only, and the server's copy runs out by itself.
      }
    },

    /** The wallet as the server has it: {doc, text, version, tag}; doc is null before a first sync. */
    async state() {
      const res = await ok(await call('state'))
      const text = await res.text()
      let doc = null
      try {
        doc = JSON.parse(text)
      } catch {
        throw new ServerError(res.status, 'not a document')
      }
      if (!doc || typeof doc !== 'object' || !Array.isArray(doc.bills)) doc = null
      return { doc, text, version: version(res), tag: res.headers.get('X-Tag') || '', updated: res.headers.get('X-Updated') || '' }
    },

    /**
     * Writes [doc] over the copy it was made from, as the phone writes: If-Match that copy's version
     * and X-Base-Tag its tag, so a newer copy is never written over. {version, tag}, or null when
     * another device wrote first.
     */
    async putState(doc, fromVersion, fromTag) {
      const headers = { 'If-Match': `"${fromVersion}"`, 'X-Device': DEVICE }
      if (fromTag) headers['X-Base-Tag'] = fromTag
      const res = await call('state', { method: 'PUT', body: JSON.stringify(doc), headers })
      if (res.status === 412) return null
      await ok(res)
      return { version: version(res), tag: res.headers.get('X-Tag') || '', updated: res.headers.get('X-Updated') || '' }
    },

    /** Keeps [blob] as the photo [name] (photoName's rules), for a bill to name afterwards. */
    async putPhoto(name, blob) {
      if (!photoName(name) || photoName(name) !== name) throw new Error('bad photo name')
      await ok(await call(`photos/${encodeURIComponent(name)}`, { method: 'PUT', body: blob, headers: { 'Content-Type': blob.type || 'image/jpeg' } }))
    },

    /** The earlier copies the server keeps, newest first: [{id, version, updated, by, bills}]. */
    async versions() {
      const list = await (await ok(await call('versions'))).json()
      return Array.isArray(list) ? list : []
    },

    /** One earlier copy's document, or null when it has gone. */
    async earlier(id) {
      const res = await call(`versions/${encodeURIComponent(id)}`)
      if (res.status === 404) return null
      return (await ok(res)).json()
    },

    /** A bill's photo, or null when the server has none by that name. */
    async photo(name) {
      const res = await call(`photos/${encodeURIComponent(name)}`)
      if (res.status === 404) return null
      await ok(res)
      return res.blob()
    },

    // ---- each day's exchange rates (lib/rates.js; docs/feature-spec.md "Exchange rates and prices") ----

    /**
     * The rates of [day] ("2026-12-11") for [codes] (every currency kept when empty) in [base]:
     * {day, from, base, rates}, or null when the server keeps none in [base] by then.
     */
    async rates({ day, codes = [], base }) {
      const q = new URLSearchParams({ day, base })
      if (codes.length) q.set('codes', codes.join(','))
      const res = await call(`rates?${q}`)
      if (res.status === 404) return null
      return (await ok(res)).json()
    },

    /** One currency's rates in [base] from [from] to [to]: {code, base, from, to, rates: [{day, rate}]}. */
    async rateSeries({ code, from, to, base }) {
      const q = new URLSearchParams({ code, from, to, base })
      return (await ok(await call(`rates/series?${q}`))).json()
    }
  }
}

export class ReadOnly extends Error {}

/**
 * Does [edit] to the wallet and writes it. When another device wrote first, reads the newer copy,
 * does the same edit to it and tries again: the newer copy is never written over, and nothing but
 * this one edit changes. Returns the copy as now stored: {doc, text, version, tag, id}.
 */
export async function commit(api, current, edit, tries = 4) {
  let copy = current
  for (let i = 0; ; i++) {
    const reason = readOnlyReason(copy.doc, copy.text)
    if (reason) throw new ReadOnly(reason)
    const { doc, id } = applyEdit(copy.doc, edit)
    const written = await api.putState(doc, copy.version, copy.tag)
    if (written) return { doc, text: JSON.stringify(doc), ...written, id }
    if (i + 1 >= tries) throw new ServerError(412, 'changed again and again')
    copy = await api.state()
  }
}

/** A file name the server keeps photos under: the last part of what a bill names. */
export function photoName(photo) {
  const name = String(photo ?? '').split(/[\\/]/).pop()
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(name) && !name.includes('..') ? name : null
}

// Only in a browser: node's own localStorage, which the tests would reach, wants a file to keep.
const storage = () => (globalThis.document ? globalThis.localStorage : null)

export function hinted() {
  try {
    return storage()?.getItem(HINT) === 'true'
  } catch {
    return false
  }
}

function remember() {
  try {
    storage()?.setItem(HINT, 'true')
  } catch {
    // No storage (a private window): the cookie still works for this visit.
  }
}

function forget() {
  try {
    storage()?.removeItem(HINT)
  } catch {
    // As above.
  }
}
