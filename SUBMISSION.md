# Submission: Collab Docs (Ajaia Full Stack Product Engineer assignment)

**Candidate:** Ameer Sultan

## Links

- **Live product:** https://document-editor-app-beta.vercel.app (Vercel + Supabase Postgres)
- **Walkthrough video (3-5 min):** `VIDEO_URL_TO_BE_ADDED`
- **Source:** this folder (Drive) and https://github.com/Ameer3716/Document_Editor_App
- **Also read:** `README.md` (run / API / limits), `ARCHITECTURE.md` (decisions), `AI_WORKFLOW.md` (how AI was used and checked)

## Contents

1. [Review in two minutes](#1-review-in-two-minutes)
2. [What is included](#2-what-is-included)
3. [What works, what does not](#3-what-works-what-does-not)
4. [High-level design (HLD)](#4-high-level-design-hld)
5. [Low-level design (LLD)](#5-low-level-design-lld)
6. [Capacity and cost estimate](#6-capacity-and-cost-estimate)
7. [Verification](#7-verification)
8. [Next steps](#8-next-steps)

---

## 1. Review in two minutes

You can **create your own account** on the sign-in screen (email + password), or use one of three **one-click demo accounts** (no password). Demo accounts can only ever sign in those three seeded users.

| Demo user | Email | In the seed data |
|---|---|---|
| Alice Anderson | alice@example.com | Owns *Welcome to Collab Docs* and *Q1 planning notes* |
| Bob Brown | bob@example.com | **Editor** on *Welcome…*; owns a private document nobody else can open |
| Carol Chen | carol@example.com | **View-only** on both of Alice's documents |

1. Sign in as **Alice**, open *Welcome to Collab Docs*, press **Share**: change a role, set an expiry, add or remove people, open **Activity**.
2. Sign in as **Bob** (can edit, no Share button) and **Carol** (read-only, no toolbar) in turn.
3. **Stretch feature (role-based sharing beyond basic access):** register a second account, then as Alice share a document with it as **Manager** for 7 days. As that account you can edit and open Share, but you can only hand out *Can edit* / *View only*, other managers and the owner are locked, and every change appears in Activity. Demote it while it is typing and its next save explains that access changed.
4. Import a file from `samples/` (`.md`, `.txt`, `.docx`) with **Import file** on the document list.

Run it yourself (Node 20+, no database or account needed):

```bash
npm install
npm run build
npm start          # http://localhost:3001  (embedded Postgres, auto-seeded)
npm test           # 52 tests, about 15 s
```

## 2. What is included

| File / folder | What it is |
|---|---|
| `README.md` | Setup, features, API summary, deployment, known limits |
| `ARCHITECTURE.md` | What was prioritised and why, trade-offs, what is next |
| `AI_WORKFLOW.md` | Tools used, where AI helped, what was rejected or fixed, how it was verified |
| `SUBMISSION.md` | This file (HLD, LLD, capacity and cost) |
| `server/` | Express API: routes, permissions, auth, passwords, import, sanitization, database layer, seed |
| `client/` | React + TipTap editor UI (Vite) |
| `test/` | 52 automated tests in 7 files |
| `samples/` | `.md`, `.txt`, `.docx` files to try the import |
| `scripts/bench.mjs` | The small load script behind the numbers in section 6 |
| `docs/screenshots/` | Screenshots taken from the running app |
| `docs/design/` | The design prompts the interface was mocked up from (AI workflow evidence) |
| `api/index.js`, `vercel.json` | Vercel serverless entry point and configuration |
| `.env.example` | Every configuration variable, all optional |
| `package.json`, `package-lock.json`, `vite.config.js` | Project definition |

## 3. What works, what does not

**Works end to end**

- **Documents:** create, rename, edit, autosave, reopen. Rich text: bold, italic, underline, H1-H3, bulleted and numbered lists, undo/redo. A visible save state; formatting survives a refresh.
- **File upload:** `.txt`, `.md`, `.docx` (max 2 MB) become a new editable document. Types and size are checked on the server with clear errors.
- **Sharing:** four roles (owner, manager, editor, viewer), time-limited access, an activity log, owned and shared lists with role badges. Enforced on the server (no access gives 404, not enough permission gives 403).
- **Accounts:** register and sign in with email and password; hashed passwords, expiring sessions, lockout after repeated failures.
- **Persistence and concurrency:** PostgreSQL; stale saves are rejected with *Load latest / Keep mine*; open pages pick up other people's edits and access changes within about 6 seconds.
- **Quality:** input validation and JSON errors on every route, HTML sanitization, security headers, a production-path test suite, an upgrade test for existing databases.

**Partial or not built (deliberately)**

- No live co-editing (cursors / CRDT): collaboration is "save safely, notice changes within seconds".
- No email verification, password reset or MFA (they need an email service); sign-in lockout is per account, not per IP; ownership cannot be transferred.
- Sharing needs the person to already have an account (no invite emails).
- Word import keeps text, headings, emphasis and lists; images and tables are not imported. Legacy `.doc` is unsupported.
- No comments, version history or export.
- The poll and save payloads are larger than they need to be (see section 6; this is the main cost lever).

---

## 4. High-level design (HLD)

### 4.1 Goals that shaped it

1. A reviewer can run it in two minutes with nothing installed but Node.
2. Permissions are enforced on the server, in one place, and tested.
3. No silent data loss when two people edit.
4. Deployable on free tiers and honest about where it stops scaling.

### 4.2 System context

```
 Browser (React + TipTap)                           Operator / reviewer
        |  HTTPS: static files, JSON under /api            |
        v                                                  v
 +------------------------------ Vercel ---------------------------------+
 |  CDN: built client (dist/)                                             |
 |  Rewrite  /api/*  ->  one serverless function (api/index.js)           |
 |      Express app: auth -> permissions -> routes -> sanitize -> SQL     |
 +------------------------------+-----------------------------------------+
                                | pg driver over TLS, 1 connection per instance
                                v
                  Supabase Postgres (transaction pooler, port 6543)
                  tables: users, documents, shares, share_events
                  row level security ON, no policies (REST API locked out)
```

Local and test environments use the same Express app with an **embedded PGlite** database (Postgres compiled to WebAssembly) behind the same `query(sql, params)` interface, so there is one SQL dialect everywhere.

### 4.3 Main components

| Component | Responsibility |
|---|---|
| **Client** (React 19, TipTap v3, Vite) | Editor, document list, share dialog, sign-in. Hash router. Draws controls from the `permissions` the server returns. |
| **API** (Express 5) | Auth, document CRUD with optimistic concurrency, import, sharing, audit log. |
| **Permissions** (`server/permissions.js`) | The only definition of what each role may do. Pure functions. |
| **Database layer** (`server/db.js`) | `pg` in production, PGlite locally; idempotent schema that upgrades old databases in place. |
| **Sanitizer** (`server/sanitize.js`) | Allow-list of the elements the editor can produce; applied on every write. |
| **Importer** (`server/importer.js`) | `.txt` / `.md` / `.docx` to sanitized HTML (`marked`, `mammoth`). |

### 4.4 Key flows

**Open and edit**

```
open page -> GET /documents/:id -> {document, permissions, shares?}
type      -> debounce 0.7 s -> PATCH /documents/:id {content, version}
              server: getAccess -> can(role,'edit') -> UPDATE ... WHERE version = $2
              ok  -> new version     409 -> banner: Load latest | Keep mine
idle      -> every 6 s: GET /documents/:id; adopt if newer and nothing unsaved
```

**Share**

```
owner/manager -> POST /documents/:id/shares {email, role, expiresInDays}
   permissions: role must be in grantableRoles(actor); target must be manageable
   upsert share, write share_events row, return {shares, events}
no access / expired -> getAccess returns null -> 404 (existence is not revealed)
```

**Sign in**

```
POST /auth/login {email,password} -> scrypt verify (same cost if the email is unknown)
   -> 5 failures in 15 min lock the account 5 min (429)
   -> signed token {sub, iat, exp: +7 days}; the client sends it as a Bearer header
POST /auth/demo {email} -> only users with is_demo = true, only if DEMO_LOGIN is on
```

### 4.5 Deployment topology

- **Static client** on the Vercel CDN; **API** as one serverless function pinned to Tokyo (`hnd1`), next to a Supabase project in `ap-northeast-1`.
- **Auto-deploy** on every push to `main`. The schema runs at function start; it is idempotent, so a deploy upgrades the live database safely.
- **Secrets:** `DATABASE_URL` and `SESSION_SECRET` live only in Vercel's environment settings.
- **Per-instance pool of 1 connection** (`max: 1` on Vercel) so many function instances do not exhaust the database's connection limit.

### 4.6 Non-functional properties

| Concern | How it is handled |
|---|---|
| Security | scrypt password hashes; signed expiring tokens; server-side authorization on every route; HTML sanitized on write (documents render in other people's browsers); CSP and `nosniff`; `no-store` on API responses; RLS enabled on every table; uniform error messages for sign-in. |
| Data safety | Version check on every save; cascading deletes; schema changes are additive and idempotent. |
| Reliability | Stateless function (no in-memory state), so any instance can serve any request; a failed save keeps the unsaved text and offers a retry. |
| Observability | Unexpected errors are written to the platform log and the client only sees a generic 500. No metrics or tracing (see next steps). |
| Privacy | Existence of a document is not revealed to people without access (404). |

### 4.7 Trade-offs

| Decision | Why | Cost |
|---|---|---|
| Autosave + version check, not real-time co-editing | CRDT/OT is a project by itself | Simultaneous edits conflict instead of merging |
| Polling every 6 s, not WebSockets | One less moving part; fits serverless | Up to 6 s delay and **extra bandwidth** (section 6) |
| HTML as the stored format | Round-trips the editor; simple | Must be sanitized (done) |
| One Postgres everywhere (PGlite locally) | Same SQL in dev, test and prod | WebAssembly database is slower than native |
| Stateless signed tokens | Works on serverless without a session store | No server-side logout before expiry |
| Row level security on, no policies | The database REST API is exposed by Supabase; this denies it | Only the server (table owner) can read data |

---

## 5. Low-level design (LLD)

### 5.1 Module map

```
server/
  index.js        local entry: config, DB, seed, listen
  app.js          routes, getAccess(), serializers, error handler
  permissions.js  role x action matrix, grantableRoles, canManageRole, permissionsFor
  auth.js         register, login (lockout), demoLogin, token issue/verify, requireUser
  passwords.js    scrypt hash/verify, dummy verify for unknown emails
  errors.js       HttpError
  db.js           createDb (pg | PGlite), poolConfig, SCHEMA list, applySchema
  seed.js         demo users/documents (idempotent), flags existing demo users
  sanitize.js     HTML allow-list, title cleaning
  importer.js     .txt/.md/.docx -> HTML, size and type checks
api/index.js      Vercel entry: lazy init of db + app, clear error if env is missing
client/src/
  App.jsx         hash router, session
  api.js          fetch wrapper, token storage, ApiError, 401 handler
  roles.js        labels, expiry formatting (what each role may DO comes from the server)
  components/     Login, DocList, Editor (+Toolbar, SaveStatus), ShareDialog, Header, Avatar, Icons
```

### 5.2 Data model

```sql
users(id text PK, email text UNIQUE, name text,
      password_hash text NULL, is_demo boolean, failed_logins int,
      last_failed_at timestamptz, locked_until timestamptz, created_at timestamptz)

documents(id text PK, owner_id -> users, title text, content text,
          version int, created_at, updated_at)            -- one owner per document

shares(document_id -> documents, user_id -> users,
       role text CHECK (role IN ('manager','editor','viewer')),
       expires_at timestamptz NULL, created_at,
       PRIMARY KEY (document_id, user_id))                 -- never contains the owner

share_events(id bigint identity PK, document_id -> documents, actor_id -> users,
             target_id -> users, action CHECK (granted|changed|revoked),
             role text, expires_at timestamptz, created_at)

indexes: shares(user_id), documents(owner_id), share_events(document_id, created_at DESC)
```

- All foreign keys cascade on delete: deleting a document removes its shares and audit rows.
- **Schema as 19 idempotent statements** (`CREATE ... IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS`, a `DO` block that widens the role check once). The same list creates a fresh database and upgrades the previous release's database in place. A test applies the old schema with data, upgrades, and checks that no row is lost and the result equals a fresh install.

### 5.3 Access control

`getAccess(docId, userId)` is one SQL statement that returns the document plus the caller's role:

```sql
select d.*, o.name, o.email,
       case when d.owner_id = $2 then 'owner' else s.role end as role
from documents d join users o on o.id = d.owner_id
left join shares s on s.document_id = d.id and s.user_id = $2
                  and (s.expires_at is null or s.expires_at > now())
where d.id = $1
```

A share past its `expires_at` is simply not joined, so **expired access is no access**. A null role means the route answers 404.

| Action | owner | manager | editor | viewer | no access |
|---|---|---|---|---|---|
| read | yes | yes | yes | yes | 404 |
| edit / rename | yes | yes | yes | 403 | 404 |
| see people and activity | yes | yes | 403 | 403 | 404 |
| share / change / remove people | yes | only roles below manager | 403 | 403 | 404 |
| make someone a manager | yes | 403 | 403 | 403 | 404 |
| delete document | yes | 403 | 403 | 403 | 404 |

**Escalation rules** (`permissions.js`): an actor may grant a role only if it is strictly below their own, and may change or remove only people strictly below them. So a manager cannot create managers, promote themselves, or touch another manager or the owner. Role lookups use own-property checks, so inputs such as `constructor` or `__proto__` grant nothing.

### 5.4 API reference

All JSON. Errors are `{ "error": "message" }`. Everything except the first group needs `Authorization: Bearer <token>`.

| Method and path | Purpose | Success | Typical errors |
|---|---|---|---|
| `GET /api/health` | Liveness (no database) | 200 | |
| `GET /api/config` | Upload limits, `demoLogin`, `signUp` flags | 200 | |
| `POST /api/auth/register` | `{name,email,password}` create account | 201 `{token,user}` | 400 validation, 403 sign-up off, 409 email exists |
| `POST /api/auth/login` | `{email,password}` | 200 `{token,user}` | 400, 401 generic, 429 locked |
| `GET /api/auth/users` | List demo accounts | 200 | 404 if demo off |
| `POST /api/auth/demo` | `{email}` one-click demo account | 200 | 404 not a demo account / off |
| `GET /api/me` | Current user | 200 | 401 |
| `GET /api/documents` | `{owned, shared}` with role, permissions, shareCount | 200 | |
| `POST /api/documents` | Create (optional title/content) | 201 | |
| `POST /api/documents/import` | Multipart `file` (`.txt .md .docx`, 2 MB) | 201 | 400 empty, 413 too large, 415 wrong type, 422 unreadable |
| `GET /api/documents/:id` | `{document, shares}` (shares only for owner/manager) | 200 | 404 |
| `PATCH /api/documents/:id` | `{title?, content?, version}` | 200 | 400, 403, 404, 409 stale |
| `DELETE /api/documents/:id` | Owner only | 204 | 403, 404 |
| `GET /api/documents/:id/sharing` | `{shares, events}` | 200 | 403, 404 |
| `POST /api/documents/:id/shares` | `{email, role, expiresInDays?}` grant, change or renew | 201 `{shares, events}` | 400, 403 escalation, 404 no such user |
| `DELETE /api/documents/:id/shares/:userId` | Remove a share | 200 `{shares, events}` | 403, 404 |

`expiresInDays`: omitted keeps the current expiry; `null` means never; `1` to `365` sets it.

### 5.5 Authentication internals

- **Password:** `scrypt$N=16384$r=8$p=1$<salt>$<hash>`; 16-byte random salt, 64-byte key, constant-time compare. Cost parameters are stored with the hash so they can be raised later. Length 8 to 128.
- **Unknown email:** a dummy hash is verified so timing and message match a wrong password.
- **Token:** `v1.<base64url {sub, iat, exp}>.<HMAC-SHA256 signature>`; verified in constant time; 7-day expiry; rejects forged, altered, expired, wrong-secret and legacy-format tokens; a token for a deleted user fails at `requireUser`.
- **Lockout:** counts failures only inside a 15-minute window; the 5th failure sets `locked_until = now() + 5 min`; a success resets the counters. All timing uses the database clock.
- **Demo accounts:** `is_demo` users have no password (`password_hash` null), so the password form can never sign in to them; the seed flags existing demo users on already-deployed databases.

### 5.6 Editing, autosave and concurrency (client)

```
saved --type--> dirty --0.7 s--> saving --ok--> saved
                                   |--409--> conflict  (Load latest | Keep mine)
                                   |--403--> reload what you may still see, banner "access changed"
                                   |--404--> banner "no longer have access"
                                   |--other-> error (edits kept, retry)
```

- Saves go through a **single-file queue**, so requests never overlap and each carries the version returned by the previous one.
- The server updates `WHERE id = $1 AND version = $2` and bumps the version; zero rows updated means someone else saved first (409).
- The idle poll runs only when nothing is unsaved and the tab is visible, so it can never overwrite local typing.

### 5.7 Validation and error model

- 2 MB JSON body limit; upload type and size checks; titles trimmed and length-capped; `version` must be an integer; unknown roles, bad expiries and malformed JSON return specific 400s.
- One error handler maps `HttpError`, import errors, upload errors and parse errors to clean JSON; anything else is a generic 500 and the details go to the server log only.

### 5.8 Test strategy (52 tests, `node:test`)

| File | Covers |
|---|---|
| `api.test.js` (10) | Save/reopen with formatting, sharing and revocation, validation, stale saves, sanitization, import, bad uploads, malformed requests |
| `permissions.test.js` (5) | The role x action matrix and escalation rules, exhaustively, without a server |
| `roles.test.js` (9) | The matrix over HTTP, manager limits, immediate demotion, expiry, audit trail |
| `auth.test.js` (13) | Hashing, token expiry/tampering (injected clock), registration validation, login, lockout window, demo boundary, deployment switches |
| `migration.test.js` (7) | Upgrade of the previous release's database over the real `pg` wire protocol; equals a fresh install; app works afterwards |
| `pg-driver.test.js` (5) | Real `pg` driver, schema, row level security, idempotent and concurrent seeding, the Vercel handler end to end |
| `vercel-loader.test.js` (3) | Server entry points load without `require()` of ES modules (the Vercel loader cannot); sanitizer neutralises advisory-shaped input |

---

## 6. Capacity and cost estimate

This section separates **measured** numbers from **assumptions**. Prices are from the vendors' public pages at the time of writing and change often; check them before relying on the dollar figures.

### 6.1 How many requests per second per user

The client generates two kinds of regular traffic (see `Editor.jsx`):

| Behaviour | Rate |
|---|---|
| Open tab, nothing unsaved (poll) | 1 request / 6 s = 0.167 req/s |
| Actively typing (autosave) | about 1 request / 3 s = 0.33 req/s |

Assume a session is 75% idle/reading and 25% typing, plus 10% for opening documents, sharing and sign-in:
`(0.75 x 0.167 + 0.25 x 0.33) x 1.10 = 0.23`, rounded up to **0.25 requests per second per concurrent user** (one request every 4 seconds). That is 900 requests per user-hour.

**Peak requests per second = 0.25 x peak concurrent users.** Assuming peak concurrency is 20% of daily active users (DAU):

| Daily active users | Peak concurrent | Peak requests/s |
|---:|---:|---:|
| 10 (reviewers) | 2 | 0.5 |
| 200 (small team) | 40 | 10 |
| 2,000 | 400 | 100 |
| 20,000 | 4,000 | 1,000 |

### 6.2 Measured performance

**Local, one Node process, embedded database, 8 concurrent clients, 4 s each** (`node scripts/bench.mjs http://localhost:3001`):

| Endpoint | Throughput | p50 | p95 |
|---|---:|---:|---:|
| `GET /api/health` (no database) | 3,300 req/s | 2 ms | 5 ms |
| `GET /api/documents` (list) | 381 req/s | 19 ms | 28 ms |
| `GET /api/documents/:id` (open / poll) | 460 req/s | 17 ms | 20 ms |
| `PATCH /api/documents/:id` (autosave, 2 KB body) | 324 req/s | 24 ms | 29 ms |
| `POST /api/auth/login` (scrypt, 4 concurrent) | 56 req/s | 70 ms | 87 ms |

A single password check costs about **43 ms of CPU**, so sign-in is deliberately the most expensive operation (about 23 sign-ins per second per CPU thread); everything else is cheap. The embedded database shares the process, so these numbers are a floor for the app code, not a forecast for Supabase.

**Live deployment (Vercel Tokyo + Supabase Tokyo), measured from a laptop in Pakistan, 4 concurrent, 4 s each:**

| Endpoint | p50 | p95 |
|---|---:|---:|
| `GET /api/health` (no database) | 341 ms | 691 ms |
| `GET /api/documents` | 354 ms | 457 ms |
| `GET /api/documents/:id` | 360 ms | 412 ms |
| `PATCH /api/documents/:id` | 361 ms | 385 ms |

The no-database request already takes about 340 ms, so almost all of the latency is the **network round trip to Tokyo**. Reading or saving adds only about **13 to 20 ms** for the function and the database. Placing the region near users matters more than any tuning. (The live site was only lightly probed, a few hundred requests in total, so as not to disturb reviewers; **no high-load test was run against Supabase**.) The first request after a deploy took 1.4 s because the new function instance ran the 19 schema statements; that happens once per cold start.

### 6.3 Where it would bottleneck

| Limit | Estimate | Note |
|---|---|---|
| Application CPU | Not the limit: about 5 ms of CPU per request (assumed), 45 ms per sign-in | Functions scale out horizontally |
| Database connections | In flight = rps x server time. 1,000 rps x 0.04 s = **about 40 simultaneous queries**, one connection per active function instance | The first thing to check against the Supabase pooler limit before about 500 rps |
| Database CPU/IO | Each request is 1 to 3 indexed primary-key queries (about 1 ms) | Fine on a small instance to roughly the low thousands of rps; **not load-tested** |
| **Bandwidth** | A 20 KB document is re-sent on every poll and every save | **The real constraint**, see below |
| Sign-in bursts | 56/s on the test machine | Acceptable; a login storm needs per-IP rate limiting (not built) |

### 6.4 The bandwidth finding

I measured response sizes: a seed document is 1.3 KB, a **20 KB document returns 20,503 bytes on every poll**, even when nothing changed. A save also returns the whole document, and the server reads the document body from the database **twice** per save (once to check access, once to return the result). Per active user-hour:

| Traffic | Per user-hour |
|---|---:|
| Polls: 450 x 20.5 KB (to the browser, and from the database) | 9.2 MB |
| Saves: 300 x 20.5 KB to the browser | 6.2 MB |
| Saves: 300 x 2 x 20.5 KB from the database | 12.3 MB |
| **To the browser** | **about 15 MB** |
| **From the database to the function** | **about 21 MB** |

### 6.5 Monthly cost

**Method.** User-hours per month = DAU x hours/day x 22 working days (10 reviewers at 30 min/day; the others 1 h/day). Requests = user-hours x 900. Vercel usage = invocations ($0.60 per million) + Active CPU (from $0.128/h, 5 ms per request assumed) + provisioned memory (from $0.0106 per GB-hour, 2 GB for 40 ms per request assumed) + data transfer beyond 1 TB ($0.15/GB). Vercel Pro is $20/month and includes $20 of usage credit. Supabase Pro is $25/month with 250 GB egress included, then $0.09/GB. Hobby and Free limits: Vercel Hobby 1M invocations and 4 h Active CPU a month and non-commercial use; Supabase Free 500 MB database, 5 GB egress, projects pause when idle.

| Daily active users | Requests / month | Peak req/s | DB egress / month | Vercel (as built) | Supabase (as built) | **Total as built** | **After the two fixes** |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 10 | 0.1 M | 0.5 | 2.4 GB | $0 (Hobby) | $0 (Free) | **$0** | $0 |
| 200 | 4.0 M | 10 | 95 GB | $20 (usage $4 is inside the credit) | $25 (Pro, egress over the free 5 GB) | **about $45** | about $45 (or about $20 if the free Supabase tier is acceptable) |
| 2,000 | 39.6 M | 100 | 947 GB | about $40 (usage $40) | $25 + $63 egress + compute upgrade (assumed $15 to $30) | **about $145 to $160** | about $85 |
| 20,000 | 396 M | 1,000 | 9.5 TB | about $1,270 (of which about $865 is data transfer over 1 TB) | $25 + $830 egress + compute (assumed $100 to $400) | **about $2,200 to $2,500** | about $525 to $825 |

The **compute add-on prices for Supabase at 2,000 and 20,000 DAU are my assumption, not a quote.** At 20,000 DAU (about 1,000 requests per second sustained) an always-on server or container would likely beat per-request serverless billing and should be priced against it.

**The two fixes** ("after the two fixes" column), both small and not yet made:

1. **Cheap polling:** return only `{version, role, permissions}` (or answer `304 Not Modified` using the version as an ETag) and fetch the full document only when the version changed.
2. **Leaner reads and writes:** the access check should not read the document body, and a save should return only `{version, updatedAt}` rather than the whole document.

Together they cut traffic from about 21 MB to about 0.3 MB per user-hour (about 98% less) and remove the egress and data-transfer lines almost entirely, so the bill is about 40% lower at 2,000 DAU and about 70% lower at 20,000 DAU.

**What stays small at every size:** storage (assuming 5 documents of 20 KB per user, 20,000 registered users is about 2 GB, within Pro's 8 GB), function invocations ($0.60 per million), and CPU.

**Sources for prices:** [Supabase pricing](https://supabase.com/pricing), [Supabase billing](https://supabase.com/docs/guides/platform/billing-on-supabase), [Vercel Hobby plan](https://vercel.com/docs/plans/hobby), [Vercel Functions pricing](https://vercel.com/docs/functions/usage-and-pricing), [Vercel pricing](https://vercel.com/pricing).

---

## 7. Verification

| What | Result |
|---|---|
| Automated tests | 52 of 52 pass, about 15 s, no external services |
| Real browser (headless Chrome, scripted) | 13 earlier flow checks and 35 new ones pass: register and sign in through the UI, wrong password, demo shortcut, viewer and editor views, manager flow with expiry and activity, demotion mid-edit, 375 px layout without horizontal scroll. The only console errors are the 401 and 403 the script provokes on purpose. |
| Upgrade of an existing database | Tested with the previous schema and data (also against the real `pg` driver); no rows lost, equals a fresh install; the test fails if the migration step is removed. |
| **Live deployment after the push** | The existing seed documents and shares survived the in-place upgrade; registering, signing in, a wrong password (401), granting Manager with an expiry, the manager's limits (403 on creating a manager and on deleting), the audit trail and a forged old-format token (401) all behave as designed (15 of 15 checks). Row level security is on for all four tables, and the role constraint includes `manager`. |
| Not verified | Behaviour under high load against Supabase; accessibility with a screen reader (checked structurally); contrast measured by eye; the `Dockerfile` idea was dropped from the package because it was never built. |

## 8. Next steps

1. **Cheap polling and lean saves** (section 6.5): the largest cost and bandwidth win, about 98% less traffic.
2. Per-IP rate limiting and a password reset flow (needs an email provider).
3. Presence and live cursors, or a CRDT, if real-time co-editing is wanted.
4. Comments, version history, export to PDF/Markdown.
5. Ownership transfer; invite emails for people without an account.
6. Metrics and tracing (request rate, p95, error rate) and a real load test against a staging Supabase project.

**AI use in short:** Claude Code wrote most of the code under my direction; Gemini produced design mockups only. I rejected or fixed several first drafts, and found the Vercel-only ES-module crash and an IPv6-only database host by deploying and testing. Full account, including defects found and what was not verified, in `AI_WORKFLOW.md`.
