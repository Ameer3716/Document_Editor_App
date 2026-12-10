// Each person gets their own muted colour: the three demo users have fixed ones, anyone else is
// assigned one from a small palette by hashing their name, so the colour is stable across sessions.
const FIXED = { alice: '#4338CA', bob: '#D9962B', carol: '#1F9A96' };
const PALETTE = ['#4338CA', '#D9962B', '#1F9A96', '#B8456B', '#5B6B8C', '#3E8E5A'];

export function avatarColor(name = '') {
  const first = name.trim().split(/\s+/)[0]?.toLowerCase() ?? '';
  if (FIXED[first]) return FIXED[first];
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return PALETTE[h % PALETTE.length];
}

export default function Avatar({ name, size = 'md' }) {
  return (
    <span className={`avatar ${size}`} style={{ background: avatarColor(name) }} aria-hidden="true">
      {name?.[0]?.toUpperCase() ?? '?'}
    </span>
  );
}
