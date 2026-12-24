import { writeFile } from 'node:fs/promises'
import { createApp, openApi } from '../src/app.ts'
import { loadConfig } from '../src/config.ts'

const app = await createApp(loadConfig(), false)
await app.init()
await writeFile(new URL('../../../docs/openapi.json', import.meta.url), `${JSON.stringify(openApi(app), null, 2)}\n`)
await app.close()
