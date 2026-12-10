// Vercel serverless entry point: the same Express app, wrapped for a stateless platform.
//
// Static files (the built React client) are served by Vercel itself; vercel.json rewrites every
// /api/* request to this function. State lives only in Postgres (Supabase), never in the function.
import { createApp } from '../server/app.js';
import { createDb } from '../server/db.js';
import { seedIfEmpty } from '../server/seed.js';

let ready; // one initialisation per warm instance

async function init() {
  const { DATABASE_URL, SESSION_SECRET } = process.env;
  if (!DATABASE_URL || !SESSION_SECRET) {
    throw new Error('Server is not configured: set DATABASE_URL and SESSION_SECRET in the Vercel project settings.');
  }
  const db = await createDb({ url: DATABASE_URL });
  await seedIfEmpty(db);
  return createApp({
    db,
    sessionSecret: SESSION_SECRET,
    demoLogin: process.env.DEMO_LOGIN !== 'false',
    signUp: process.env.ALLOW_SIGNUP !== 'false',
  });
}

export default async function handler(req, res) {
  try {
    ready ??= init();
    const app = await ready;
    return app(req, res);
  } catch (err) {
    ready = undefined; // let the next request retry (e.g. database briefly unreachable)
    console.error(err);
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: err.message.startsWith('Server is not configured') ? err.message : 'The server could not start. Please try again.' }));
  }
}
