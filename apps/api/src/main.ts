import 'reflect-metadata';
import 'dotenv/config';
import next from 'next';
import { join } from 'node:path';
import { createApp, startBackground } from './server';

async function main() {
  const port = Number(process.env.PORT ?? 3000);
  process.env.INTERNAL_API = `http://127.0.0.1:${port}/api`;
  const web = next({ dev: process.env.NODE_ENV === 'development', dir: join(__dirname, '../../web') });
  await web.prepare(); const handle = web.getRequestHandler();
  const app = await createApp((req, res) => handle(req, res));
  await app.listen(port, '0.0.0.0'); await startBackground(app);
  console.log(`Rufuf is running on http://localhost:${port}`);
}
main().catch((e) => { console.error(e); process.exit(1); });
