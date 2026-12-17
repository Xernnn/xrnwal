// Hearing of other devices' changes while the page is open (docs/feature-spec.md, "Sending changes":
// GET /changes). One request at a time waits on the server for up to [wait] seconds and comes back as
// soon as anything was changed after the copy the page holds; the page applies it and asks again
// from there. While the page is hidden it doesn't ask (the request waiting is let go); shown again,
// it asks at once, which brings what came meanwhile. A 410 (the server can't say what came after
// this copy) reads the whole copy again. Errors wait a little longer each time before the next try.

import { LockedOut, SignedOut } from './api.js'

/** How long to wait after the first, second... error in a row before asking again (ms). */
export const DELAYS = [1000, 2000, 5000, 10_000, 30_000]

const nap = (ms, signal) => new Promise(resolve => {
  const done = () => {
    clearTimeout(timer)
    resolve()
  }
  const timer = setTimeout(done, ms)
  signal.addEventListener('abort', done, { once: true })
})

/**
 * A listener for [api]'s changes. [position]() is the copy the page holds now ({version, tag}), or
 * null when it holds none. [hear](answer, version, tag, text) applies an answer heard after that
 * copy; [reread]() reads the whole copy again; [signedOut]() is told when the login is refused.
 * [visible]() says whether to ask at all. [sleep] is for the tests.
 */
export class Listener {
  constructor({ api, position, hear, reread, signedOut = () => {}, visible = () => true, wait = 25, delays = DELAYS, sleep = nap }) {
    Object.assign(this, { api, position, hear, reread, signedOut, visible, wait, delays, sleep })
    this.on = false
    this.gen = 0 // each start's own loop, so one stopped and started again never runs twice
    this.failures = 0
    this.asking = null // the request waiting, to let go of
    this.waking = null // the pause between tries, to cut short
    this.shown = null // resolves the wait while hidden
    this.loop = Promise.resolve()
  }

  /** Starts asking; nothing when it already is. */
  start() {
    if (this.on) return
    this.on = true
    this.failures = 0
    this.loop = this.run(++this.gen)
  }

  /** Stops asking: the request waiting is let go. Resolves once the loop has ended. */
  async stop() {
    this.on = false
    this.gen++
    this.wake(true)
    await this.loop
  }

  /** The page was hidden or shown again ([visible] says which), or came back online: asks at once when it may. */
  nudge() {
    if (!this.on) return
    if (!this.visible()) {
      this.asking?.abort()
      return
    }
    this.failures = 0
    this.wake(false)
  }

  wake(all) {
    if (all) this.asking?.abort()
    this.waking?.abort()
    this.shown?.()
  }

  alive(gen) {
    return this.on && this.gen === gen
  }

  async run(gen) {
    let refused = null // the copy a 410 was last answered for: the same again pauses first
    while (this.alive(gen)) {
      if (!this.visible()) {
        await new Promise(resolve => {
          this.shown = resolve
          // Asked again, in case it was shown between the check and now.
          if (this.visible() || !this.alive(gen)) resolve()
        })
        this.shown = null
        continue
      }
      const at = this.position()
      if (!at) break
      const asking = new AbortController()
      this.asking = asking
      let got
      try {
        got = await this.api.changes(at.version, at.tag, this.wait, asking.signal)
        this.failures = 0
      } catch (err) {
        if (!this.alive(gen)) break
        if (err instanceof SignedOut) return this.refused(gen)
        if (!asking.signal.aborted) await this.pause(err instanceof LockedOut ? this.delays.at(-1) : this.delay())
        continue
      } finally {
        if (this.asking === asking) this.asking = null
      }
      if (!this.alive(gen)) break
      try {
        if (got.status === 200) {
          refused = null
          await this.hear(got.answer, at.version, at.tag, got.text)
        } else if (got.status === 410) {
          const same = refused === `${at.version}/${at.tag}`
          refused = `${at.version}/${at.tag}`
          if (same) await this.pause(this.delay())
          if (this.alive(gen)) await this.reread()
        }
      } catch (err) {
        if (err instanceof SignedOut) return this.refused(gen)
        // What was heard couldn't be applied, or the copy couldn't be read: read whole after a pause.
        console.warn(err)
        await this.pause(this.delay())
        try {
          if (this.alive(gen)) await this.reread()
        } catch (again) {
          if (again instanceof SignedOut) return this.refused(gen)
        }
      }
    }
  }

  refused(gen) {
    if (!this.alive(gen)) return
    this.on = false
    this.signedOut()
  }

  delay() {
    return this.delays[Math.min(this.failures++, this.delays.length - 1)]
  }

  async pause(ms) {
    const waking = new AbortController()
    this.waking = waking
    await this.sleep(ms, waking.signal)
    if (this.waking === waking) this.waking = null
  }
}
