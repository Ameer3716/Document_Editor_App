# Submission: Collab Docs (Ajaia Full Stack Product Engineer assignment)

**Candidate:** Ameer Sultan

## Links

- **Live product:** https://document-editor-app-beta.vercel.app (Vercel + Supabase Postgres, free tiers)
- **Walkthrough video (3-5 min):** `VIDEO_URL_TO_BE_ADDED` (also in `VIDEO_URL.txt`)
- **Source:** this Drive folder, and https://github.com/Ameer3716/Document_Editor_App

## Contents

1. [Review in two minutes](#1-review-in-two-minutes)
2. [Requirements and status](#2-requirements-and-status)
3. [Project layout](#3-project-layout)
4. [Functional and non-functional requirements, mapped](#4-functional-and-non-functional-requirements-mapped)
5. [System design: HLD and LLD, with design patterns](#5-system-design)
6. [Security](#6-security)
7. [Database design and indexing](#7-database-design-and-indexing)
8. [Capacity, compute and cost estimate](#8-capacity-compute-and-cost-estimate)
9. [Verification, limits and next steps](#9-verification-limits-and-next-steps)

---

## 1. Review in two minutes

Create your own account on the sign-in screen (email + password), or use a **one-click demo account** (no password; these can only ever sign in the three seeded users).

| Demo user | Email | In the seed data |
|---|---|---|
| Alice Anderson | alice@example.com | Owns *Welcome to Collab Docs* and *Q1 planning notes* |
| Bob Brown | bob@example.com | **Editor** on *Welcome...*; owns a private document nobody else can open |
| Carol Chen | carol@example.com | **View-only** on both of Alice's documents |

1. Sign in as **Alice**, open *Welcome to Collab Docs*, press **Share**: change a role, set an expiry, add or remove people, open **Activity**.
2. Sign in as **Bob** (can edit, no Share button), then **Carol** (read-only, no toolbar).
3. **Optional feature, role-based sharing:** register a second account, then as Alice share a document with it as **Manager** for 7 days. That account can edit and share, but only hand out *Can edit* / *View only*; it cannot touch the owner or other managers; every change shows in Activity.
4. **Import file** on the document list with a file from `samples/` (`.md`, `.txt`, `.docx`) creates a new document; **Import file** in an open document's toolbar inserts a file at the cursor of that draft.

Run locally (Node 20+, no database or account needed; details in `README.md`):

```bash
npm install && npm run build && npm start     # http://localhost:3001, embedded Postgres, auto-seeded
npm test                                      # 61 tests, about 15 s
```

---

## 2. Requirements and status

### 2.1 Necessary (required by the brief)

| # | Requirement from the brief | Status | How / where |
|---|---|---|---|
| R1 | Create, rename, edit, save and reopen a document | Done | `routes/documents.js`, `services/documents.js`, `Editor.jsx` (autosave) |
| R1a | Rich text: bold, italic, underline, headings, bulleted and numbered lists | Done | TipTap toolbar; same elements allowed by `sanitize.js` |
| R2 | File upload that is product-relevant; limit types and say so in UI and README | Done, with two of the brief's three example behaviours | `.txt`, `.md`, `.docx` (2 MB) become a **new editable document**, and can also be **imported into an existing draft** at the cursor; the UI hint and the button tooltip list the types; README states them |
| R3 | Sharing: a document owner, a way to grant another user access, owned vs shared visibly distinct | Done | one owner per document, share dialog, separate "My documents" and "Shared with me" lists, with role badges |
| R3a | Seeded or lightweight users so reviewers can test sharing | Done | 3 demo accounts + real sign-up |
| R4 | Persistence: documents survive refresh, formatting preserved, shared access demonstrable | Done | PostgreSQL; content stored as sanitized HTML |
| R5a | Clear setup and run instructions | Done | `README.md` |
| R5b | A working deployment reviewers can access | Done | live URL above |
| R5c | Basic validation and error handling | Done | every route validates input; one error handler returns clean JSON |
| R5d | At least one meaningful automated test | Done | 61 tests, `npm test` |
| R5e | Short architecture note (what was prioritised and why) | Done | `ARCHITECTURE.md` |
| R6 | AI workflow note: tools used, where AI sped things up, what was changed or rejected, how it was verified | Done | `AI_WORKFLOW.md` |
| R7 | 3-5 minute walkthrough video | **To record** | link goes in the placeholder above and in `VIDEO_URL.txt` |
| R8 | Deliverables: source, README, architecture note, AI note, SUBMISSION.md, live URL, text file with the video URL, screenshots | Done, except the video link | all in this folder |
| R9 | State what works, what is incomplete, what comes next; test accounts | Done | sections 1, 3 and 9 |
| R10 | Constraint: reviewers must not need to pay for anything | Met | free tiers online; zero-install embedded Postgres locally |

### 2.2 Optional stretch (the brief asks for at most one small enhancement)

| Optional item | Status |
|---|---|
| Role-based sharing permissions beyond basic access | **Done**: Manager role, per-person expiry, audit log, no-escalation rule |
| Real-time collaboration indicators | Not built (open pages pick up other people's edits and access changes within about 6 s by polling; no presence indicators) |
| Commenting or suggestion mode | Not built |
| Document version history | Not built (the `version` counter is the natural base for it) |
| Export to PDF or Markdown | Not built |

Beyond the brief: real email + password accounts (hashed passwords, lockout, HttpOnly cookie session), an upgrade path for existing databases, and the security work in section 6.

---

## 3. Project layout

```
collab-docs/
|-- README.md                  setup, features, API summary, deployment, known limits
|-- ARCHITECTURE.md            what was prioritised and why, trade-offs, what is next
|-- AI_WORKFLOW.md             AI tools used, what was rejected or fixed, how it was verified
|-- SUBMISSION.md              this file
|-- VIDEO_URL.txt              the walkthrough video link
|-- .env.example               every configuration variable (all optional)
|-- package.json, package-lock.json, vite.config.js, vercel.json
|-- api/index.js               Vercel serverless entry: lazy init of db + app
|-- server/                    Express API, layered (details below)
|-- client/src/                React + TipTap UI (Vite)
|-- test/                      61 automated tests (node:test), helpers/client.js is a cookie-aware client
|-- samples/                   .md, .txt, .docx files to try the import
|-- scripts/bench.mjs          load script behind the numbers in section 8
`-- docs/
    |-- screenshots/           8 screenshots from the running app
    `-- design/DESIGN_PROMPT.md  the design prompts the interface mockups came from (AI workflow evidence)
```

**`server/` (back end)**

| Path | Layer | Responsibility |
|---|---|---|
| `index.js` | entry | local server: read config, connect, seed, listen |
| `app.js` | **composition root** | creates repositories, services, routes and middleware and wires them together |
| `routes/auth.js` `documents.js` `sharing.js` `system.js` | HTTP adapters | parse the request, call one service, serialise the answer, set or clear the cookie |
| `services/auth.js` | use cases | register, login (lockout), demo entry, session lookup |
| `services/access.js` | policy | "may this user do this to this document?", chooses 404 vs 403 |
| `services/documents.js` `sharing.js` | use cases | document rules (validation, optimistic concurrency), sharing rules (escalation, expiry, audit) |
| `repositories/users.js` `documents.js` `shares.js` | data access | **all SQL lives here**, every statement parameterised |
| `http/session.js` | HTTP infrastructure | cookie set / clear / read, `requireUser` middleware |
| `http/security.js` | HTTP infrastructure | security headers (CSP, nosniff, HSTS), `no-store`, CSRF origin check |
| `http/errors.js` `serializers.js` | HTTP infrastructure | one error handler; row-to-JSON mappers |
| `permissions.js` | domain | role x action matrix and escalation rules (pure functions) |
| `tokens.js` `passwords.js` | domain | token sign/verify; scrypt hashing |
| `sanitize.js` `importer.js` | domain | HTML allow-list; one converter per upload type |
| `db.js` `seed.js` `errors.js` | infrastructure | pg or embedded PGlite behind one `query()`, idempotent schema; demo data; `HttpError` |

**`client/src/` (front end)**: `App.jsx` (hash router, session start-up check), `api.js` (fetch wrapper, no token handling), `roles.js` (labels and expiry text; what a role may *do* always comes from the server), and `components/`: `Login`, `DocList`, `Editor` (toolbar, autosave state machine, conflict and access-change handling), `ShareDialog`, `Header`, `Avatar`, `Icons`.

---

## 4. Functional and non-functional requirements, mapped

| Functional requirement | Non-functional quality it needs | How it is satisfied | Evidence |
|---|---|---|---|
| Edit and save documents (R1) | **Data integrity**: no silent lost updates | `version` column; `UPDATE ... WHERE id=$1 AND version=$2`; the loser gets 409 and chooses *Load latest* or *Keep mine* | `api.test.js` stale-save test |
| Edit and save (R1) | **Responsiveness** | autosave debounced 0.7 s through a single-file queue; a request needs about 13-20 ms of server time | section 8 |
| Edit and save (R1) | **Usability** | visible save state, formatting toolbar with `aria-pressed`, keyboard focus styles | screenshots, browser runs |
| Reopen and persistence (R4) | **Durability** | PostgreSQL (Supabase in production); content stored as sanitized HTML so formatting round-trips | `api.test.js`, `pg-driver.test.js` |
| Reopen and persistence (R4) | **Portability** | same SQL on pg and embedded PGlite; schema is idempotent and upgrades old databases in place | `migration.test.js` |
| File upload (R2) | **Safety of untrusted input** | extension allow-list, 2 MB cap, parsed in memory (nothing written to disk), converted output sanitized | `api.test.js` upload tests |
| File upload (R2) | **Clear failure behaviour** | 415 unsupported type, 400 empty, 413 too large, 422 unreadable, each with a message | `api.test.js` |
| Sharing (R3) | **Confidentiality** | every document route goes through `access.require`; no access gives 404 so existence is not revealed | `roles.test.js`, `permissions.test.js` |
| Sharing (R3) | **Least privilege** | four roles, role x action matrix in one file; no-escalation rule (grant and manage only strictly below your own role) | `permissions.test.js` (exhaustive) |
| Sharing (R3) | **Accountability** | insert-only `share_events` audit table shown to owners and managers | `roles.test.js` |
| Time-limited access | **Correctness under time** | expiry decided by the database clock in the access query; an expired share is not joined | `roles.test.js` |
| Accounts and sessions | **Security** | scrypt hashes, signed expiring token in an HttpOnly SameSite=Strict cookie, lockout, uniform error text | `auth.test.js`, `security.test.js` |
| All routes | **Reliability and error handling** | validation per route; one error handler; unexpected errors become a generic 500 with details only in the log | `api.test.js` malformed-request test |
| Deployment (R5b) | **Scalability and operability** | stateless function (any instance serves any request), one pooled connection per instance, region next to the database | `pg-driver.test.js` Vercel handler test |
| Deployment (R5b) | **Cost** | runs free for review; estimate for real use in section 8 | section 8 |
| Whole code base | **Maintainability and testability** | four layers with injected dependencies, one rule per file, 61 tests | section 5.3 |
| Whole code base | **Supply-chain safety** | patched `sanitize-html` pinned, parser override, a test that loads the server the way Vercel's loader does | `vercel-loader.test.js` |

---

## 5. System design

### 5.1 High-level design (HLD)

**Goals:** (1) reviewable in two minutes with nothing installed but Node; (2) permissions enforced on the server in one place and tested; (3) no silent data loss when two people edit; (4) deployable on free tiers and honest about where it stops scaling.

```
 Browser (React + TipTap)
   |  HTTPS. Static files from the CDN; JSON under /api; session in an HttpOnly cookie
   v
 +----------------------------- Vercel (region hnd1) ------------------------------+
 |  CDN: built client (dist/)                                                       |
 |  rewrite /api/*  ->  one serverless function (api/index.js, Express app)         |
 |      middleware: security headers -> origin check (CSRF) -> JSON parser          |
 |      routes -> services -> repositories                                          |
 +-------------------------------------+--------------------------------------------+
                                       | pg driver, TLS, one connection per instance
                                       v
                  Supabase Postgres (transaction pooler, ap-northeast-1)
                  users, documents, shares, share_events  (row level security ON)
```

Local and test runs use the same app with **embedded PGlite** (Postgres compiled to WebAssembly) behind the same `query(sql, params)` function, so there is one SQL dialect everywhere.

**Main flows**

```
Open and edit   GET /documents/:id -> {document, permissions, shares?}
                type -> debounce 0.7 s -> PATCH {content, version}
                  server: access.require(edit) -> UPDATE ... WHERE version = $2
                  ok -> new version     409 -> banner: Load latest | Keep mine
                idle tab: GET every 6 s, adopted only if newer and nothing unsaved

Share           POST /documents/:id/shares {email, role, expiresInDays}
                  caller must hold 'share'; role must be in grantableRoles(caller);
                  target must be strictly below the caller; upsert + audit row

Sign in         POST /auth/login -> scrypt verify (same cost for unknown emails)
                  -> Set-Cookie (HttpOnly, SameSite=Strict, Secure on HTTPS); body has the user only
                every later request carries the cookie; GET /me answers "who am I" on page load
```

**Deployment:** push to `main` auto-deploys; the idempotent schema runs when a function instance starts, so a deploy upgrades the live database safely. `DATABASE_URL` and `SESSION_SECRET` exist only in Vercel's settings.

### 5.2 Low-level design (LLD)

**Layering and dependency direction**

```
routes  ->  services  ->  repositories  ->  db.query(sql, params)
  |            |
  |            +-> permissions.js, sanitize.js, importer.js, tokens.js, passwords.js (pure helpers)
  +-> http/ (session cookie, serializers, error handler)
app.js builds every object once and passes each one what it needs.
```

**API reference** (JSON; errors are `{ "error": "message" }`; everything after the first block needs the session cookie; `POST/PATCH/DELETE` must be same-origin)

| Method and path | Purpose | Success | Typical errors |
|---|---|---|---|
| `GET /api/health`, `GET /api/config` | liveness; upload limits and feature flags | 200 | |
| `POST /api/auth/register` | `{name,email,password}`, sets cookie | 201 `{user}` | 400, 403 sign-up off, 409 exists |
| `POST /api/auth/login` | `{email,password}`, sets cookie | 200 `{user}` | 400, 401 generic, 429 locked |
| `POST /api/auth/demo`, `GET /api/auth/users` | one-click demo accounts | 200 | 404 not a demo account or switched off |
| `POST /api/auth/logout` | clears the cookie | 204 | |
| `GET /api/me` | current user | 200 | 401 |
| `GET /api/documents` | `{owned, shared}` with role, permissions, shareCount | 200 | |
| `POST /api/documents` | create | 201 | |
| `POST /api/documents/import` | multipart `file`, creates a document | 201 | 400 empty, 413, 415, 422 |
| `POST /api/documents/import/preview` | multipart `file`, returns `{title, content}` for the editor to insert; stores nothing | 200 | 400, 401, 413, 415, 422 |
| `GET /api/documents/:id` | `{document, shares}` (shares for owner and managers) | 200 | 404 |
| `PATCH /api/documents/:id` | `{title?, content?, version}` | 200 | 400, 403, 404, 409 stale |
| `DELETE /api/documents/:id` | owner only | 204 | 403, 404 |
| `GET /api/documents/:id/sharing` | people and activity | 200 | 403, 404 |
| `POST /api/documents/:id/shares` | `{email, role, expiresInDays?}` | 201 | 400, 403 escalation, 404 no such user |
| `DELETE /api/documents/:id/shares/:userId` | revoke | 200 | 403, 404 |

`expiresInDays`: omitted keeps the current expiry; `null` means never; `1` to `365` sets it.

**Access control matrix** (`permissions.js`)

| Action | owner | manager | editor | viewer | no access |
|---|---|---|---|---|---|
| read | yes | yes | yes | yes | 404 |
| edit / rename | yes | yes | yes | 403 | 404 |
| see people and activity | yes | yes | 403 | 403 | 404 |
| share / change / remove people | yes | only roles below manager | 403 | 403 | 404 |
| make someone a manager | yes | 403 | 403 | 403 | 404 |
| delete document | yes | 403 | 403 | 403 | 404 |

**Escalation rule:** an actor may grant a role only if it is strictly below their own, and may change or remove only people strictly below them. Lookups use own-property checks, so inputs such as `constructor` grant nothing.

**Access query** (`repositories/documents.js`): one statement returns the document and the caller's role. A share past `expires_at` is simply not joined, so expired access is no access.

```sql
select d.*, o.name, o.email,
       case when d.owner_id = $2 then 'owner' else s.role end as role
from documents d join users o on o.id = d.owner_id
left join shares s on s.document_id = d.id and s.user_id = $2
                  and (s.expires_at is null or s.expires_at > now())
where d.id = $1
```

**Autosave state machine (client)**

```
saved --type--> dirty --0.7 s--> saving --ok--> saved
                                   |--409--> conflict  (Load latest | Keep mine)
                                   |--403--> reload what you may still see, banner "access changed"
                                   |--404--> banner "no longer have access"
                                   |--other-> error (edits kept, retry)
```

Saves go through a single-file queue so requests never overlap and each carries the version the previous one returned. The idle poll runs only when nothing is unsaved and the tab is visible.

**Authentication internals:** password `scrypt$N=16384$r=8$p=1$salt$hash` (length 8-128, parameters stored with the hash); token `v1.<base64url {sub,iat,exp}>.<HMAC-SHA256>` valid 7 days, checked in constant time; 5 wrong passwords within 15 minutes lock the account 5 minutes (429 with `Retry-After`); an unknown email costs the same time as a wrong password; demo accounts have no password so the password form cannot sign in to them.

### 5.3 Design patterns and SOLID

| Principle | How the code follows it |
|---|---|
| **S**ingle responsibility | Each module has one reason to change: `permissions.js` (rules), `repositories/*` (SQL), `services/*` (use cases), `routes/*` (HTTP parsing), `serializers.js` (response shape), `session.js` (cookie), `sanitize.js` (HTML safety). |
| **O**pen / closed | A new upload type is one entry in the `IMPORTERS` map; a new role is data in `MATRIX` and `GRANTABLE`; a new feature is a new router mounted in `app.js`. Existing code is not edited. |
| **L**iskov substitution | The pg driver and PGlite are interchangeable behind `query(sql, params)`. The same repositories and the same tests run on both. |
| **I**nterface segregation | Dependencies are small objects: the auth service gets only `users` and `tokens`, the sharing service only `shares`, `users` and `access`, a router only the one service it calls. |
| **D**ependency inversion | Services receive repositories as arguments and never import `pg` or Express. `app.js` is the only place that creates concrete objects. `importer`, `newId` and `now` are injectable for tests. |

| Pattern | Where |
|---|---|
| Repository | `repositories/*`: all SQL behind named methods |
| Service layer | `services/*`: business rules without Express |
| Dependency injection + composition root | `createXxx({...deps})` factories wired in `app.js` |
| Strategy | `IMPORTERS` (one converter per file type); db adapter (pg or PGlite) |
| Policy | `permissions.js` and `services/access.js` |
| DTO / mapper | `http/serializers.js` |
| Middleware chain | security headers, origin check, JSON parser, error handler |
| Optimistic locking | `version` column on `documents` |
| Lazy singleton | `ready ??= init()` in `api/index.js` (one initialisation per warm instance) |

Not claimed: there are no classes (factory functions and closures instead), and the test suite drives the services through HTTP rather than with fake repositories, although the injection makes fakes possible.

---

## 6. Security

| Threat | Control | Where | Test |
|---|---|---|---|
| **XSS, token theft** | Session token lives only in an **HttpOnly** cookie. It is never in a response body, `localStorage` or JavaScript-visible state, so injected script cannot read it. | `http/session.js`, `client/src/api.js` | `security.test.js`; browser run: `document.cookie` has no session and storage is empty |
| **XSS, injection into documents** | Server-side allow-list sanitizer on every write (documents render in other people's browsers); React escapes by default; CSP `default-src 'self'` blocks inline script | `sanitize.js`, `http/security.js`, `vercel.json` | `vercel-loader.test.js` with advisory-shaped payloads |
| **CSRF** | Cookie is **SameSite=Strict**, so browsers do not send it on requests started from other sites. Second layer: every `POST/PATCH/DELETE` needs a same-origin `Origin` (or `Sec-Fetch-Site: same-origin`), else 403. No CORS headers are sent. JSON bodies need `application/json`. | `http/session.js`, `http/security.js` | `security.test.js`: forged cross-origin create, edit, delete, share and logout all refused, nothing changed |
| **SQL injection** | **Every query is parameterised** (`$1`, `$2`...). Values travel separately from the SQL text and cannot change its structure. One array parameter (`= any($1)`) replaced the only place that built placeholders. | `repositories/*`, `seed.js` | `security.test.js`: seven injection payloads against every input leave all rows unchanged and are stored verbatim; a **static guard fails the build** if any SQL template literal interpolates a value or `query()` receives a non-literal |
| **Broken access control / IDOR** | All document routes pass through `access.require`; 404 for no access; role checked per action | `services/access.js` | `roles.test.js` |
| **Privilege escalation** | Grant and manage only strictly below your own role; only the owner makes managers | `permissions.js` | `permissions.test.js` |
| **Password storage and guessing** | scrypt with per-password salt, constant-time compare, length cap 128, lockout, identical timing and wording for unknown email and wrong password | `passwords.js`, `services/auth.js` | `auth.test.js` |
| **Session cookie over the network** | `Secure` on HTTPS, `__Host-` name prefix (host-bound, path `/`, no Domain), HSTS | `http/session.js` | `security.test.js` |
| **Clickjacking, MIME sniffing** | `frame-ancestors 'none'`, `X-Content-Type-Options: nosniff` | `http/security.js` | |
| **Hostile uploads** | extension allow-list, 2 MB cap, parsed in memory, output sanitized | `importer.js` | `api.test.js` |
| **Direct database access** | Supabase's public REST API is blocked: row level security is on for every table with no policies | `db.js` | `pg-driver.test.js` |
| **Secrets** | only in environment variables; `.env.example` holds no secret | | |

**Limits stated plainly:** an XSS bug could still *act* as the signed-in user while the page is open (HttpOnly protects the token, not the session in use); a copied token stays valid until it expires because there is no server-side revocation list; there is no per-IP rate limit; the application connects to the database as the table owner rather than a restricted role; the TLS connection to Supabase is encrypted but the server certificate is not verified (Node does not trust Supabase's CA by default); there is no email verification, password reset or MFA.

---

## 7. Database design and indexing

```
 users 1 ----< documents      (documents.owner_id: exactly one owner)
 users 1 ----< shares >---- 1 documents      (shares: everyone except the owner)
 documents 1 ----< share_events >---- 2 users (actor, target)     (audit trail)
```

| Table | Columns | Keys and constraints |
|---|---|---|
| `users` | `id` text, `email`, `name`, `password_hash` (null for demo), `is_demo`, `failed_logins`, `last_failed_at`, `locked_until`, `created_at` | PK `id`; **UNIQUE** `email` (stored lower-cased by the app) |
| `documents` | `id` text, `owner_id`, `title`, `content` (sanitized HTML), `version`, `created_at`, `updated_at` | PK `id`; FK `owner_id` -> users, cascade; `version` starts at 1 |
| `shares` | `document_id`, `user_id`, `role`, `expires_at`, `created_at` | **PK (`document_id`, `user_id`)**; FKs cascade; CHECK `role in (manager, editor, viewer)`; the owner never appears here |
| `share_events` | `id` bigint identity, `document_id`, `actor_id`, `target_id`, `action`, `role`, `expires_at`, `created_at` | PK `id`; FKs cascade; CHECK `action in (granted, changed, revoked)`; insert-only |

**Design decisions**

- **Normalised (3NF):** the owner is stored once on the document, never duplicated in `shares`, so an owner cannot be revoked or demoted by accident. `share_events` deliberately copies `role` and `expires_at` as they were, because history must not change when the share does.
- **Database clock for time:** expiry, lockout and `updated_at` use `now()` in SQL, so serverless instances with different clocks cannot disagree.
- **Integrity in the database, not only the app:** primary keys, unique email, foreign keys with `ON DELETE CASCADE`, and CHECK constraints on role and action.
- **`INSERT ... ON CONFLICT`** makes registration and seeding race-free (two cold starts seeding at once cannot duplicate rows).
- **Large text:** `content` is a `text` column; PostgreSQL stores big values out of line (TOAST). The document list never selects `content`, so listing stays cheap; only opening and polling read it.
- **Schema delivery:** one ordered list of idempotent statements (`IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS`, a guarded `DO` block that widens the role constraint once) creates a fresh database and upgrades an old one in place on every start.

**Indexes and the queries they serve**

| Index | Columns | Serves |
|---|---|---|
| `users_pkey` | `id` | session lookup on every request; joins |
| `users_email_key` (unique) | `email` | login, registration conflict, "share with this email" |
| `documents_pkey` | `id` | open, save, delete, the access query |
| `documents_owner_idx` | `owner_id` | "documents I own" in the list |
| `shares_pkey` | `(document_id, user_id)` | the access query (exact match), the people list (`document_id` prefix), per-document share count |
| `shares_user_idx` | `user_id` | "documents shared with me" in the list |
| `share_events_pkey` | `id` | ordering of the activity log |
| `share_events_doc_idx` | `(document_id, created_at desc)` | activity log for one document |

Only three secondary indexes exist beyond keys, which keeps writes cheap on tables that take a write on every autosave.

**What was not measured, and known gaps.** I reasoned about these from the query shapes; I did **not** run `EXPLAIN` at volume.
- The document list filters `d.owner_id = $1 or s.user_id = $1`. Both columns have an index, but an `OR` across two tables may not use both well on large data. If a plan shows a scan, the fix needs no schema change: rewrite it as two index-driven selects joined with `UNION`.
- The activity log orders by `id` while its index leads with `(document_id, created_at)`; that is fine while a document has a few hundred events, and `(document_id, id desc)` would be exact.
- `share_events.actor_id` and `target_id` have no index. That only matters when deleting a user, which the product does not offer.
- Each save rewrites the whole `content` value, so very large documents mean more write volume per keystroke burst; this is the same cost as the bandwidth issue in section 8.

---

## 8. Capacity, compute and cost estimate

Measured numbers are labelled **measured**; everything else is an **assumption** stated so it can be challenged. Measurements were taken on the release before the layered refactor; the refactor adds a few function calls per request and a cookie header of under 200 bytes, and was not re-measured. Prices are from vendor pages at the time of writing and change often (sources at the end).

### 8.1 Requests per second per user

| Behaviour (from `Editor.jsx`) | Rate |
|---|---|
| Open tab, nothing unsaved (poll every 6 s) | 0.167 req/s |
| Actively typing (autosave about every 3 s) | 0.33 req/s |

Assume 75% reading, 25% typing, plus 10% for lists, sharing and sign-in: `(0.75 x 0.167 + 0.25 x 0.33) x 1.10 = 0.23`, rounded up to **0.25 requests per second per concurrent user** (900 per user-hour). **Peak requests/s = 0.25 x peak concurrent users**; assuming peak concurrency is 20% of daily active users (DAU):

| DAU | Peak concurrent | **Peak req/s** | Requests / month (22 days, 1 h/day) |
|---:|---:|---:|---:|
| 10 (reviewers, 30 min/day) | 2 | 0.5 | 0.1 M |
| 200 (small team) | 40 | 10 | 4.0 M |
| 2,000 | 400 | 100 | 39.6 M |
| 20,000 | 4,000 | 1,000 | 396 M |

### 8.2 Compute

**Measured, one Node process, embedded database, 8 concurrent clients, 4 s each** (`node scripts/bench.mjs http://localhost:3001`):

| Endpoint | req/s | p50 | p95 |
|---|---:|---:|---:|
| `GET /api/health` (no database) | 3,300 | 2 ms | 5 ms |
| `GET /api/documents` | 381 | 19 ms | 28 ms |
| `GET /api/documents/:id` (open and poll) | 460 | 17 ms | 20 ms |
| `PATCH /api/documents/:id` (autosave, 2 KB) | 324 | 24 ms | 29 ms |
| `POST /api/auth/login` (scrypt, 4 concurrent) | 56 | 70 ms | 87 ms |

**Measured, live (Vercel Tokyo + Supabase Tokyo, from a laptop in Pakistan, 4 concurrent):** health 341 ms p50, list 354 ms, open 360 ms, save 361 ms. The no-database call already costs about 340 ms, so almost all latency is the network round trip; **reading or saving adds only about 13-20 ms** of function and database time. Registration took 487 ms and password sign-in 439 ms. The first request after a deploy took 1.4 s because the new instance ran the schema statements once. Only a few hundred live requests were sent; **no high-load test was run against Supabase**.

**Assumed for the cost model:** 5 ms of CPU per API request (a sign-in is about 43 ms), 40 ms of in-flight time per request, 2 GB function memory.

| Resource | Estimate |
|---|---|
| CPU | 200 DAU: 5.5 CPU-hours/month; 2,000 DAU: 55; 20,000 DAU: 550 (not the limit; functions scale out) |
| Memory-time | 200 DAU: 88 GB-hours/month; 2,000 DAU: 880 |
| Database connections in flight | requests/s x server time: 1,000 req/s x 0.04 s = **about 40 simultaneous queries**, one connection per active instance, so check the pooler limit before roughly 500 req/s |
| Sign-in bursts | about 23 sign-ins/s per CPU thread; a login storm would need per-IP rate limiting (not built) |
| Storage | assume 5 documents of 20 KB per user: 20,000 users is about 2 GB, plus small shares/events rows |

### 8.3 Bandwidth: the main cost driver

Measured sizes: a seed document 1.3 KB; a **20 KB document returns 20,503 bytes on every poll**, even when nothing changed. A save also returns the whole document, and the server reads the body from the database twice per save (access check, then the result).

| Per active user-hour | |
|---|---:|
| Polls 450 x 20.5 KB (browser and database) | 9.2 MB |
| Saves 300 x 20.5 KB to the browser | 6.2 MB |
| Saves 300 x 2 x 20.5 KB from the database | 12.3 MB |
| **To the browser** | **about 15 MB** |
| **Database to function** | **about 21 MB** |

### 8.4 Monthly cost

Vercel usage = invocations ($0.60 per million) + Active CPU (from $0.128/h) + provisioned memory (from $0.0106 per GB-hour) + data transfer beyond 1 TB ($0.15/GB). Vercel Pro is $20/month and includes $20 of usage credit. Supabase Pro is $25/month with 250 GB egress included, then $0.09/GB. Free tiers: Vercel Hobby (non-commercial use only, 1 M invocations and 4 active-CPU hours a month) and Supabase Free (500 MB database, 5 GB egress, pauses when idle).

| DAU | DB egress / month | Vercel as built | Supabase as built | **Total as built** | **After the two fixes** |
|---:|---:|---|---|---:|---:|
| 10 | 2.4 GB | $0 (Hobby) | $0 (Free) | **$0** | $0 |
| 200 | 95 GB | $20 (usage $4 inside the credit) | $25 (Pro, past the free 5 GB) | **about $45** | about $45 (or $20 on the free Supabase tier) |
| 2,000 | 947 GB | about $40 | $25 + $63 egress + compute upgrade (assumed $15-30) | **about $145-160** | about $85 |
| 20,000 | 9.5 TB | about $1,270 (about $865 of it data transfer) | $25 + $830 egress + compute (assumed $100-400) | **about $2,200-2,500** | about $525-825 |

**The Supabase compute add-on prices at 2,000 and 20,000 DAU are my assumption, not a quote.** At 20,000 DAU (about 1,000 requests per second sustained) an always-on server or container would probably beat per-request serverless billing and should be priced against it.

**The two fixes** (not built): (1) *cheap polling*: answer the poll with only `{version, role, permissions}`, or `304 Not Modified` keyed on the version, and fetch the document only when the version changed; (2) *lean reads and writes*: the access check should not read the document body, and a save should return only `{version, updatedAt}`. Together they cut traffic from about 21 MB to about 0.3 MB per user-hour (about 98% less).

Sources: [Supabase pricing](https://supabase.com/pricing), [Supabase billing](https://supabase.com/docs/guides/platform/billing-on-supabase), [Vercel Hobby plan](https://vercel.com/docs/plans/hobby), [Vercel Functions pricing](https://vercel.com/docs/functions/usage-and-pricing), [Vercel pricing](https://vercel.com/pricing).

---

## 9. Verification, limits and next steps

**Verified**

- `npm test`: **61 of 61 pass** (api 11, roles 9, permissions 5, auth 13, security 8, migration 7, pg-driver 5, vercel-loader 3), no external services. The real `pg` driver and the Vercel handler are exercised over the Postgres wire protocol; an old-schema database with data is upgraded without losing a row and ends up equal to a fresh install.
- Real browser (headless Chrome): an earlier 35-check run covered sign-up, sign-in, roles, expiry, activity log, demotion mid-edit and 375 px layout. After the cookie and layering changes, a shorter run confirmed: the cookie is HttpOnly and SameSite=Strict, `document.cookie` and storage hold no session, the session survives a reload, an edit autosaves (so the Origin check passes in a real browser), and sign-out clears the cookie. A further 7-check run covered import into an open draft: a `.docx` is inserted at the cursor with its formatting and autosaved, an unsupported file shows a clear error, and a view-only user has no toolbar and no import button. I did not repeat the full 35-check run after the refactor.
- Live deployment: the accounts-and-roles release passed 15 of 15 API checks against the deployed site, including the in-place database upgrade. The cookie, CSRF and layered release was then checked live after deployment (cookie flags, session, a forged cross-origin request refused with 403, sign-out). **Import into an open draft is verified locally only; it needs a live check once it is deployed.**

**Not verified:** behaviour under high load against Supabase; `EXPLAIN` plans at volume; screen-reader use (accessibility checked structurally); contrast measured by eye.

**Partial or not built, deliberately:** no live co-editing (collaboration is "save safely, notice changes within seconds"); no email verification, password reset or MFA; lockout is per account, not per IP; ownership cannot be transferred; sharing needs an existing account (no invite emails); Word import keeps text, headings, emphasis and lists but not images or tables, and legacy `.doc` is unsupported; no comments, version history or export.

**Next, in order:** (1) cheap polling and lean saves (section 8.4); (2) `EXPLAIN` the list query at volume and apply the `UNION` rewrite if needed; (3) per-IP rate limiting and a restricted database role; (4) password reset and email invites (need an email provider); (5) version history and Markdown/PDF export; (6) presence indicators or a CRDT.

**AI use in short:** Claude Code wrote most of the code under my direction; Gemini produced design mockups only. First drafts were rejected or fixed several times, and two real defects (an ES-module-only dependency that crashed only on Vercel, and an IPv6-only database host) were found by deploying and testing. The full account is in `AI_WORKFLOW.md`.
