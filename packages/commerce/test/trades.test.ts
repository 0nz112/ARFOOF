import { expect, it } from 'vitest'
import { chooseAddons, combine, kitchenChanges, lineKey, readSaleCode, saleCode, serialKind, TOOLS, TRADE, type AddonGroup } from '../src/index.ts'

it('gives each trade its own way of working', () => {
  expect(TRADE.restaurant.tools).toEqual(['tables', 'kitchen', 'addons']); expect(TRADE.fashion.tools).toContain('grid'); expect(TRADE.technology.tools).toContain('serials'); expect(TRADE.cosmetics.tools).toContain('expiry')
  for (const t of Object.values(TRADE)) { expect(t.shelves.length).toBeGreaterThan(2); expect(t.axes.length).toBeGreaterThan(0); expect(t.tools.every((x) => TOOLS.includes(x))).toBe(true) }
})
it('makes every combination of colour and size once', () => { expect(combine([{ name: 'c', values: ['a', 'b'] }, { name: 's', values: ['1', '2'] }])).toEqual([{ c: 'a', s: '1' }, { c: 'a', s: '2' }, { c: 'b', s: '1' }, { c: 'b', s: '2' }]); expect(combine([{ name: 'c', values: [] }, { name: 's', values: ['1'] }])).toEqual([{ s: '1' }]); expect(combine([])).toEqual([]) })
it('keeps to the rules of an add-on group', () => {
  const g: AddonGroup = { id: 'g', nameAr: '', nameEn: '', min: 1, max: 2, choices: [['a', 500, true], ['b', 0, true], ['c', 100, true], ['off', 0, false]].map(([id, price, isActive]) => ({ id: id as string, nameAr: '', nameEn: '', price: price as number, isActive: isActive as boolean })) }
  expect(chooseAddons([g], ['a', 'b'])?.extra).toBe(500); for (const bad of [[], ['a', 'b', 'c'], ['a', 'x'], ['off'], ['a', 'a']]) expect(chooseAddons([g], bad), bad.join()).toBeNull()
})
it('tells the kitchen only the difference, whatever the order of lines and add-ons', () => {
  const l = (variantId: string, quantity: number, addons: string[] = [], note = '') => ({ variantId, name: variantId, quantity, addons, note })
  expect(kitchenChanges([l('a', 2, ['x', 'y'])], [l('a', 1, ['y', 'x']), l('a', 1, ['x', 'y'])])).toEqual({ added: [], cancelled: [] }); const c = kitchenChanges([l('a', 2)], [l('a', 1), l('a', 1, [], 'hot')]); expect([c.added.map((x) => [x.note, x.quantity]), c.cancelled.map((x) => [x.note, x.quantity])]).toEqual([[['hot', 1]], [['', 1]]])
})
it('recognises phones and its own receipts', () => { expect(serialKind('490154203237518')).toBe('imei'); expect(serialKind('490154203237519')).toBe('serial'); expect(serialKind('SN-1')).toBe('serial'); expect(readSaleCode(saleCode(42))).toBe(42); expect(readSaleCode('6291041500213')).toBeNull(); expect(lineKey('v', ['b', 'a'])).toBe(lineKey('v', ['a', 'b'])) })
