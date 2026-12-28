// Colours as words. The owner picks the accent, the expense and income colours and each tag's, and
// they are bright: right for a ring, a bar or an icon, but as text #FFD633 on white is 1.4 to 1 and
// #00D639 is 2 to 1. Where one colours words it is mixed with black on the light pages, or white on
// the dark ones, just far enough to read; a colour that reads already stays as it is.

/** The contrast text keeps with what it is on. */
export const READABLE = 4.5

// The page's grey furthest from its text's ground in each scheme (style.css's --variant): text that
// reads on it reads on the cards and the page too.
const ON_LIGHT = [237, 237, 240]
const ON_DARK = [44, 44, 47]
const BLACK = [0, 0, 0]
const WHITE = [255, 255, 255]

/** A stored colour (0xAARRGGBB, signed or not) or "#RRGGBB" as [r, g, b]. */
export function rgbOf(colour) {
  const v = typeof colour === 'string' ? parseInt(colour.replace('#', ''), 16) : Number(colour) >>> 0
  return [(v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff]
}

/** [a] over [b], [part] of it (0 to 1). */
export const mix = (a, b, part) => a.map((v, i) => Math.round(v * part + b[i] * (1 - part)))

function luminance(rgb) {
  const [r, g, b] = rgb.map(v => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** How far apart two colours are to the eye, 1 to 21 (WCAG 2). */
export function contrast(a, b) {
  const [x, y] = [luminance(a), luminance(b)]
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}

/** [rgb] mixed towards [end] until it reads on [ground]. */
function towards(rgb, end, ground) {
  for (let part = 0; part < 1; part += 0.02) {
    const c = mix(end, rgb, part)
    if (contrast(c, ground) >= READABLE) return c
  }
  return end
}

const css = rgb => `rgb(${rgb.join(' ')})`

/** [colour] as words in either scheme, on the page's own greys or on a chip tinted [tint] (0 to 1) with it. */
export function words(colour, tint = 0) {
  const c = rgbOf(colour)
  return `light-dark(${css(towards(c, BLACK, mix(c, ON_LIGHT, tint)))}, ${css(towards(c, WHITE, mix(c, ON_DARK, tint)))})`
}

/** The style of a tag's chip: its name in its colour, on a tint of it. */
export const chipStyle = (colour, tint = 0.22) => ({ color: words(colour, tint), background: `rgb(${rgbOf(colour).join(' ')} / ${tint})` })

/** From how much of [accent] on a dark card (percent) black figures read better than white ones. */
export function blackFrom(accent) {
  const c = rgbOf(accent)
  for (let pct = 0; pct < 100; pct++) if (contrast(BLACK, mix(c, [30, 30, 32], pct / 100)) >= READABLE) return pct
  return 100
}
