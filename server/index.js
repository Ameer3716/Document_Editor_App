import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';
import { createDb } from './db.js';
import { seedIfEmpty } from './seed.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const port = Number(process.env.PORT) || 3001;
const databaseUrl = process.env.DATABASE_URL || undefined;
const dataDir = process.env.DATA_DIR || path.join(root, 'data', 'pglite');

let sessionSecret = process.env.SESSION_SECRET;
if (!sessionSecret) {
  sessionSecret = crypto.randomBytes(32).toString('hex');
  console.warn('SESSION_SECRET not set: using a random one, so everyone is signed out on every restart.');
}

const db = await createDb({ url: databaseUrl, dataDir });
if (await seedIfEmpty(db)) console.log('Seeded demo users and documents.');

const app = createApp({
  db,
  sessionSecret,
  demoLogin: process.env.DEMO_LOGIN !== 'false',
  signUp: process.env.ALLOW_SIGNUP !== 'false',
  staticDir: path.join(root, 'dist'),
});

const server = app.listen(port, () => {
  console.log(`Collab Docs listening on http://localhost:${port}`);
  console.log(databaseUrl ? 'Storage: PostgreSQL (DATABASE_URL)' : `Storage: embedded PGlite at ${dataDir}`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.close(async () => {
      await db.close();
      process.exit(0);
    });
  });
}
