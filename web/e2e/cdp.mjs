// A small driver for headless Chromium over the DevTools protocol, with nothing to install: node's
// own WebSocket. The browser suite and the screenshot script use it. It finds Chromium in
// XRNWAL_CHROME, then Playwright's headless shell in ~/.cache/ms-playwright, then the system's.

import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'

export function findChrome() {
  if (process.env.XRNWAL_CHROME) return process.env.XRNWAL_CHROME
  const cache = join(homedir(), '.cache', 'ms-playwright')
  if (existsSync(cache)) {
    for (const dir of readdirSync(cache).filter(d => d.startsWith('chromium_headless_shell-')).sort().reverse()) {
      const exe = join(cache, dir, 'chrome-headless-shell-linux64', 'chrome-headless-shell')
      if (existsSync(exe)) return exe
    }
  }
  for (const exe of ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser']) if (existsSync(exe)) return exe
  return null
}

const KEYS = {
  Enter: { code: 'Enter', keyCode: 13, text: '\r' },
  Backspace: { code: 'Backspace', keyCode: 8 },
  Delete: { code: 'Delete', keyCode: 46 },
  Tab: { code: 'Tab', keyCode: 9 },
  Escape: { code: 'Escape', keyCode: 27 },
  ArrowLeft: { code: 'ArrowLeft', keyCode: 37 },
  ArrowRight: { code: 'ArrowRight', keyCode: 39 },
  ArrowUp: { code: 'ArrowUp', keyCode: 38 },
  ArrowDown: { code: 'ArrowDown', keyCode: 40 },
  Home: { code: 'Home', keyCode: 36 },
  End: { code: 'End', keyCode: 35 },
  PageUp: { code: 'PageUp', keyCode: 33 },
  PageDown: { code: 'PageDown', keyCode: 34 }
}
const MODS = { Alt: 1, Control: 2, Meta: 4, Shift: 8 }

/**
 * Starts Chromium, and once more, with twice the time, if the first one didn't come up: on a busy
 * CI machine two browsers starting at once each once took over 30 s, and every test of both files
 * failed without having run.
 */
export async function launch(options = {}) {
  try {
    return await launchOnce(options)
  } catch (e) {
    if (!/^Chromium didn't (start|answer)/.test(e.message)) throw e
    console.error(`# ${e.message.split(':')[0]}; starting it again`)
    return await launchOnce({ ...options, startTimeout: 2 * (options.startTimeout ?? 30_000) })
  }
}

/**
 * Starts Chromium, or throws once [startTimeout] ms pass without it: then the browser is killed, so
 * nothing it started keeps the test run waiting. (A CI run once timed out here at 10 s, and the
 * browser left running held the suite open until the job's 30-minute limit.)
 */
async function launchOnce({ width = 1094, height = 862, startTimeout = 30_000 } = {}) {
  const exe = findChrome()
  if (!exe) throw new Error('no Chromium found (set XRNWAL_CHROME)')
  const profile = mkdtempSync(join(tmpdir(), 'xrnwal-chrome-'))
  const headless = /headless-shell/.test(exe) ? [] : ['--headless=new']
  const started = Date.now()
  // A full Chrome (CI's) also asks for the keyring and fetches its components as it starts: not here.
  const proc = spawn(exe, [...headless, '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
    '--password-store=basic', '--use-mock-keychain', '--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-default-apps',
    '--disable-gpu', '--disable-extensions', '--hide-scrollbars', '--mute-audio', '--font-render-hinting=none', `--window-size=${width},${height}`, 'about:blank'], {
    stdio: ['ignore', 'ignore', 'pipe'],
    env: { ...process.env, XDG_RUNTIME_DIR: profile, DBUS_SESSION_BUS_ADDRESS: 'disabled:' }
  })
  let err = ''
  proc.stderr.on('data', d => (err += d))
  const gone = new Promise(r => (proc.exitCode !== null || proc.signalCode !== null ? r() : proc.once('exit', r)))
  const kill = async () => {
    if (proc.exitCode === null && proc.signalCode === null) proc.kill('SIGKILL')
    await gone
    rmSync(profile, { recursive: true, force: true })
  }
  let ws
  try {
    const portFile = join(profile, 'DevToolsActivePort')
    while (!existsSync(portFile) || !readFileSync(portFile, 'utf8').includes('\n')) {
      if (proc.exitCode !== null) throw new Error(`Chromium ended as it started: ${err.slice(-500)}`)
      if (Date.now() - started > startTimeout) throw new Error(`Chromium didn't start in ${startTimeout} ms: ${err.slice(-500)}`)
      await new Promise(r => setTimeout(r, 50))
    }
    const [port, path] = readFileSync(portFile, 'utf8').trim().split('\n')
    ws = new WebSocket(`ws://127.0.0.1:${port}${path}`)
    await new Promise((resolve, reject) => {
      const late = setTimeout(() => reject(new Error(`Chromium didn't answer on port ${port}`)), Math.max(1000, startTimeout - (Date.now() - started)))
      ws.onopen = () => (clearTimeout(late), resolve())
      ws.onerror = () => (clearTimeout(late), reject(new Error(`Chromium refused the connection on port ${port}`)))
    })
  } catch (e) {
    ws?.close()
    await kill()
    throw e
  }
  // Said when it is slow, so a slow CI run shows where its time went.
  const took = Date.now() - started
  if (took > 3000) console.error(`# Chromium took ${took} ms to start`)
  let next = 0
  const waiting = new Map()
  const handlers = new Set()
  ws.onmessage = ({ data }) => {
    const msg = JSON.parse(data)
    if (msg.id !== undefined) {
      const w = waiting.get(msg.id)
      waiting.delete(msg.id)
      if (msg.error) w?.reject(new Error(`${w.method}: ${msg.error.message}`))
      else w?.resolve(msg.result)
    } else {
      for (const fn of handlers) fn(msg)
    }
  }
  // A browser that goes first leaves no answer to wait for: every call still out fails instead.
  ws.onclose = () => {
    for (const w of waiting.values()) w.reject(new Error(`${w.method}: the browser went`))
    waiting.clear()
  }
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    if (ws.readyState !== WebSocket.OPEN) return reject(new Error(`${method}: the browser went`))
    const id = ++next
    waiting.set(id, { resolve, reject, method })
    ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
  })

  async function newPage() {
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' })
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true })
    const call = (method, params) => send(method, params, sessionId)
    const errors = []
    const loads = []
    handlers.add(msg => {
      if (msg.sessionId !== sessionId) return
      if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text)
      if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') errors.push(msg.params.args.map(a => a.value ?? a.description).join(' '))
      if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error' && !/Failed to load resource/.test(msg.params.entry.text)) errors.push(msg.params.entry.text)
      if (msg.method === 'Page.loadEventFired') for (const fn of loads.splice(0)) fn()
    })
    await call('Page.enable')
    await call('Runtime.enable')
    await call('Log.enable')
    await call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
    // XRNWAL_SLOW=6 runs the page six times slower, as a busy CI machine may.
    if (process.env.XRNWAL_SLOW) await call('Emulation.setCPUThrottlingRate', { rate: Number(process.env.XRNWAL_SLOW) })
    let mods = 0

    const page = {
      errors,
      call,
      async goto(url) {
        const loaded = new Promise(r => loads.push(r))
        await call('Page.navigate', { url })
        await loaded
      },
      async eval(expression) {
        const r = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
        if (r.exceptionDetails) throw new Error(`${expression.slice(0, 80)}: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`)
        return r.result.value
      },
      async waitFor(expression, what = expression, timeout = 10_000) {
        const until = Date.now() + timeout
        for (;;) {
          const v = await page.eval(expression).catch(() => null)
          if (v) return v
          if (Date.now() > until) throw new Error(`timed out waiting for ${what}`)
          await new Promise(r => setTimeout(r, 50))
        }
      },
      async scheme(dark) {
        await call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] })
      },
      // Waits up to 5 s for the element, as a person waits for what they mean to click: the page
      // draws some things (an Undo, a saved row) only once the server has answered, a moment after a
      // test that watches the server sees the write, and on a slow machine that moment is long.
      /**
       * Waits until the page has no save in flight (state.js keeps body.saving on from a write until
       * its answer is drawn). A test that saw the server store a write reads the page only after this:
       * the server stores it a moment before the page has the answer, and on a slow machine that
       * moment is long enough to read the page as it was.
       */
      async drawn(timeout = 10_000) {
        await page.waitFor('!document.body.classList.contains("saving")', 'the page to draw what it saved', timeout)
      },
      async box(selector, timeout = 5_000) {
        const find = `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; el.scrollIntoView({ block: 'nearest' }); const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height } })()`
        const until = Date.now() + timeout
        for (;;) {
          const b = await page.eval(find)
          if (b) return b
          if (Date.now() > until) throw new Error(`no ${selector}`)
          await new Promise(resolve => setTimeout(resolve, 50))
        }
      },
      async mouse(x, y, { button = 'left', clicks = 1 } = {}) {
        await call('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
        await call('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button, clickCount: clicks, modifiers: mods })
        await call('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button, clickCount: clicks, modifiers: mods })
      },
      async click(selector, { dx = null, dy = null, button } = {}) {
        const b = await page.box(selector)
        await page.mouse(b.x + (dx ?? b.w / 2), b.y + (dy ?? b.h / 2), { button })
      },
      async press(key, modifiers = []) {
        mods = modifiers.reduce((n, m) => n | MODS[m], 0)
        const k = KEYS[key] ?? { code: key.length === 1 ? (/\d/.test(key) ? `Digit${key}` : `Key${key.toUpperCase()}`) : key, keyCode: key.toUpperCase().charCodeAt(0) }
        const text = mods & (MODS.Control | MODS.Meta | MODS.Alt) ? undefined : k.text ?? (key.length === 1 ? key : undefined)
        const base = { key, code: k.code, windowsVirtualKeyCode: k.keyCode, nativeVirtualKeyCode: k.keyCode, modifiers: mods }
        await call('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', ...base, text, unmodifiedText: text })
        await call('Input.dispatchKeyEvent', { type: 'keyUp', ...base })
        mods = 0
      },
      async type(text) {
        for (const ch of text) {
          if (ch === '\n') await page.press('Enter')
          else await call('Input.dispatchKeyEvent', { type: 'keyDown', key: ch, text: ch, unmodifiedText: ch }).then(() => call('Input.dispatchKeyEvent', { type: 'keyUp', key: ch }))
        }
      },
      /** The clock's zone, as a browser somewhere else would have it. */
      async zone(timezoneId) {
        await call('Emulation.setTimezoneOverride', { timezoneId })
      },
      /** Headers sent with every request, as the xrnhub window adds its device login. */
      async headers(headers) {
        await call('Network.enable')
        await call('Network.setExtraHTTPHeaders', { headers })
      },
      async shot(path) {
        const { data } = await call('Page.captureScreenshot', { format: 'png' })
        writeFileSync(path, Buffer.from(data, 'base64'))
      },
      async close() {
        await send('Target.closeTarget', { targetId })
      }
    }
    return page
  }

  return {
    newPage,
    async close() {
      // Chromium may close the socket before it answers Browser.close: neither wait is open-ended,
      // so the suite ends rather than hanging in its teardown.
      const quit = send('Browser.close').catch(() => {})
      await Promise.race([quit, new Promise(r => setTimeout(r, 5000))])
      ws.close()
      if (!(await Promise.race([gone.then(() => true), new Promise(r => setTimeout(() => r(false), 5000))]))) await kill()
      rmSync(profile, { recursive: true, force: true })
    }
  }
}
