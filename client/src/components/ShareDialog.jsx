import { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import Avatar from './Avatar.jsx';
import { ChevronDown, X } from './Icons.jsx';
import { EXPIRY_CHOICES, ROLE_HELP, ROLE_LABEL, daysFor, expiryLabel, fmtDate } from '../roles.js';

function Select({ label, value, onChange, disabled, compact, children, id }) {
  return (
    <span className={`select-wrap${compact ? ' compact' : ''}`}>
      <select id={id} aria-label={label} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
        {children}
      </select>
      <ChevronDown size={15} className="select-chev" />
    </span>
  );
}

// "You gave Bob Manager access until Dec 18" / "Alice changed Carol to View only" / "Bob removed you"
function describe(e, me) {
  const who = (p, start) => (p.id === me ? (start ? 'You' : 'you') : p.name);
  const until = e.expiresAt ? ` until ${fmtDate(e.expiresAt)}` : '';
  if (e.action === 'granted') return `${who(e.actor, true)} gave ${who(e.target)} ${ROLE_LABEL[e.role]} access${until}`;
  if (e.action === 'changed') return `${who(e.actor, true)} changed ${who(e.target)} to ${ROLE_LABEL[e.role]}${until}`;
  return `${who(e.actor, true)} removed ${who(e.target)}`;
}

/**
 * Manage who can open a document. Shown to the owner and to managers; `grantable` is the list of roles
 * the signed-in person may hand out (the server decides it and re-checks every request).
 */
export default function ShareDialog({ doc, me, grantable, initialShares, onChange, onClose }) {
  const [shares, setShares] = useState(initialShares);
  const [events, setEvents] = useState([]);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState(grantable.includes('editor') ? 'editor' : grantable[0]);
  const [expiry, setExpiry] = useState('never');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [suggestions, setSuggestions] = useState([]);
  const input = useRef(null);
  const latest = useRef({ onChange, onClose });
  latest.current = { onChange, onClose };

  useEffect(() => {
    input.current?.focus();
    api.demoUsers().then((r) => setSuggestions(r.users)).catch(() => {}); // only exists while demo accounts are on
    api
      .sharing(doc.id)
      .then((r) => {
        setShares(r.shares);
        setEvents(r.events);
        latest.current.onChange(r.shares);
      })
      .catch((e) => setError(e.message));
    const onKey = (e) => e.key === 'Escape' && latest.current.onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [doc.id]);

  async function run(action) {
    setBusy(true);
    setError('');
    try {
      const r = await action();
      setShares(r.shares);
      setEvents(r.events);
      onChange(r.shares);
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
    if (await run(() => api.share(doc.id, { email, role, expiresInDays: daysFor(expiry) }))) setEmail('');
  };

  const candidates = suggestions.filter((u) => u.id !== doc.owner.id && !shares.some((s) => s.id === u.id));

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
          <Select id="share-role" label="Access level" value={role} onChange={setRole}>
            {grantable.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
          </Select>
          <Select id="share-expiry" label="Access duration" value={expiry} onChange={setExpiry}>
            {EXPIRY_CHOICES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
          </Select>
          <button type="submit" className="btn primary" disabled={busy}>Share</button>
        </form>
        {error && <p role="alert" className="error">{error}</p>}
        <ul className="role-help muted small">
          {grantable.map((r) => <li key={r}>{ROLE_HELP[r]}</li>)}
        </ul>

        <h3 className="label">People with access</h3>
        <ul className="people">
          <li>
            <Avatar name={doc.owner.name} />
            <span className="person">
              <strong>{doc.owner.name}</strong>
              <span className="muted small">{doc.owner.email}</span>
            </span>
            <span className="badge owner">Owner</span>
          </li>
          {shares.map((s) => {
            const manageable = grantable.includes(s.role); // you may only change people below your own level
            return (
              <li key={s.id} className={s.expired ? 'expired' : undefined}>
                <Avatar name={s.name} />
                <span className="person">
                  <strong>{s.name}</strong>
                  <span className="muted small">{s.email}</span>
                  <span className={`small ${s.expired ? 'expiry-expired' : 'muted'}`}>
                    {s.expiresAt ? expiryLabel(s.expiresAt) : 'No expiry'}
                  </span>
                </span>
                <span className="person-controls">
                  {manageable ? (
                    <>
                      <Select
                        compact
                        label={`Access level for ${s.name}`}
                        value={s.role}
                        disabled={busy}
                        onChange={(r) => run(() => api.share(doc.id, { email: s.email, role: r }))}
                      >
                        {grantable.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
                      </Select>
                      <Select
                        compact
                        label={`Change access duration for ${s.name}`}
                        value=""
                        disabled={busy}
                        onChange={(v) => run(() => api.share(doc.id, { email: s.email, role: s.role, expiresInDays: daysFor(v) }))}
                      >
                        <option value="" disabled>{s.expired ? 'Renew…' : 'Expiry…'}</option>
                        {EXPIRY_CHOICES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                      </Select>
                      <button
                        type="button"
                        className="btn ghost"
                        disabled={busy}
                        aria-label={`Remove ${s.name}`}
                        onClick={() => run(() => api.unshare(doc.id, s.id))}
                      >
                        Remove
                      </button>
                    </>
                  ) : (
                    <span className={`badge ${s.role}`} title="Only the owner can change a manager">{ROLE_LABEL[s.role]}</span>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
        {shares.length === 0 && <p className="muted small">Only you can see this document.</p>}

        <details className="activity-box">
          <summary>Activity <span className="count">{events.length}</span></summary>
          {events.length === 0 ? (
            <p className="muted small">No sharing changes yet.</p>
          ) : (
            <ul className="activity">
              {events.map((e) => (
                <li key={e.id}>
                  <span>{describe(e, me)}</span>
                  <time dateTime={e.createdAt} className="muted small">{fmtDate(e.createdAt)}</time>
                </li>
              ))}
            </ul>
          )}
        </details>

        <div className="dialog-actions">
          <button type="button" className="btn" onClick={onClose}>Done</button>
        </div>
      </div>
    </div>
  );
}
