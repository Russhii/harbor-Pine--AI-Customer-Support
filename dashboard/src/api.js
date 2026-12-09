const AUTH_STORAGE_KEY = 'hp_dashboard_auth';

export function getStoredToken() {
  return sessionStorage.getItem(AUTH_STORAGE_KEY);
}

export function clearStoredToken() {
  sessionStorage.removeItem(AUTH_STORAGE_KEY);
}

async function request(path, options = {}, tokenOverride) {
  const token = tokenOverride ?? getStoredToken();
  const headers = new Headers(options.headers);
  if (token) {
    headers.set('Authorization', `Basic ${token}`);
  }
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(path, { ...options, headers });
  if (!res.ok) {
    let detail = `Request failed (${res.status})`;
    try {
      const data = await res.json();
      if (data?.detail) detail = String(data.detail);
    } catch {
      // ignore non-JSON error bodies
    }
    throw new Error(detail);
  }
  return res.json();
}

export async function login(username, password) {
  const token = btoa(`${username}:${password}`);
  const user = await request('/api/auth/me', {}, token);
  sessionStorage.setItem(AUTH_STORAGE_KEY, token);
  return user;
}

export function fetchMe() {
  return request('/api/auth/me');
}

export function fetchTickets(status) {
  const qs = status ? `?status=${encodeURIComponent(status)}` : '';
  return request(`/api/tickets${qs}`);
}

export function fetchTicketDetail(id) {
  return request(`/api/tickets/${id}`);
}

export function sendTicketReply(id, body) {
  return request(`/api/tickets/${id}/reply`, {
    method: 'POST',
    body: JSON.stringify({ body }),
  });
}

export function fetchEvents(status) {
  const qs = status ? `?status=${encodeURIComponent(status)}` : '';
  return request(`/api/events${qs}`);
}

export function retryEvent(id) {
  return request(`/api/events/${id}/retry`, { method: 'POST' });
}

export function fetchKBEntries(section) {
  const qs = section ? `?section=${encodeURIComponent(section)}` : '';
  return request(`/api/kb${qs}`);
}

export function createKBEntry(payload) {
  return request('/api/kb', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function updateKBEntry(id, payload) {
  return request(`/api/kb/${id}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export function deleteKBEntry(id) {
  return request(`/api/kb/${id}`, { method: 'DELETE' });
}
