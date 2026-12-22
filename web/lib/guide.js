// The Guide's text (guide.json, the same file as the phone's assets/guide.json) as this page shows it,
// and the search through it: data/Guide.kt's rules.

/** What the laptop has of [guide]: its chapters, each step with its words, picture and page, and its features. */
export const onLaptop = guide => ({
  chapters: guide.chapters.filter(c => c.only !== 'phone').map(c => ({
    ...c,
    steps: c.steps.map(s => ({ title: s.title, words: typeof s.text === 'string' ? s.text : s.text.web, pic: s.pic ?? null, icon: s.icon ?? null, link: s.try?.web ?? null }))
  })),
  features: guide.features.map(g => ({ title: g.title, items: g.items.filter(i => i.web !== undefined).map(i => ({ title: i.title, link: i.web })) })).filter(g => g.items.length)
})

/** The chapters and features where every word of [text] is somewhere: a chapter's title or its steps', or a feature's line or group. */
export function searchGuide(guide, text) {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return guide
  const holds = (...parts) => {
    const all = parts.join(' ').toLowerCase()
    return words.every(w => all.includes(w))
  }
  return {
    chapters: guide.chapters.filter(c => holds(c.title, ...c.steps.flatMap(s => [s.title, s.words]))),
    features: guide.features.map(g => ({ ...g, items: g.items.filter(i => holds(g.title, i.title)) })).filter(g => g.items.length)
  }
}
