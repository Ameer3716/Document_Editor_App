// Wording and small formatting helpers shared by the components.
// What each role is ALLOWED to do is never decided here: the server sends `document.permissions`
// (see server/permissions.js) and the UI only draws controls from it. This file is just the labels.

export const ROLE_LABEL = { owner: 'Owner', manager: 'Manager', editor: 'Can edit', viewer: 'View only' };

export const ROLE_HELP = {
  manager: 'Manager: can edit and manage sharing (but cannot make other managers).',
  editor: 'Can edit: can change the document.',
  viewer: 'View only: can read the document.',
};

// Choices offered for "how long does this access last". `days: null` means it never expires.
export const EXPIRY_CHOICES = [
  { value: 'never', label: 'No expiry', days: null },
  { value: '1', label: '1 day', days: 1 },
  { value: '7', label: '7 days', days: 7 },
  { value: '30', label: '30 days', days: 30 },
];
export const daysFor = (value) => EXPIRY_CHOICES.find((c) => c.value === value)?.days ?? null;

export const fmtDate = (iso) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** "6 days", "3 hours", "under an hour"; null once the time has passed. */
export function timeLeft(iso, now = Date.now()) {
  const ms = new Date(iso).getTime() - now;
  if (!(ms > 0)) return null;
  const hours = ms / 3_600_000;
  if (hours < 1) return 'under an hour';
  if (hours < 48) {
    const h = Math.round(hours);
    return `${h} hour${h === 1 ? '' : 's'}`;
  }
  return `${Math.round(hours / 24)} days`;
}

/** "Ends in 6 days" / "Expired Dec 10, 2026, 3:00 PM". */
export function expiryLabel(iso, now = Date.now()) {
  const left = timeLeft(iso, now);
  return left ? `Ends in ${left}` : `Expired ${fmtDate(iso)}`;
}
