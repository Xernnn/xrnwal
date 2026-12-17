// For the page's tests: the real sync server (server/xrnwal-sync.py) on a free port, with a made-up
// login and an empty data folder that go when the test ends. It fetches no exchange rates or prices
// (--no-fetch): a test that wants rates writes made-up ones into its folder (rates()).

import { execFileSync, spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
export const USER = 'alex'
export const LOGIN = 'made-up-login'

function freePort() {
  return new Promise((resolve, reject) => {
    const s = createServer()
    s.unref()
    s.on('error', reject)
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address()
      s.close(() => resolve(port))
    })
  })
}

/**
 * The server, running; `stop()` ends it and removes its data. It fetches no rates or prices from
 * outside (--no-fetch): tests never reach the internet, and its daily job would write the copy.
 */
export async function startServer({ web = join(ROOT, 'web') } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'xrnwal-web-'))
  const hash = execFileSync('python3', ['-c', 'import bcrypt, sys; print(bcrypt.hashpw(sys.argv[1].encode(), bcrypt.gensalt(4)).decode())', LOGIN], { encoding: 'utf8' }).trim()
  const users = join(dir, 'users')
  writeFileSync(users, `${USER}:${hash}\n`)
  const port = await freePort()
  const data = join(dir, 'data')
  const proc = spawn('python3', [join(ROOT, 'server', 'xrnwal-sync.py'), '--port', String(port), '--data', data, '--users', users, '--web', web, '--no-fetch'], {
    stdio: ['ignore', 'ignore', 'pipe'],
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' }
  })
  let log = ''
  proc.stderr.on('data', d => (log += d))
  const gone = new Promise(r => (proc.exitCode !== null || proc.signalCode !== null ? r() : proc.once('exit', r)))
  const end = async () => {
    if (proc.exitCode === null && proc.signalCode === null) proc.kill()
    if (!(await Promise.race([gone.then(() => true), new Promise(r => setTimeout(() => r(false), 5000))]))) {
      proc.kill('SIGKILL')
      await gone
    }
    rmSync(dir, { recursive: true, force: true })
  }
  const origin = `http://127.0.0.1:${port}`
  for (let i = 0; ; i++) {
    try {
      if ((await (await fetch(`${origin}/health`, { signal: AbortSignal.timeout(2000) })).text()) === 'ok') break
    } catch {
      // not up yet
    }
    if (i > 100 || proc.exitCode !== null) {
      await end()
      throw new Error(`the server didn't start:\n${log}`)
    }
    await new Promise(r => setTimeout(r, 100))
  }
  const auth = 'Basic ' + Buffer.from(`${USER}:${LOGIN}`).toString('base64')
  return {
    origin,
    base: `${origin}/xrnwal/`,
    auth,
    data,
    log: () => log,
    /** A device login for [services], written where the server's owner writes them. */
    deviceToken(services = ['xrnwal']) {
      const id = randomBytes(4).toString('hex')
      const secret = randomBytes(32).toString('base64url')
      const entry = { id, user: USER, device: `device ${id}`, services, sha256: createHash('sha256').update(secret).digest('hex'), created: 1764115200 }
      const file = join(dir, 'device-tokens.json')
      let tokens = []
      try {
        tokens = JSON.parse(readFileSync(file, 'utf8')).tokens
      } catch {
        // the first one
      }
      writeFileSync(file, JSON.stringify({ tokens: [...tokens, entry] }))
      return `xrndev_${id}_${secret}`
    },
    /** Writes [doc] as the phone does, over whatever is there: {version, tag}. */
    async phonePut(doc, ifMatch = '*', baseTag = null) {
      const headers = { Authorization: auth, 'Content-Type': 'application/json', 'If-Match': ifMatch, 'X-Device': 'Phone' }
      if (baseTag) headers['X-Base-Tag'] = baseTag
      const res = await fetch(`${origin}/state`, { method: 'PUT', headers, body: JSON.stringify(doc) })
      if (res.status !== 200) throw new Error(`phone PUT: ${res.status} ${await res.text()}`)
      return { version: (res.headers.get('ETag') || '').replace(/"/g, ''), tag: res.headers.get('X-Tag') }
    },
    /** The copy as stored, as the phone reads it. */
    async phoneGet(headers = {}) {
      const res = await fetch(`${origin}/state`, { headers: { Authorization: auth, ...headers } })
      return { status: res.status, version: (res.headers.get('ETag') || '').replace(/"/g, ''), tag: res.headers.get('X-Tag'), follows: res.headers.get('X-Follows'), by: null, doc: res.status === 200 ? await res.json() : null }
    },
    /**
     * Made-up exchange rates for [day] ("2026-12-11"), as the server's daily job keeps them: units of
     * each currency per US dollar ({USD: 1, AUD: 1.52, ...}), shared by every user.
     */
    rates(day, usd) {
      const folder = join(data, 'rates')
      mkdirSync(folder, { recursive: true })
      writeFileSync(join(folder, `${day}.json`), JSON.stringify({ date: day, source: 'test', usd }))
    },
    /** What the server keeps beside the copy: who wrote it. */
    stored() {
      return JSON.parse(readFileSync(join(data, 'users', USER, 'state.json'), 'utf8'))
    },
    stop: end
  }
}
