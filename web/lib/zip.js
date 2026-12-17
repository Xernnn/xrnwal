// A zip file of files kept as they are (stored, no compression), each with its CRC-32, as the tax
// pack's receipts are saved. Photos are compressed already, so storing them costs nothing; no library.
// Names are UTF-8 (flag bit 11). Each file is dated a day, at midnight, in the zip's DOS time.

import { ymd } from './periods.js'

const TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()

/** CRC-32 (IEEE 802.3, as zip uses) of [bytes]. */
export function crc32(bytes) {
  let c = 0xffffffff
  for (let i = 0; i < bytes.length; i++) c = TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

/** [day] as a DOS date: years since 1980, month and day in 16 bits. */
export function dosDate(day) {
  const { y, m, d } = ymd(day)
  return (Math.max(0, Math.min(y - 1980, 127)) << 9) | (m << 5) | d
}

/** A zip of [entries] ({name, bytes: Uint8Array, day}), in that order: the file's bytes. */
export function zipStored(entries) {
  const enc = new TextEncoder()
  const parts = []
  const central = []
  let offset = 0
  for (const e of entries) {
    const name = enc.encode(e.name)
    const crc = crc32(e.bytes)
    const date = dosDate(e.day)
    const local = new DataView(new ArrayBuffer(30))
    local.setUint32(0, 0x04034b50, true)
    local.setUint16(4, 10, true) // version needed: stored
    local.setUint16(6, 0x0800, true) // names in UTF-8
    local.setUint16(8, 0, true) // stored
    local.setUint16(10, 0, true) // midnight
    local.setUint16(12, date, true)
    local.setUint32(14, crc, true)
    local.setUint32(18, e.bytes.length, true)
    local.setUint32(22, e.bytes.length, true)
    local.setUint16(26, name.length, true)
    local.setUint16(28, 0, true)
    parts.push(new Uint8Array(local.buffer), name, e.bytes)
    const dir = new DataView(new ArrayBuffer(46))
    dir.setUint32(0, 0x02014b50, true)
    dir.setUint16(4, 20, true) // made by
    dir.setUint16(6, 10, true)
    dir.setUint16(8, 0x0800, true)
    dir.setUint16(10, 0, true)
    dir.setUint16(12, 0, true)
    dir.setUint16(14, date, true)
    dir.setUint32(16, crc, true)
    dir.setUint32(20, e.bytes.length, true)
    dir.setUint32(24, e.bytes.length, true)
    dir.setUint16(28, name.length, true)
    // extra, comment, disk, internal and external attributes: none
    dir.setUint32(42, offset, true)
    central.push(new Uint8Array(dir.buffer), name)
    offset += 30 + name.length + e.bytes.length
  }
  const dirSize = central.reduce((s, p) => s + p.length, 0)
  const end = new DataView(new ArrayBuffer(22))
  end.setUint32(0, 0x06054b50, true)
  end.setUint16(8, entries.length, true)
  end.setUint16(10, entries.length, true)
  end.setUint32(12, dirSize, true)
  end.setUint32(16, offset, true)
  const all = [...parts, ...central, new Uint8Array(end.buffer)]
  const out = new Uint8Array(all.reduce((s, p) => s + p.length, 0))
  let at = 0
  for (const p of all) {
    out.set(p, at)
    at += p.length
  }
  return out
}
