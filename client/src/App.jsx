import { useCallback, useEffect, useState } from 'react';
import { api, setUnauthorizedHandler } from './api.js';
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
  const [booting, setBooting] = useState(true); // asking the server whether the cookie is still a valid session
  const [route, setRoute] = useState(parseRoute);

  // The session ended (expired, or the account is gone): just return to the sign-in screen.
  const endSession = useCallback(() => {
    setUser(null);
    window.location.hash = '#/';
  }, []);

  // The user chose to sign out: also ask the server to clear the cookie (JavaScript cannot, it is HttpOnly).
  const signOut = useCallback(() => {
    api.logout().catch(() => {});
    endSession();
  }, [endSession]);

  useEffect(() => {
    setUnauthorizedHandler(endSession);
    const onHash = () => setRoute(parseRoute());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [endSession]);

  useEffect(() => {
    api
      .me()
      .then((r) => setUser(r.user))
      .catch(() => {}) // no valid cookie: show the sign-in screen
      .finally(() => setBooting(false));
  }, []);

  if (booting) return <div className="center muted">Loading…</div>;
  if (!user) return <Login onSignedIn={setUser} />;

  const go = (hash) => (window.location.hash = hash);

  return route.name === 'doc' ? (
    <Editor key={route.id} docId={route.id} user={user} onBack={() => go('#/')} onSignOut={signOut} />
  ) : (
    <DocList user={user} onOpen={(id) => go(`#/doc/${id}`)} onSignOut={signOut} />
  );
}
