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

const COPY = {
  signin: { title: 'Welcome back', hint: 'Sign in to open your documents.', button: 'Sign in' },
  signup: { title: 'Create your account', hint: 'It takes a few seconds. No email verification in this demo.', button: 'Create account' },
};

export default function Login({ onSignedIn }) {
  const [config, setConfig] = useState(null);
  const [demoUsers, setDemoUsers] = useState([]);
  const [mode, setMode] = useState('signin'); // 'signin' | 'signup'
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api
      .config()
      .then((c) => {
        setConfig(c);
        if (c.demoLogin) api.demoUsers().then((r) => setDemoUsers(r.users)).catch(() => {});
      })
      .catch((e) => {
        setConfig({ demoLogin: false, signUp: true });
        setError(e.message);
      });
  }, []);

  const set = (field) => (e) => setForm((f) => ({ ...f, [field]: e.target.value }));

  function switchMode(next) {
    setMode(next);
    setError('');
    setForm((f) => ({ ...f, password: '' }));
  }

  async function attempt(action) {
    setBusy(true);
    setError('');
    try {
      const r = await action();
      onSignedIn(r.token, r.user);
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }

  const submit = (e) => {
    e.preventDefault();
    return attempt(() =>
      mode === 'signup' ? api.register(form.name, form.email, form.password) : api.login(form.email, form.password),
    );
  };

  const copy = COPY[mode];
  const canSignUp = config?.signUp !== false;

  return (
    <main className="login">
      <header className="login-top"><Brand /></header>
      <section className="login-hero">
        <h1>Write together, share with care.</h1>
        <p className="lead">
          A lightweight collaborative editor with owner, manager, editor and view-only access.
        </p>
        <Illustration />
      </section>
      <section className="login-panel" aria-label="Account">
        <div className="login-card">
          <h2>{copy.title}</h2>
          <p className="muted">{copy.hint}</p>

          {canSignUp && (
            <div className="tabs" role="tablist" aria-label="Sign in or create an account">
              {['signin', 'signup'].map((m) => (
                <button
                  key={m}
                  type="button"
                  role="tab"
                  id={`tab-${m}`}
                  aria-selected={mode === m}
                  aria-controls="auth-panel"
                  className="tab"
                  onClick={() => switchMode(m)}
                >
                  {COPY[m].button}
                </button>
              ))}
            </div>
          )}

          {!config ? (
            <p className="muted">Loading…</p>
          ) : (
            <form id="auth-panel" role="tabpanel" aria-labelledby={`tab-${mode}`} className="auth-form" onSubmit={submit}>
              {mode === 'signup' && (
                <label className="field">
                  Name
                  <input type="text" autoComplete="name" required maxLength={80} value={form.name} onChange={set('name')} />
                </label>
              )}
              <label className="field">
                Email
                <input type="email" autoComplete="email" required maxLength={254} value={form.email} onChange={set('email')} />
              </label>
              <label className="field">
                Password
                <input
                  type="password"
                  autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                  required
                  minLength={mode === 'signup' ? 8 : undefined}
                  maxLength={128}
                  value={form.password}
                  onChange={set('password')}
                />
              </label>
              {mode === 'signup' && (
                <p className="muted small field-hint">
                  At least 8 characters. This is a demo app, so please don’t reuse a password from another site.
                </p>
              )}
              {error && <p role="alert" className="error">{error}</p>}
              <button type="submit" className="btn primary wide" disabled={busy}>
                {busy ? 'Please wait…' : copy.button}
              </button>
            </form>
          )}

          {config?.demoLogin && demoUsers.length > 0 && (
            <div className="demo">
              <div className="divider"><span>or try a demo account</span></div>
              <ul className="user-list compact">
                {demoUsers.map((u) => (
                  <li key={u.id}>
                    <button type="button" className="user-btn" disabled={busy} onClick={() => attempt(() => api.demoLogin(u.email))}>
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
              <p className="muted small note">
                Demo accounts have no password. Open the same document as different people to compare roles.
              </p>
            </div>
          )}
        </div>
      </section>
    </main>
  );
}
