import { useCallback, useEffect, useRef, useState } from 'react';
import { useEditor, EditorContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { api } from '../api.js';
import Header from './Header.jsx';
import ShareDialog from './ShareDialog.jsx';
import {
  ArrowLeft, Bold, ChevronDown, CircleCheck, Italic, List, ListOrdered, Lock, Redo, TriangleAlert, Underline, Undo, Upload, Users,
} from './Icons.jsx';
import { ROLE_LABEL, timeLeft } from '../roles.js';

const SAVE_DELAY_MS = 700; // debounce for autosave
const POLL_MS = 6000; // how often an idle editor checks for changes made by collaborators

// ---------------------------------------------------------------------------------------------
// Loader: fetch the document, then mount the editor with its content already in hand so the
// editor never has to "swap" content after first render.
// ---------------------------------------------------------------------------------------------
export default function Editor({ docId, user, onBack, onSignOut }) {
  const [state, setState] = useState({ phase: 'loading' });

  useEffect(() => {
    let cancelled = false;
    api
      .getDoc(docId)
      .then((r) => !cancelled && setState({ phase: 'ready', ...r }))
      .catch((e) => !cancelled && setState({ phase: 'error', status: e.status, message: e.message }));
    return () => {
      cancelled = true;
    };
  }, [docId]);

  if (state.phase === 'ready') {
    return (
      <EditorBody
        initialDoc={state.document}
        initialShares={state.shares}
        user={user}
        onBack={onBack}
        onSignOut={onSignOut}
      />
    );
  }

  return (
    <>
      <Header user={user} onSignOut={onSignOut}>
        <button type="button" className="btn ghost" onClick={onBack}>← All documents</button>
      </Header>
      <main className="page">
        {state.phase === 'loading' ? (
          <p className="muted">Loading document…</p>
        ) : (
          <p role="alert" className="error">
            {state.status === 404
              ? "This document doesn't exist, or you don't have access to it."
              : state.message}
          </p>
        )}
      </main>
    </>
  );
}

// ---------------------------------------------------------------------------------------------
// The editor
// ---------------------------------------------------------------------------------------------
function EditorBody({ initialDoc, initialShares, user, onBack, onSignOut }) {
  const docId = initialDoc.id;
  const [role, setRole] = useState(initialDoc.role);
  const [perms, setPerms] = useState(initialDoc.permissions); // what this role may do, decided by the server
  const [accessEnds, setAccessEnds] = useState(initialDoc.accessExpiresAt);
  const [title, setTitle] = useState(initialDoc.title);
  const [shares, setShares] = useState(initialShares);
  const [showShare, setShowShare] = useState(false);
  const [revoked, setRevoked] = useState(false);
  const [accessChanged, setAccessChanged] = useState(false);
  const [leaveArmed, setLeaveArmed] = useState(false);
  const canEdit = perms.edit;

  // Save state machine: saved -> dirty -> saving -> saved | error | conflict
  const [saveState, setSaveStateRaw] = useState('saved');
  const [saveError, setSaveError] = useState('');
  const stateRef = useRef('saved');
  const setSaveState = useCallback((s) => {
    stateRef.current = s;
    setSaveStateRaw(s);
  }, []);

  const versionRef = useRef(initialDoc.version);
  const pending = useRef({}); // fields changed locally and not yet sent: { title?, content? }
  const timer = useRef(null);
  const queue = useRef(Promise.resolve()); // saves run strictly one after another
  const editorRef = useRef(null);

  // Send whatever is pending. Requests never overlap, so each one carries the version returned by the
  // previous one. A 409 means someone else saved first: stop and let the user choose (see banner).
  const flush = useCallback(() => {
    clearTimeout(timer.current);
    const run = async () => {
      if (stateRef.current === 'conflict' || !Object.keys(pending.current).length) return;
      const patch = pending.current;
      pending.current = {};
      setSaveState('saving');
      try {
        const { document } = await api.saveDoc(docId, { ...patch, version: versionRef.current });
        versionRef.current = document.version;
        // The server normalises titles (trim, default name); reflect that unless the user kept typing.
        if (patch.title !== undefined && pending.current.title === undefined) setTitle(document.title);
        if (Object.keys(pending.current).length) return run();
        setSaveState('saved');
      } catch (e) {
        if (e.status === 409) {
          pending.current = { ...patch, ...pending.current }; // keep local edits so "Keep mine" can resend
          setSaveState('conflict');
        } else if (e.status === 403) {
          // Access was reduced while this person was typing (for example editor -> view only). Their
          // unsaved edits cannot be kept; reload what they are still allowed to see.
          api
            .getDoc(docId)
            .then(({ document: d }) => {
              adopt(d);
              setAccessChanged(true);
            })
            .catch(() => {
              setRevoked(true);
              setSaveState('error');
            });
        } else if (e.status === 404) {
          setRevoked(true);
          setSaveState('error');
        } else {
          pending.current = { ...patch, ...pending.current };
          setSaveError(e.message);
          setSaveState('error');
        }
      }
    };
    queue.current = queue.current.then(run);
    return queue.current;
  }, [docId, setSaveState]);

  const schedule = useCallback(() => {
    if (stateRef.current === 'conflict') return;
    setSaveState('dirty');
    setLeaveArmed(false);
    clearTimeout(timer.current);
    timer.current = setTimeout(flush, SAVE_DELAY_MS);
  }, [flush, setSaveState]);

  const editor = useEditor({
    extensions: [StarterKit.configure({ heading: { levels: [1, 2, 3] }, link: { openOnClick: false } })],
    content: initialDoc.content,
    editable: canEdit,
    shouldRerenderOnTransaction: true, // keeps toolbar button states in sync; documents are small
    editorProps: {
      attributes: {
        class: 'page-content',
        role: 'textbox',
        'aria-multiline': 'true',
        'aria-label': 'Document content',
      },
    },
    onUpdate: ({ editor: ed }) => {
      pending.current.content = ed.getHTML();
      schedule();
    },
  });
  editorRef.current = editor;

  useEffect(() => {
    // emitUpdate=false: toggling editability is not an edit and must not trigger an autosave.
    editor?.setEditable(canEdit, false);
  }, [editor, canEdit]);

  // Load the server's copy into the editor without marking it as a local edit.
  const adopt = useCallback((d) => {
    versionRef.current = d.version;
    pending.current = {};
    setTitle(d.title);
    setRole(d.role);
    setPerms(d.permissions);
    setAccessEnds(d.accessExpiresAt);
    editorRef.current?.commands.setContent(d.content, { emitUpdate: false });
    clearTimeout(timer.current);
    setSaveState('saved');
  }, [setSaveState]);

  // Pick up collaborators' changes (and access changes) while this editor has nothing unsaved.
  useEffect(() => {
    const id = setInterval(async () => {
      if (stateRef.current !== 'saved' || document.hidden) return;
      try {
        const { document: d } = await api.getDoc(docId);
        if (stateRef.current !== 'saved') return; // user started typing while we were fetching
        if (d.role !== role) {
          setRole(d.role);
          setPerms(d.permissions);
        }
        setAccessEnds(d.accessExpiresAt);
        if (d.version > versionRef.current) adopt(d);
      } catch (e) {
        if (e.status === 404) setRevoked(true);
      }
    }, POLL_MS);
    return () => clearInterval(id);
  }, [docId, role, adopt]);

  // Ctrl/Cmd+S saves now; leaving the tab with unsaved work asks first; unmounting flushes.
  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        flush();
      }
    };
    const onBeforeUnload = (e) => {
      if (stateRef.current !== 'saved') e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('beforeunload', onBeforeUnload);
      flush();
    };
  }, [flush]);

  const onTitleChange = (e) => {
    setTitle(e.target.value);
    pending.current.title = e.target.value;
    schedule();
  };

  async function goBack() {
    await flush();
    if (stateRef.current === 'error' || stateRef.current === 'conflict') {
      if (!leaveArmed) return setLeaveArmed(true); // second click leaves anyway
    }
    onBack();
  }

  const keepMine = () => {
    // Resend local edits on top of the latest server version (deliberate overwrite).
    setSaveState('dirty');
    api
      .getDoc(docId)
      .then(({ document: d }) => {
        versionRef.current = d.version;
        setSaveState('dirty');
        return flush();
      })
      .catch((e) => {
        setSaveError(e.message);
        setSaveState('error');
      });
  };

  const loadLatest = () =>
    api
      .getDoc(docId)
      .then(({ document: d }) => adopt(d))
      .catch((e) => {
        setSaveError(e.message);
        setSaveState('error');
      });

  return (
    <>
      <Header user={user} onSignOut={onSignOut}>
        <button type="button" className="btn back-btn" aria-label="All documents" onClick={goBack}>
          <ArrowLeft size={16} /> <span className="btn-label">All documents</span>
        </button>
        <span className="vsep" aria-hidden="true" />
        {canEdit ? (
          <input
            className="title-input"
            aria-label="Document title"
            value={title}
            maxLength={200}
            onChange={onTitleChange}
          />
        ) : (
          <h1 className="title-static">{title}</h1>
        )}
        <SaveStatus state={saveState} error={saveError} canEdit={canEdit} onRetry={flush} />
      </Header>

      <div className="docbar">
        <span className={`badge ${role}`}>{ROLE_LABEL[role]}</span>
        {role !== 'owner' && (
          <span className="muted small">
            Owned by {initialDoc.owner.name}
            {role === 'viewer' && ' · you can read but not change this document'}
            {role === 'manager' && ' · you can edit and manage sharing'}
          </span>
        )}
        {accessEnds && timeLeft(accessEnds) && <span className="expiry-note small">Your access ends in {timeLeft(accessEnds)}</span>}
        {perms.share && (
          <button type="button" className="btn primary share-btn" onClick={() => setShowShare(true)}>
            <Users size={16} /> Share{shares.length > 0 ? ` (${shares.length})` : ''}
          </button>
        )}
      </div>

      {leaveArmed && (
        <p role="alert" className="banner warn">
          <TriangleAlert size={18} />
          <span className="banner-text">Your latest changes are not saved. Click “All documents” again to leave anyway.</span>
        </p>
      )}
      {accessChanged && !revoked && (
        <p role="alert" className="banner warn">
          <TriangleAlert size={18} />
          <span className="banner-text">
            Your access to this document changed to “{ROLE_LABEL[role]}”. Your last edits could not be saved.
          </span>
        </p>
      )}
      {revoked && (
        <p role="alert" className="banner danger">
          <TriangleAlert size={18} />
          <span className="banner-text">
            You no longer have access to this document. Changes can no longer be saved; return to your documents.
          </span>
        </p>
      )}
      {saveState === 'conflict' && (
        <div role="alert" className="banner danger">
          <TriangleAlert size={18} />
          <span className="banner-text">
            Someone else saved this document while you were editing. Load their version (your unsaved edits
            here are discarded), or keep yours and overwrite theirs.
          </span>
          <span className="banner-actions">
            <button type="button" className="btn" onClick={loadLatest}>Load latest</button>
            <button type="button" className="btn danger" onClick={keepMine}>Keep mine</button>
          </span>
        </div>
      )}

      {canEdit && editor && <Toolbar editor={editor} />}

      <main className="canvas">
        <div className={`page-sheet${canEdit ? '' : ' readonly'}`}>
          <EditorContent editor={editor} />
        </div>
      </main>

      {showShare && perms.share && (
        <ShareDialog
          doc={{ id: docId, title, owner: initialDoc.owner }}
          me={user.id}
          grantable={perms.grantableRoles}
          initialShares={shares}
          onChange={setShares}
          onClose={() => setShowShare(false)}
        />
      )}
    </>
  );
}

