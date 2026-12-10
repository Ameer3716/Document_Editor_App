import { useCallback, useEffect, useState } from 'react';
import { api, getToken, setToken, setUnauthorizedHandler } from './api.js';
import Login from './components/Login.jsx';
import DocList from './components/DocList.jsx';
import Editor from './components/Editor.jsx';

// Tiny hash router: "#/" is the document list, "#/doc/<id>" is the editor.
function parseRoute() {
  const m = window.location.hash.match(/^#\/doc\/([\w-]+)$/);
  return m ? { name: 'doc', id: m[1] } : { name: 'list' };
}

export default function App() {
  const [user, setUser] = useState(null);
  const [booting, setBooting] = useState(Boolean(getToken()));
  const [route, setRoute] = useState(parseRoute);

  const signOut = useCallback(() => {
    setToken(null);
    setUser(null);
    window.location.hash = '#/';
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(signOut);
    const onHash = () => setRoute(parseRoute());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [signOut]);

  useEffect(() => {
    if (!getToken()) return;
    api
      .me()
      .then((r) => setUser(r.user))
      .catch(() => setToken(null))
      .finally(() => setBooting(false));
  }, []);

  const signIn = (token, u) => {
    setToken(token);
    setUser(u);
  };

  if (booting) return <div className="center muted">Loading…</div>;
  if (!user) return <Login onSignedIn={signIn} />;

  const go = (hash) => (window.location.hash = hash);

  return route.name === 'doc' ? (
    <Editor key={route.id} docId={route.id} user={user} onBack={() => go('#/')} onSignOut={signOut} />
  ) : (
    <DocList user={user} onOpen={(id) => go(`#/doc/${id}`)} onSignOut={signOut} />
  );
}
