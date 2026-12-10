// Thin fetch wrapper: attaches the session token and turns non-2xx responses into ApiError.
const TOKEN_KEY = 'collab-docs.token';

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

let onUnauthorized = () => {};
export const setUnauthorizedHandler = (fn) => (onUnauthorized = fn);

export const getToken = () => localStorage.getItem(TOKEN_KEY);
export const setToken = (t) => (t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY));

async function request(method, path, { json, form } = {}) {
  const headers = {};
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  let body;
  if (json !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(json);
  } else if (form) {
    body = form;
  }

  let res;
  try {
    res = await fetch(`/api${path}`, { method, headers, body });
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
    if (res.status === 401 && token) onUnauthorized();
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
  me: () => request('GET', '/me'),
  listDocs: () => request('GET', '/documents'),
  createDoc: () => request('POST', '/documents', { json: {} }),
  importFile: (file) => {
    const form = new FormData();
    form.append('file', file);
    return request('POST', '/documents/import', { form });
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
