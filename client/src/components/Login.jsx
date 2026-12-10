import { useEffect, useState } from 'react';
import { api } from '../api.js';
import Avatar from './Avatar.jsx';
import { Brand } from './Header.jsx';
import { ChevronRight } from './Icons.jsx';

// Decorative only: three overlapping document cards and a cluster of avatars, built from CSS shapes.
function Illustration() {
  return (
    <div className="illus" aria-hidden="true">
      <div className="illus-card c1"><i className="ttl" /><i className="lines" /></div>
      <div className="illus-card c3"><i className="ttl" /><i className="lines" /></div>
      <div className="illus-card c2"><i className="ttl" /><i className="lines" /></div>
      <div className="illus-people">
        <Avatar name="Alice" size="sm" />
        <Avatar name="Bob" size="sm" />
        <Avatar name="Carol" size="sm" />
      </div>
    </div>
  );
}

export default function Login({ onSignedIn }) {
  const [users, setUsers] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api
      .demoUsers()
      .then((r) => setUsers(r.users))
      .catch((e) => setError(e.message));
  }, []);

  async function signIn(email) {
    setBusy(true);
    setError('');
    try {
      const r = await api.login(email);
      onSignedIn(r.token, r.user);
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }

  return (
    <main className="login">
      <header className="login-top"><Brand /></header>
      <section className="login-hero">
        <h1>Write together, share with care.</h1>
        <p className="lead">A lightweight collaborative editor with owner, editor and view-only access.</p>
        <Illustration />
      </section>
      <section className="login-panel" aria-label="Sign in">
        <div className="login-card">
          <h2>Sign in as a demo user</h2>
          <p className="muted">
            Open the same document as different people to see owner, editor and view-only access.
          </p>
          {error && <p role="alert" className="error">{error}</p>}
          {!users && !error && <p className="muted">Loading demo users…</p>}
          <ul className="user-list">
            {users?.map((u) => (
              <li key={u.id}>
                <button type="button" className="user-btn" disabled={busy} onClick={() => signIn(u.email)}>
                  <Avatar name={u.name} />
                  <span className="user-meta">
                    <strong>{u.name}</strong>
                    <span className="muted small">{u.email}</span>
                  </span>
                  <ChevronRight size={16} className="chev" />
                </button>
              </li>
            ))}
          </ul>
          <p className="muted small note">Demo sign-in only: there are no passwords. See the README for why.</p>
        </div>
      </section>
    </main>
  );
}
