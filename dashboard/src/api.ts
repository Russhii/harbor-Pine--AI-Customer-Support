export type TicketStatus = 'open' | 'answered' | 'escalated';
export type EventStatus = 'processing' | 'processed' | 'skipped' | 'failed';

export interface Ticket {
  id: number;
  gmail_thread_id: string;
  customer_email: string;
  subject: string;
  category: string | null;
  status: TicketStatus;
  proposed_action: string | null;
  created_at: string;
  updated_at: string;
}

export interface Message {
  id: number;
  ticket_id: number;
  gmail_message_id: string;
  direction: 'in' | 'out';
  from_address: string;
  body: string;
  created_at: string;
}

export interface TicketDetail extends Ticket {
  messages: Message[];
}

export interface EventRecord {
  id: number;
  gmail_message_id: string;
  status: EventStatus;
  attempts: number;
  error: string | null;
  result: Record<string, unknown> | null;
  created_at: string;
  processed_at: string | null;
}

export interface KBEntry {
  id: number;
  section: string;
  title: string;
  content: string;
  updated_at: string;
}

const AUTH_STORAGE_KEY = 'hp_dashboard_auth';

export function getStoredToken(): string | null {
  return sessionStorage.getItem(AUTH_STORAGE_KEY);
}

export function setStoredToken(username: string, password: string): string {
  const token = btoa(`${username}:${password}`);
  sessionStorage.setItem(AUTH_STORAGE_KEY, token);
  return token;
}

export function clearStoredToken(): void {
  sessionStorage.removeItem(AUTH_STORAGE_KEY);
}

async function request<T>(
  path: string,
  options: RequestInit = {},
  tokenOverride?: string,
): Promise<T> {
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
  return res.json() as Promise<T>;
}

export async function login(username: string, password: string): Promise<{ username: string }> {
  const token = btoa(`${username}:${password}`);
  const user = await request<{ username: string }>('/api/auth/me', {}, token);
  sessionStorage.setItem(AUTH_STORAGE_KEY, token);
  return user;
}

export function fetchMe(): Promise<{ username: string }> {
  return request('/api/auth/me');
}

export function fetchTickets(status?: TicketStatus): Promise<Ticket[]> {
  const qs = status ? `?status=${encodeURIComponent(status)}` : '';
  return request(`/api/tickets${qs}`);
}

export function fetchTicketDetail(id: number): Promise<TicketDetail> {
  return request(`/api/tickets/${id}`);
}

export function sendTicketReply(id: number, body: string): Promise<TicketDetail> {
  return request(`/api/tickets/${id}/reply`, {
    method: 'POST',
    body: JSON.stringify({ body }),
  });
}

export function fetchEvents(status?: EventStatus): Promise<EventRecord[]> {
  const qs = status ? `?status=${encodeURIComponent(status)}` : '';
  return request(`/api/events${qs}`);
}

export function retryEvent(id: number): Promise<EventRecord> {
  return request(`/api/events/${id}/retry`, { method: 'POST' });
}

export function fetchKBEntries(section?: string): Promise<KBEntry[]> {
  const qs = section ? `?section=${encodeURIComponent(section)}` : '';
  return request(`/api/kb${qs}`);
}

export function createKBEntry(payload: {
  section: string;
  title: string;
  content: string;
}): Promise<KBEntry> {
  return request('/api/kb', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function updateKBEntry(
  id: number,
  payload: { section?: string; title?: string; content?: string },
): Promise<KBEntry> {
  return request(`/api/kb/${id}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export function deleteKBEntry(id: number): Promise<{ deleted: boolean; id: number }> {
  return request(`/api/kb/${id}`, { method: 'DELETE' });
}
