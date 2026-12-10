import { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import Header, { Brand } from './Header.jsx';
import { FileText, Plus, Trash, Upload } from './Icons.jsx';

const ROLE_LABEL = { owner: 'Owner', editor: 'Can edit', viewer: 'View only' };

const fmt = (iso) =>
  new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

function DocRow({ doc, onOpen, onDelete }) {
  const [confirming, setConfirming] = useState(false);
  const isOwner = doc.role === 'owner';
  return (
    <li className="doc-row">
      <button type="button" className="doc-open" onClick={() => onOpen(doc.id)}>
        <span className="doc-icon" aria-hidden="true"><FileText size={20} /></span>
        <span className="doc-main">
          <span className="doc-title">{doc.title}</span>
          <span className="muted small">
            {isOwner
              ? doc.shareCount > 0
                ? `Owned by you · shared with ${doc.shareCount} ${doc.shareCount === 1 ? 'person' : 'people'}`
                : 'Owned by you · private'
              : `Shared by ${doc.owner.name}`}
            {' · '}Edited {fmt(doc.updatedAt)}
          </span>
        </span>
        <span className={`badge ${doc.role}`}>{ROLE_LABEL[doc.role]}</span>
      </button>
      {isOwner &&
        (confirming ? (
          <span className="row-actions">
            <button type="button" className="btn danger" onClick={() => onDelete(doc.id)}>Delete for everyone</button>
            <button type="button" className="btn ghost" onClick={() => setConfirming(false)}>Cancel</button>
          </span>
        ) : (
          <button
            type="button"
            className="icon-btn row-delete"
            aria-label={`Delete ${doc.title}`}
            title="Delete document"
            onClick={() => setConfirming(true)}
          >
            <Trash size={17} />
          </button>
        ))}
    </li>
  );
}

function Section({ title, empty, docs, onOpen, onDelete }) {
  return (
    <section className="section" aria-label={title}>
      <h2>{title} <span className="count">{docs.length}</span></h2>
      {docs.length === 0 ? (
        <p className="muted empty">{empty}</p>
      ) : (
        <ul className="doc-list">
          {docs.map((d) => (
            <DocRow key={d.id} doc={d} onOpen={onOpen} onDelete={onDelete} />
          ))}
        </ul>
      )}
    </section>
  );
}

export default function DocList({ user, onOpen, onSignOut }) {
  const [docs, setDocs] = useState(null);
  const [config, setConfig] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const fileInput = useRef(null);

  const load = () =>
    api
      .listDocs()
      .then(setDocs)
      .catch((e) => setError(e.message));

  useEffect(() => {
    load();
    api.config().then(setConfig).catch(() => {});
  }, []);

  async function run(action) {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  const createDoc = () => run(async () => onOpen((await api.createDoc()).document.id));

  const importFile = (e) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // allow re-selecting the same file after an error
    if (!file) return;
    run(async () => {
      if (config && file.size > config.maxUploadBytes) {
        throw new Error(`File is too large (max ${config.maxUploadBytes / 1024 / 1024} MB).`);
      }
      onOpen((await api.importFile(file)).document.id);
    });
  };

  const deleteDoc = (id) => run(async () => {
    await api.deleteDoc(id);
    await load();
  });

  const accept = config?.supportedUploads.join(',') ?? '.txt,.md,.markdown,.docx';
  const supportedText = (config?.supportedUploads ?? ['.txt', '.md', '.docx'])
    .filter((e) => e !== '.markdown')
    .join(', ');

  return (
    <>
      <Header user={user} onSignOut={onSignOut}>
        <Brand />
      </Header>
      <main className="page">
        <div className="page-head">
          <h1>Your documents</h1>
          <div className="actions">
            <button type="button" className="btn" disabled={busy} onClick={() => fileInput.current?.click()}>
              <Upload size={16} /> Import file
            </button>
            <button type="button" className="btn primary" disabled={busy} onClick={createDoc}>
              <Plus size={16} /> New document
            </button>
            <input ref={fileInput} type="file" accept={accept} hidden onChange={importFile} aria-label="Import file" />
          </div>
        </div>
        <p className="muted small page-note">
          Import supports {supportedText} (max 2 MB). It creates a new editable document.
        </p>

        {error && <p role="alert" className="error">{error}</p>}
        {!docs && !error && <p className="muted">Loading…</p>}
        {docs && (
          <>
            <Section
              title="My documents"
              docs={docs.owned}
              empty="You don't own any documents yet. Create one or import a file."
              onOpen={onOpen}
              onDelete={deleteDoc}
            />
            <Section
              title="Shared with me"
              docs={docs.shared}
              empty="Nothing has been shared with you yet."
              onOpen={onOpen}
              onDelete={deleteDoc}
            />
          </>
        )}
      </main>
    </>
  );
}
