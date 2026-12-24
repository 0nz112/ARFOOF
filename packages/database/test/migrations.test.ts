import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { LATEST_MIGRATION } from '../src/index.ts'

test('the API waits for the newest migration', () => {
  expect(LATEST_MIGRATION).toBe(readdirSync(join(import.meta.dirname, '../migrations')).filter((f) => f.endsWith('.sql')).sort().at(-1))
})
