import Avatar from './Avatar.jsx';

export function Brand() {
  return (
    <span className="brand">
      <span className="brand-mark" aria-hidden="true">
        <svg width="18" height="18" viewBox="0 0 24 24" focusable="false">
          <path d="M6.5 3h7.2L18 7.3V20a1 1 0 0 1-1 1H6.5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Z" fill="#fff" />
          <path d="M13.7 3v3.3a1 1 0 0 0 1 1H18Z" fill="#B9BDFF" />
          <path d="M8.5 12.5h7M8.5 16h4.5" stroke="#4338CA" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      </span>
      <span className="brand-name">Collab Docs</span>
    </span>
  );
}

export default function Header({ user, onSignOut, children }) {
  return (
    <header className="topbar">
      <div className="topbar-left">{children}</div>
      <div className="topbar-right">
        <span className="who" title={user.email}>
          <Avatar name={user.name} size="sm" />
          <span className="who-name">{user.name.split(' ')[0]}</span>
        </span>
        <button type="button" className="btn" onClick={onSignOut}>Sign out</button>
      </div>
    </header>
  );
}
