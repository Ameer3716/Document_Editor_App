// Thin fetch wrapper that turns non-2xx responses into ApiError.
//
// The session lives in an HttpOnly, SameSite=Strict cookie set by the server. This code never sees or
// stores the token (nothing in localStorage), so a script injected into the page cannot steal it; the
// browser attaches the cookie to same-origin requests by itself.

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

let onUnauthorized = () => {};
export const setUnauthorizedHandler = (fn) => (onUnauthorized = fn);

async function request(method, path, { json, form } = {}) {
  const headers = {};
  let body;
  if (json !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(json);
  } else if (form) {
    body = form;
  }

  let res;
  try {
    res = await fetch(`/api${path}`, { method, headers, body, credentials: 'same-origin' });
  } catch {
    throw new ApiError(0, 'Cannot reach the server. Check your connection and try again.');
  }
  if (res.status === 204) return null;

  let data = null;
  try {
    data = await res.json();
  } catch {
    /* non-JSON error body */
  }
  if (!res.ok) {
    // A 401 on a normal call means the session ended. Sign-in attempts and the start-up "who am I?" check
    // handle their own 401.
    if (res.status === 401 && !path.startsWith('/auth/') && path !== '/me') onUnauthorized();
    throw new ApiError(res.status, data?.error || `Request failed (${res.status}).`);
  }
  return data;
}

export const api = {
  config: () => request('GET', '/config'),
  demoUsers: () => request('GET', '/auth/users'),
  register: (name, email, password) => request('POST', '/auth/register', { json: { name, email, password } }),
  login: (email, password) => request('POST', '/auth/login', { json: { email, password } }),
  demoLogin: (email) => request('POST', '/auth/demo', { json: { email } }),
  logout: () => request('POST', '/auth/logout'),
  me: () => request('GET', '/me'),
  listDocs: () => request('GET', '/documents'),
  createDoc: () => request('POST', '/documents', { json: {} }),
  importFile: (file) => {
    const form = new FormData();
    form.append('file', file);
    return request('POST', '/documents/import', { form });
  },
  // Convert a file to HTML for insertion into the open document (nothing is saved by this call).
  importPreview: (file) => {
    const form = new FormData();
    form.append('file', file);
    return request('POST', '/documents/import/preview', { form });
  },
  getDoc: (id) => request('GET', `/documents/${id}`),
  saveDoc: (id, patch) => request('PATCH', `/documents/${id}`, { json: patch }),
  deleteDoc: (id) => request('DELETE', `/documents/${id}`),
  sharing: (id) => request('GET', `/documents/${id}/sharing`),
  // `expiresInDays`: leave it out to keep the current expiry, null for "never", or 1..365.
  share: (id, { email, role, expiresInDays }) =>
    request('POST', `/documents/${id}/shares`, {
      json: { email, role, ...(expiresInDays !== undefined && { expiresInDays }) },
    }),
  unshare: (id, userId) => request('DELETE', `/documents/${id}/shares/${userId}`),
};
