// Thin client for the login server. Sessions live in localStorage; nothing else is sent to the server.
const KEY = 'cadbook.session';

async function request(path, { method = 'GET', body, token } = {}) {
  const res = await fetch(path, {
    method,
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* non-JSON error page */
  }
  if (!res.ok) {
    const error = new Error(data?.error ?? `Server answered ${res.status}`);
    error.status = res.status;
    throw error;
  }
  return data;
}

export const getConfig = () => request('/api/config');
export const register = (body) => request('/api/auth/register', { method: 'POST', body });
export const login = (body) => request('/api/auth/login', { method: 'POST', body });
export const loginWithCode = (body) => request('/api/auth/code', { method: 'POST', body });
export const whoami = (token) => request('/api/auth/me', { token });
export const interpretRequest = (token, body) => request('/api/ai/interpret', { method: 'POST', body, token });
export const askAutodraw = (token, body) => request('/api/ai/autodraw', { method: 'POST', body, token });

export function loadSession(storage = globalThis.localStorage) {
  try {
    const s = JSON.parse(storage.getItem(KEY));
    return s?.token && s?.user?.id ? s : null;
  } catch {
    return null;
  }
}
export const saveSession = (session, storage = globalThis.localStorage) => storage.setItem(KEY, JSON.stringify(session));
export const clearSession = (storage = globalThis.localStorage) => storage.removeItem(KEY);
