import { useEffect, useState, type FormEvent } from 'react';
import {
  fetchTicketDetail,
  fetchTickets,
  sendTicketReply,
  type Ticket,
  type TicketDetail,
  type TicketStatus,
} from '../api';

const STATUS_FILTERS: Array<{ label: string; value?: TicketStatus }> = [
  { label: 'All' },
  { label: 'Escalated', value: 'escalated' },
  { label: 'Open', value: 'open' },
  { label: 'Answered', value: 'answered' },
];

export function TicketsView({ refreshKey }: { refreshKey: number }) {
  const [statusFilter, setStatusFilter] = useState<TicketStatus | undefined>('escalated');
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [detail, setDetail] = useState<TicketDetail | null>(null);
  const [replyBody, setReplyBody] = useState('');
  const [loadingList, setLoadingList] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoadingList(true);
    setError(null);
    fetchTickets(statusFilter)
      .then((rows) => {
        if (cancelled) return;
        setTickets(rows);
        if (rows.length > 0 && !rows.some((r) => r.id === selectedId)) {
          setSelectedId(rows[0].id);
        } else if (rows.length === 0) {
          setSelectedId(null);
          setDetail(null);
        }
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load tickets');
      })
      .finally(() => {
        if (!cancelled) setLoadingList(false);
      });
    return () => {
      cancelled = true;
    };
  }, [statusFilter, refreshKey]);

  useEffect(() => {
    if (selectedId === null) return;
    let cancelled = false;
    fetchTicketDetail(selectedId)
      .then((d) => {
        if (!cancelled) setDetail(d);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load ticket');
      });
    return () => {
      cancelled = true;
    };
  }, [selectedId, refreshKey]);

  async function handleReply(e: FormEvent) {
    e.preventDefault();
    if (!detail || !replyBody.trim()) return;
    setSending(true);
    setError(null);
    try {
      const updated = await sendTicketReply(detail.id, replyBody.trim());
      setDetail(updated);
      setReplyBody('');
      setTickets((prev) => prev.map((t) => (t.id === updated.id ? { ...t, ...updated } : t)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send reply');
    } finally {
      setSending(false);
    }
  }

  return (
    <div>
      <div className="filter-bar">
        <div className="filter-pills">
          {STATUS_FILTERS.map((f) => (
            <button
              key={f.label}
              type="button"
              className={`pill ${statusFilter === f.value ? 'active' : ''}`}
              onClick={() => setStatusFilter(f.value)}
            >
              {f.label}
            </button>
          ))}
        </div>
        <span className="user-pill">
          {loadingList ? 'Loading...' : `${tickets.length} ticket(s)`}
        </span>
      </div>

      {error && <div className="error-banner">{error}</div>}

      <div className="split-layout">
        <div className="card ticket-list">
          {tickets.length === 0 ? (
            <div className="empty-state">No tickets match this filter.</div>
          ) : (
            tickets.map((t) => (
              <button
                key={t.id}
                type="button"
                className={`ticket-item ${selectedId === t.id ? 'selected' : ''}`}
                onClick={() => setSelectedId(t.id)}
              >
                <div className="ticket-item-top">
                  <span className="ticket-subject">{t.subject || '(No subject)'}</span>
                  <span className={`badge badge-${t.status}`}>{t.status}</span>
                </div>
                <div className="ticket-meta">
                  <span>{t.customer_email}</span>
                  <span>{t.category ?? 'uncategorized'}</span>
                </div>
                {t.proposed_action && (
                  <div className="ticket-meta">
                    <span>Proposed: {t.proposed_action}</span>
                  </div>
                )}
              </button>
            ))
          )}
        </div>

        <div className="card ticket-detail">
          {!detail ? (
            <div className="empty-state">Select a ticket to view the conversation.</div>
          ) : (
            <>
              <div className="detail-header">
                <div>
                  <h2>{detail.subject || '(No subject)'}</h2>
                  <div className="user-pill">
                    {detail.customer_email} &middot; {detail.category ?? 'uncategorized'}
                    {detail.proposed_action ? ` · Proposed: ${detail.proposed_action}` : ''}
                  </div>
                </div>
                <span className={`badge badge-${detail.status}`}>{detail.status}</span>
              </div>

              <div className="messages-list">
                {detail.messages.map((m) => (
                  <div key={m.id} className={`message-bubble ${m.direction}`}>
                    <div className="message-header">
                      <strong>
                        {m.direction === 'in' ? 'Customer' : 'Support'} ({m.from_address})
                      </strong>
                      <span>{new Date(m.created_at).toLocaleString()}</span>
                    </div>
                    <div className="message-body">{m.body}</div>
                  </div>
                ))}
              </div>

              <form className="reply-form" onSubmit={handleReply}>
                <label className="form-field" style={{ marginBottom: 0 }}>
                  Send Reply as Human Agent (clears escalation label)
                  <textarea
                    className="textarea"
                    placeholder="Write your reply to the customer..."
                    value={replyBody}
                    onChange={(e) => setReplyBody(e.target.value)}
                    required
                  />
                </label>
                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <button
                    className="btn btn-primary"
                    type="submit"
                    disabled={sending || !replyBody.trim()}
                  >
                    {sending ? 'Sending...' : 'Send Reply & Mark Answered'}
                  </button>
                </div>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
