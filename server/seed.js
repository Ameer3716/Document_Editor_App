// Demo data so the sharing flow can be tried immediately. Only runs against an empty database.
export const DEMO_USERS = [
  { id: 'u-alice', name: 'Alice Anderson', email: 'alice@example.com' },
  { id: 'u-bob', name: 'Bob Brown', email: 'bob@example.com' },
  { id: 'u-carol', name: 'Carol Chen', email: 'carol@example.com' },
];

const WELCOME = `
<h1>Welcome to Collab Docs</h1>
<p>This document is <strong>owned by Alice</strong> and shared with Bob as an <em>editor</em> and with Carol as a <u>viewer</u>.</p>
<h2>Try this</h2>
<ul>
  <li>Sign in as <strong>Bob</strong> and edit this page: the change is saved to the shared document.</li>
  <li>Sign in as <strong>Carol</strong>: the toolbar is gone and the text is read-only.</li>
  <li>Sign in as <strong>Alice</strong> and use <em>Share</em> to change who can do what.</li>
</ul>
<ol>
  <li>Create a document from the home screen.</li>
  <li>Import a <code>.txt</code>, <code>.md</code> or <code>.docx</code> file.</li>
</ol>`.trim();

const PLAN = `
<h1>Q1 planning notes</h1>
<p>Only <strong>Carol</strong> has view access to this one (read-only).</p>
<ul><li>Ship the editor</li><li>Add comments</li><li>Export to PDF</li></ul>`.trim();

const PRIVATE = `
<h2>Bob's private scratchpad</h2>
<p>Not shared with anyone. Alice and Carol cannot open it, even with the link.</p>`.trim();

export async function seedIfEmpty(db) {
  const { rows } = await db.query('select count(*)::int as n from users');
  if (rows[0].n > 0) return false;

  // Fixed ids + "on conflict do nothing": if two serverless instances cold-start at the same moment
  // and both seed, the second is a harmless no-op instead of duplicating documents or failing.
  for (const u of DEMO_USERS) {
    await db.query(
      'insert into users (id, name, email) values ($1, $2, $3) on conflict do nothing',
      [u.id, u.name, u.email],
    );
  }
  const mk = (id, owner, title, content) =>
    db.query(
      'insert into documents (id, owner_id, title, content) values ($1, $2, $3, $4) on conflict do nothing',
      [id, owner, title, content],
    );
  await mk('d-welcome', 'u-alice', 'Welcome to Collab Docs', WELCOME);
  await mk('d-plan', 'u-alice', 'Q1 planning notes', PLAN);
  await mk('d-bob-private', 'u-bob', "Bob's private notes", PRIVATE);

  const share = (doc, user, role) =>
    db.query(
      'insert into shares (document_id, user_id, role) values ($1, $2, $3) on conflict do nothing',
      [doc, user, role],
    );
  await share('d-welcome', 'u-bob', 'editor');
  await share('d-welcome', 'u-carol', 'viewer');
  await share('d-plan', 'u-carol', 'viewer');
  return true;
}
