import { useEffect, useState } from 'react';
import { api } from '../api.js';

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
      <div className="login-card">
        <h1>Collab Docs</h1>
        <p className="muted">
          A lightweight collaborative document editor. Sign in as one of the demo users to try sharing:
          open the same document as different people to see owner, editor and view-only access.
        </p>
        {error && <p role="alert" className="error">{error}</p>}
        {!users && !error && <p className="muted">Loading demo users…</p>}
        <ul className="user-list">
          {users?.map((u) => (
            <li key={u.id}>
              <button type="button" className="user-btn" disabled={busy} onClick={() => signIn(u.email)}>
                <span className="avatar" aria-hidden="true">{u.name[0]}</span>
                <span>
                  <strong>{u.name}</strong>
                  <br />
                  <span className="muted small">{u.email}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
        <p className="muted small">Demo sign-in only: there are no passwords. See the README for why.</p>
      </div>
    </main>
  );
}
