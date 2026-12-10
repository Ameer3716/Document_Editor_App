import { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import Avatar from './Avatar.jsx';
import { ChevronDown, X } from './Icons.jsx';

export default function ShareDialog({ doc, shares, onChange, onClose }) {
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('editor');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [suggestions, setSuggestions] = useState([]);
  const input = useRef(null);

  useEffect(() => {
    input.current?.focus();
    api.demoUsers().then((r) => setSuggestions(r.users)).catch(() => {});
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  async function run(action) {
    setBusy(true);
    setError('');
    try {
      onChange((await action()).shares);
      return true;
    } catch (e) {
      setError(e.message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  const add = async (e) => {
    e.preventDefault();
    if (await run(() => api.share(doc.id, email, role))) setEmail('');
  };

  const candidates = suggestions.filter(
    (u) => u.id !== doc.owner.id && !shares.some((s) => s.id === u.id),
  );

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="share-title">
        <div className="dialog-head">
          <h2 id="share-title">Share “{doc.title}”</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}><X size={18} /></button>
        </div>

        <form className="share-form" onSubmit={add}>
          <label className="sr-only" htmlFor="share-email">Email address</label>
          <input
            id="share-email"
            ref={input}
            type="email"
            list="share-suggestions"
            placeholder="Add a person by email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
          <datalist id="share-suggestions">
            {candidates.map((u) => (
              <option key={u.id} value={u.email}>{u.name}</option>
            ))}
          </datalist>
          <label className="sr-only" htmlFor="share-role">Access level</label>
          <span className="select-wrap">
            <select id="share-role" value={role} onChange={(e) => setRole(e.target.value)}>
              <option value="editor">Can edit</option>
              <option value="viewer">View only</option>
            </select>
            <ChevronDown size={15} className="select-chev" />
          </span>
          <button type="submit" className="btn primary" disabled={busy}>Share</button>
        </form>
        {error && <p role="alert" className="error">{error}</p>}

        <h3 className="label">People with access</h3>
        <ul className="people">
          <li>
            <Avatar name={doc.owner.name} />
            <span className="person">
              <strong>{doc.owner.name}</strong> <span className="muted small">{doc.owner.email}</span>
            </span>
            <span className="badge owner">Owner</span>
          </li>
          {shares.map((s) => (
            <li key={s.id}>
              <Avatar name={s.name} />
              <span className="person">
                <strong>{s.name}</strong> <span className="muted small">{s.email}</span>
              </span>
              <span className="select-wrap compact">
                <select
                  aria-label={`Access level for ${s.name}`}
                  value={s.role}
                  disabled={busy}
                  onChange={(e) => run(() => api.share(doc.id, s.email, e.target.value))}
                >
                  <option value="editor">Can edit</option>
                  <option value="viewer">View only</option>
                </select>
                <ChevronDown size={15} className="select-chev" />
              </span>
              <button
                type="button"
                className="btn ghost"
                disabled={busy}
                aria-label={`Remove ${s.name}`}
                onClick={() => run(() => api.unshare(doc.id, s.id))}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
        {shares.length === 0 && <p className="muted small">Only you can see this document.</p>}

        <div className="dialog-actions">
          <button type="button" className="btn" onClick={onClose}>Done</button>
        </div>
      </div>
    </div>
  );
}
