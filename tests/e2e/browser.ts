import { mkdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import type { BrowserContext, Page } from 'playwright-core'
import { expect } from 'vitest'

const shots = process.env.SHOTS_DIR; if (shots) mkdirSync(shots, { recursive: true })
const axe = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8')
export const problems: string[] = []
export async function open(context: BrowserContext): Promise<Page> {
  const page = await context.newPage(); page.setDefaultTimeout(12_000)
  page.on('pageerror', (e) => problems.push(`${page.url()}: ${e.message}`))
  page.on('console', (m) => { if (m.type() === 'error' && !/status of (400|401|403|404|409)|ERR_INTERNET_DISCONNECTED|Failed to fetch/.test(m.text())) problems.push(`${page.url()}: ${m.text()}`) })
  return page
}
export const shot = async (page: Page, name: string, full = false) => { if (shots) { await page.waitForTimeout(500); await page.screenshot({ path: `${shots}/${name}.png`, fullPage: full }) } }
/** No serious accessibility failures, and nothing wider than the screen. */
export async function check(page: Page, name: string) {
  await page.waitForTimeout(250); await page.evaluate(axe)
  const found = await page.evaluate(async () => (await (window as unknown as { axe: { run(o: object): Promise<{ violations: { id: string; impact: string; nodes: { html: string; failureSummary: string }[] }[] }> } }).axe.run({ resultTypes: ['violations'] })).violations.filter((v) => ['serious', 'critical'].includes(v.impact)).map((v) => `${v.id}: ${v.nodes[0]!.html.slice(0, 180)} ${v.nodes[0]!.failureSummary.slice(0, 220)}`))
  expect(found, name).toEqual([]); expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${name} scrolls sideways`).toBeLessThanOrEqual(0)
}
