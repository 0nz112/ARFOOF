import 'reflect-metadata';
import { createApp, openApi } from './server';
void createApp().then((app) => { process.stdout.write(JSON.stringify(openApi(app), null, 1), () => process.exit(0)); });