function SaveStatus({ state, error, canEdit, onRetry }) {
  if (!canEdit) {
    return (
      <span className="save-status readonly">
        <Lock size={13} /> <span className="save-text">Read-only</span>
      </span>
    );
  }
  const text = {
    saved: 'Saved',
    dirty: 'Unsaved changes…',
    saving: 'Saving…',
    conflict: 'Conflict: not saved',
    error: `Not saved: ${error || 'something went wrong'}`,
  }[state];
  const icon =
    state === 'saved' ? <CircleCheck size={14} /> :
    state === 'conflict' || state === 'error' ? <TriangleAlert size={14} /> :
    <span className="dot" aria-hidden="true" />;
  return (
    <span className={`save-status ${state}`} role="status" aria-live="polite">
      {icon}
      <span className="save-text">{text}</span>
      {state === 'error' && (
        <button type="button" className="btn ghost small-btn" onClick={onRetry}>Retry</button>
      )}
    </span>
  );
}

// Defined at module level so React keeps the same button elements between renders.
const keepFocus = (e) => e.preventDefault(); // clicking a button must not steal the text selection

function Btn({ label, title, active, disabled, onClick, children }) {
  return (
    <button
      type="button"
      className={`tool${active ? ' active' : ''}`}
      aria-label={label}
      title={title || label}
      aria-pressed={active === undefined ? undefined : active}
      disabled={disabled}
      onMouseDown={keepFocus}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

// "Import file": converts a .txt / .md / .docx on the server and inserts it at the cursor of this draft.
// Nothing is saved by the upload itself; the insertion is an ordinary edit, so autosave, undo and the
// version check handle it. The toolbar is only shown to people who may edit.
const FALLBACK_UPLOADS = ['.txt', '.md', '.markdown', '.docx'];

function ImportFile({ editor }) {
  const input = useRef(null);
  const [config, setConfig] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    api.config().then(setConfig).catch(() => {});
  }, []);

  const types = config?.supportedUploads ?? FALLBACK_UPLOADS;
  const maxBytes = config?.maxUploadBytes ?? 2 * 1024 * 1024;
  const shown = types.filter((t) => t !== '.markdown').join(', ');

  const pick = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // lets the same file be chosen again
    if (!file) return;
    setError('');
    if (file.size > maxBytes) {
      setError(`File is too large (max ${maxBytes / 1024 / 1024} MB).`);
      return;
    }
    setBusy(true);
    try {
      const { content } = await api.importPreview(file);
      editor.chain().focus().insertContent(content).run();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button
        type="button"
        className="tool with-text"
        title={`Insert a file at the cursor (${shown}, max ${maxBytes / 1024 / 1024} MB)`}
        disabled={busy}
        onMouseDown={keepFocus}
        onClick={() => input.current?.click()}
      >
        <Upload size={16} />
        <span>{busy ? 'Importing…' : 'Import file'}</span>
      </button>
      <input ref={input} type="file" accept={types.join(',')} hidden onChange={pick} aria-label="Import file into this document" />
      {error && <span className="toolbar-note" role="alert">{error}</span>}
    </>
  );
}

