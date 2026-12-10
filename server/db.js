// Database layer.
//
// One SQL dialect (PostgreSQL) for every environment:
//   - DATABASE_URL set   -> real Postgres through `pg` (production: Neon, Supabase, Render, ...)
//   - DATABASE_URL unset -> PGlite, an embedded Postgres (WASM) that persists to DATA_DIR.
//                           Zero install for reviewers; tests use its in-memory mode.
// Both expose the same `query(sql, params) -> { rows }` shape, so no route code cares which is used.
import fs from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import pg from 'pg';

const SCHEMA = `
create table if not exists users (
  id    text primary key,
  email text unique not null,
  name  text not null
);

create table if not exists documents (
  id         text primary key,
  owner_id   text not null references users(id) on delete cascade,
  title      text not null default 'Untitled document',
  content    text not null default '',
  version    integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists shares (
  document_id text not null references documents(id) on delete cascade,
  user_id     text not null references users(id) on delete cascade,
  role        text not null check (role in ('viewer', 'editor')),
  created_at  timestamptz not null default now(),
  primary key (document_id, user_id)
);

create index if not exists shares_user_idx on shares(user_id);
create index if not exists documents_owner_idx on documents(owner_id);
`;

/**
 * @param {{ url?: string, dataDir?: string, memory?: boolean }} opts
 */
export async function createDb({ url, dataDir, memory = false } = {}) {
  let query;
  let close;

  if (url) {
    const pool = new pg.Pool({ connectionString: url, max: 5 });
    query = (sql, params = []) => pool.query(sql, params);
    close = () => pool.end();
  } else {
    if (!memory) fs.mkdirSync(dataDir, { recursive: true }); // PGlite does not create parent folders
    const lite = new PGlite(memory ? undefined : dataDir);
    await lite.waitReady;
    query = (sql, params = []) => lite.query(sql, params);
    close = () => lite.close();
  }

  // Multi-statement DDL: run statement by statement so both drivers behave identically.
  for (const statement of SCHEMA.split(';').map((s) => s.trim()).filter(Boolean)) {
    await query(statement);
  }

  return { query, close };
}
