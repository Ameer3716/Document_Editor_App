export default function Header({ user, onSignOut, children }) {
  return (
    <header className="topbar">
      <div className="topbar-left">{children}</div>
      <div className="topbar-right">
        <span className="who" title={user.email}>
          <span className="avatar small" aria-hidden="true">{user.name[0]}</span>
          {user.name}
        </span>
        <button type="button" className="btn ghost" onClick={onSignOut}>Sign out</button>
      </div>
    </header>
  );
}