function Toolbar({ editor }) {
  const block = [1, 2, 3].find((level) => editor.isActive('heading', { level }));
  const setBlock = (e) => {
    const v = e.target.value;
    const chain = editor.chain().focus();
    if (v === 'p') chain.setParagraph().run();
    else chain.setHeading({ level: Number(v) }).run();
  };

  return (
    <div className="toolbar" role="toolbar" aria-label="Formatting">
      <Btn label="Undo" title="Undo (Ctrl+Z)" disabled={!editor.can().undo()} onClick={() => editor.chain().focus().undo().run()}><Undo size={16} /></Btn>
      <Btn label="Redo" title="Redo (Ctrl+Y)" disabled={!editor.can().redo()} onClick={() => editor.chain().focus().redo().run()}><Redo size={16} /></Btn>
      <span className="sep" />
      <span className="select-wrap">
        <select aria-label="Text style" className="style-select" value={block ?? 'p'} onChange={setBlock}>
          <option value="p">Paragraph</option>
          <option value="1">Heading 1</option>
          <option value="2">Heading 2</option>
          <option value="3">Heading 3</option>
        </select>
        <ChevronDown size={15} className="select-chev" />
      </span>
      <span className="sep" />
      <Btn label="Bold" title="Bold (Ctrl+B)" active={editor.isActive('bold')} onClick={() => editor.chain().focus().toggleBold().run()}><Bold size={16} /></Btn>
      <Btn label="Italic" title="Italic (Ctrl+I)" active={editor.isActive('italic')} onClick={() => editor.chain().focus().toggleItalic().run()}><Italic size={16} /></Btn>
      <Btn label="Underline" title="Underline (Ctrl+U)" active={editor.isActive('underline')} onClick={() => editor.chain().focus().toggleUnderline().run()}><Underline size={16} /></Btn>
      <span className="sep" />
      <Btn label="Bulleted list" active={editor.isActive('bulletList')} onClick={() => editor.chain().focus().toggleBulletList().run()}><List size={16} /></Btn>
      <Btn label="Numbered list" active={editor.isActive('orderedList')} onClick={() => editor.chain().focus().toggleOrderedList().run()}><ListOrdered size={16} /></Btn>
      <span className="sep" />
      <ImportFile editor={editor} />
    </div>
  );
}
