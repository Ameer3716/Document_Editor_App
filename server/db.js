// Database layer.
//
// One SQL dialect (PostgreSQL) for every environment:
//   - DATABASE_URL set   -> real Postgres through `pg` (production: Supabase, Neon, ...)
//   - DATABASE_URL unset -> PGlite, an embedded Postgres (WASM) that persists to DATA_DIR.
//                           Zero install for reviewers; tests use its in-memory mode.
// Both expose the same `query(sql, params) -> { rows }` shape, so no route code cares which is used.
import fs from 'node:fs';
import pg from 'pg';

// Every statement is idempotent and only ever adds to the schema, so the same list both creates a fresh
// database and upgrades an existing one in place (it runs on every start). It is a list rather than one
// string split on ";" because the role-constraint migration is a DO block that contains semicolons.
export const SCHEMA = [
  `create table if not exists users (
     id    text primary key,
     email text unique not null,
     name  text not null
   )`,

  `create table if not exists documents (
     id         text primary key,
     owner_id   text not null references users(id) on delete cascade,
     title      text not null default 'Untitled document',
     content    text not null default '',
     version    integer not null default 1,
     created_at timestamptz not null default now(),
     updated_at timestamptz not null default now()
   )`,

  `create table if not exists shares (
     document_id text not null references documents(id) on delete cascade,
     user_id     text not null references users(id) on delete cascade,
     role        text not null check (role in ('manager', 'editor', 'viewer')),
     expires_at  timestamptz,
     created_at  timestamptz not null default now(),
     primary key (document_id, user_id)
   )`,

  // --- upgrades for databases created by earlier versions ---
  // Accounts: password login, demo flag, and the counters behind the failed-login lockout.
  `alter table users add column if not exists password_hash text`,
  `alter table users add column if not exists is_demo boolean not null default false`,
  `alter table users add column if not exists failed_logins integer not null default 0`,
  `alter table users add column if not exists last_failed_at timestamptz`,
  `alter table users add column if not exists locked_until timestamptz`,
  `alter table users add column if not exists created_at timestamptz not null default now()`,
  // Sharing: time-limited access.
  `alter table shares add column if not exists expires_at timestamptz`,
  // Sharing: the old constraint only allowed viewer/editor; widen it to include manager (once).
  `do $$
   begin
     if exists (select 1 from pg_constraint
                 where conrelid = 'shares'::regclass and conname = 'shares_role_check'
                   and pg_get_constraintdef(oid) not like '%manager%') then
       alter table shares drop constraint shares_role_check;
       alter table shares add constraint shares_role_check check (role in ('manager', 'editor', 'viewer'));
     end if;
   end $$`,

  // Audit trail of permission changes (insert-only from the server).
  `create table if not exists share_events (
     id          bigint generated always as identity primary key,
     document_id text not null references documents(id) on delete cascade,
     actor_id    text not null references users(id) on delete cascade,
     target_id   text not null references users(id) on delete cascade,
     action      text not null check (action in ('granted', 'changed', 'revoked')),
     role        text,
     expires_at  timestamptz,
     created_at  timestamptz not null default now()
   )`,

  `create index if not exists shares_user_idx on shares(user_id)`,
  `create index if not exists documents_owner_idx on documents(owner_id)`,
  `create index if not exists share_events_doc_idx on share_events(document_id, created_at desc)`,

  // Supabase exposes every table in the "public" schema through its auto-generated REST API.
  // This app talks to the database only from its own server (as the table owner, which bypasses RLS),
  // so turn RLS on with NO policies: that denies the public REST API (anon / authenticated roles)
  // any access to these tables. Harmless on plain Postgres.
  `alter table users enable row level security`,
  `alter table documents enable row level security`,
  `alter table shares enable row level security`,
  `alter table share_events enable row level security`,
];

/** Create or upgrade the schema through any `query(sql, params)` function. */
export async function applySchema(query) {
  for (const statement of SCHEMA) await query(statement);
}

/**
 * @param {{ url?: string, dataDir?: string, memory?: boolean }} opts
 */
export async function createDb({ url, dataDir, memory = false } = {}) {
  let query;
  let close;

  if (url) {
    const pool = new pg.Pool(poolConfig(url));
    // Poolers close idle connections. Without a listener, pg re-throws that as an uncaught 'error'
    // event and kills the process (a whole serverless instance); the pool simply reconnects instead.
    pool.on('error', (err) => console.error('Idle database connection error:', err.message));
    query = (sql, params = []) => pool.query(sql, params);
    close = () => pool.end();
  } else {
    // Loaded lazily so serverless deployments (which always set DATABASE_URL) never load the WASM.
    const { PGlite } = await import('@electric-sql/pglite');
    if (!memory) fs.mkdirSync(dataDir, { recursive: true }); // PGlite does not create parent folders
    const lite = new PGlite(memory ? undefined : dataDir);
    await lite.waitReady;
    query = (sql, params = []) => lite.query(sql, params);
    close = () => lite.close();
  }

  await applySchema(query);

  return { query, close };
}

/**
 * Connection settings for `pg`.
 *  - TLS is on for every non-local host (Supabase, Neon, ... require it). Their certificate chains are
 *    signed by the provider's own CA, which Node does not trust by default, so the connection is
 *    encrypted but the server certificate is not verified. Set DATABASE_SSL=off to disable TLS.
 *  - `sslmode` is stripped from the URL: `pg` lets URL parameters override the `ssl` option, which
 *    would silently undo the setting above.
 *  - Serverless platforms start many short-lived instances; keep each one to a single connection and
 *    let the provider's pooler (Supabase "transaction pooler", port 6543) multiplex them.
 */
export function poolConfig(url) {
  let connectionString = url;
  let ssl = false;
  try {
    const u = new URL(url);
    const local = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(u.hostname);
    ssl = !local && u.searchParams.get('sslmode') !== 'disable' && process.env.DATABASE_SSL !== 'off';
    u.searchParams.delete('sslmode');
    connectionString = u.toString();
  } catch {
    /* not a parseable URL: hand it to pg unchanged and let it report the problem */
  }
  return {
    connectionString,
    ssl: ssl ? { rejectUnauthorized: false } : false,
    max: process.env.VERCEL ? 1 : 5,
    connectionTimeoutMillis: 10_000,
    idleTimeoutMillis: 10_000,
  };
}
