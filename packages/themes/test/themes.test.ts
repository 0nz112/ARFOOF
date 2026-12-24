import { expect, it } from 'vitest'
import { ALL_THEMES, LOOK_THEMES, THEMES } from '../src/index.ts'

it('has 21 templates, three for each kind of business', () => {
  expect(THEMES).toHaveLength(21); expect(new Set(THEMES.map((t) => t.key)).size).toBe(21)
  for (const list of Object.values(Object.groupBy(THEMES, (t) => t.category))) expect(list).toHaveLength(3)
})
it('adds one store design for each of the five looks', () => { expect(LOOK_THEMES.map((t) => t.key)).toEqual(['sanad-pulse', 'sanad-olive', 'sanad-orbit', 'sanad-neon', 'sanad-glass']); expect(new Set(ALL_THEMES.map((t) => t.key)).size).toBe(26) })
it('gives every template its own composition, not just its own colours', () => {
  const shape = THEMES.map((t) => [t.header, t.opening, t.card].join()); expect(new Set(shape).size).toBe(21)
  for (const list of Object.values(Object.groupBy(THEMES, (t) => t.category))) for (const part of ['header', 'opening', 'card', 'display'] as const) expect(new Set(list.map((t) => t[part])).size, `${list[0]!.category} ${part}`).toBe(3)
})
it('keeps text readable in every template', () => {
  const lum = (hex: string) => { const v = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)); return 0.2126 * v[0]! + 0.7152 * v[1]! + 0.0722 * v[2]! }
  const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x! + 0.05) / (y! + 0.05) }
  for (const { key, colors: c } of ALL_THEMES) for (const [a, b] of [[c.ink, c.ground], [c.ink, c.surface], [c.muted, c.ground], [c.muted, c.surface], [c.onAccent, c.accent]] as const) expect(ratio(a, b), `${key} ${a} on ${b}`).toBeGreaterThanOrEqual(4.5)
})
