// Small load measurement against a running server, used for the numbers in SUBMISSION.md section 6.
// usage:  node scripts/bench.mjs http://localhost:3001 [seconds] [concurrency]
// It signs in as the demo user Alice, creates one throwaway document per worker, hammers the main endpoints,
// then deletes them. The last test registers a throwaway account to time password sign-in (scrypt); set
// SKIP_LOGIN=1 to skip it, which you should do against a shared or production deployment.
import { performance } from 'node:perf_hooks';
import { randomBytes } from 'node:crypto';

const BASE = process.argv[2];
const SECONDS = Number(process.argv[3] ?? 4);
const CONC = Number(process.argv[4] ?? 8);
const j = { 'content-type': 'application/json' };

// Sessions are an HttpOnly cookie: keep the "name=value" pair from Set-Cookie and send it back, plus the
// Origin a browser would send on state-changing requests.
const ORIGIN = new URL(BASE).origin;
const demo = async (n) => {
  const res = await fetch(BASE + '/api/auth/demo', { method: 'POST', headers: { ...j, origin: ORIGIN }, body: JSON.stringify({ email: n + '@example.com' }) });
  return res.headers.getSetCookie()[0].split(';')[0];
};
const pct = (a, p) => a.slice().sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor((p / 100) * a.length))];

async function run(name, makeCall, workers = CONC, seconds = SECONDS) {
  const lat = [];
  let errors = 0;
  const end = performance.now() + seconds * 1000;
  const t0 = performance.now();
  await Promise.all(Array.from({ length: workers }, async (_, w) => {
    const call = await makeCall(w);
    while (performance.now() < end) {
      const s = performance.now();
      try { const ok = await call(); if (!ok) errors++; } catch { errors++; }
      lat.push(performance.now() - s);
    }
  }));
  const dur = (performance.now() - t0) / 1000;
  console.log(`${name.padEnd(34)} ${String(workers).padStart(2)} conc  ${(lat.length / dur).toFixed(0).padStart(5)} req/s   p50 ${pct(lat, 50).toFixed(0).padStart(4)} ms  p95 ${pct(lat, 95).toFixed(0).padStart(4)} ms  p99 ${pct(lat, 99).toFixed(0).padStart(4)} ms  errors ${errors}  (n=${lat.length})`);
  return lat.length / dur;
}

const alice = await demo('alice');
const auth = { cookie: alice, origin: ORIGIN, ...j };
const docs = [];
for (let i = 0; i < CONC; i++) docs.push((await (await fetch(BASE + '/api/documents', { method: 'POST', headers: auth, body: '{}' })).json()).document);

console.log(`target ${BASE}  ${SECONDS}s per test`);
await run('GET /api/health (no DB)', () => async () => (await fetch(BASE + '/api/health')).ok);
await run('GET /api/documents (list)', () => async () => (await fetch(BASE + '/api/documents', { headers: auth })).ok);
await run('GET /api/documents/:id (open)', (w) => async () => (await fetch(BASE + '/api/documents/' + docs[w].id, { headers: auth })).ok);
// autosave: each worker owns a document and carries the version forward, like the editor's save queue
await run('PATCH /api/documents/:id (autosave)', (w) => {
  let version = docs[w].version;
  return async () => {
    const r = await fetch(BASE + '/api/documents/' + docs[w].id, { method: 'PATCH', headers: auth, body: JSON.stringify({ content: '<p>' + 'x'.repeat(2000) + '</p>', version }) });
    if (r.ok) version = (await r.json()).document.version;
    return r.ok;
  };
});

if (process.env.SKIP_LOGIN) { for (const d of docs) await fetch(BASE + '/api/documents/' + d.id, { method: 'DELETE', headers: auth }); process.exit(0); }
// password sign-in = scrypt (deliberately slow)
const email = `bench-${randomBytes(3).toString('hex')}@example.org`;
const pw = 'Bb' + randomBytes(8).toString('base64url') + '5';
await fetch(BASE + '/api/auth/register', { method: 'POST', headers: j, body: JSON.stringify({ name: 'Bench', email, password: pw }) });
await run('POST /api/auth/login (scrypt)', () => async () => (await fetch(BASE + '/api/auth/login', { method: 'POST', headers: j, body: JSON.stringify({ email, password: pw }) })).ok, Math.min(CONC, 4), Math.max(3, SECONDS - 1));

for (const d of docs) await fetch(BASE + '/api/documents/' + d.id, { method: 'DELETE', headers: auth });
