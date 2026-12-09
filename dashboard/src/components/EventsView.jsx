import { useEffect, useState } from 'react';
import { fetchEvents, retryEvent } from '../api';

const STATUS_FILTERS = [
  { label: 'All' },
  { label: 'Failed', value: 'failed' },
  { label: 'Processed', value: 'processed' },
  { label: 'Skipped', value: 'skipped' },
  { label: 'Processing', value: 'processing' },
];

export function EventsView({ refreshKey }) {
  const [statusFilter, setStatusFilter] = useState(undefined);
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(false);
  const [retryingId, setRetryingId] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const rows = await fetchEvents(statusFilter);
        if (!cancelled) setEvents(rows);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load events');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [statusFilter, refreshKey]);

  async function handleRetry(id) {
    setRetryingId(id);
    setError(null);
    try {
      const updated = await retryEvent(id);
      setEvents((prev) => prev.map((ev) => (ev.id === id ? updated : ev)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Retry failed');
    } finally {
      setRetryingId(null);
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
          {loading ? 'Loading...' : `${events.length} event(s)`}
        </span>
      </div>

      {error && <div className="error-banner">{error}</div>}

      <div className="card table-wrap">
        {events.length === 0 ? (
          <div className="empty-state">No events found.</div>
        ) : (
          <table>
            <thead>
              <tr>
                <th>ID</th>
                <th>Gmail Message ID</th>
                <th>Status</th>
                <th>Attempts</th>
                <th>Details / Error</th>
                <th>Created</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {events.map((ev) => (
                <tr key={ev.id}>
                  <td>{ev.id}</td>
                  <td>
                    <code>{ev.gmail_message_id}</code>
                  </td>
                  <td>
                    <span className={`badge badge-${ev.status}`}>{ev.status}</span>
                  </td>
                  <td>{ev.attempts}</td>
                  <td style={{ maxWidth: 420 }}>
                    {ev.error ? (
                      <span style={{ color: 'var(--danger)' }}>{ev.error}</span>
                    ) : ev.result ? (
                      <span className="user-pill">
                        {String(ev.result.action ?? ev.result.reason ?? JSON.stringify(ev.result))}
                      </span>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td>{new Date(ev.created_at).toLocaleString()}</td>
                  <td>
                    {ev.status === 'failed' && (
                      <button
                        type="button"
                        className="btn"
                        disabled={retryingId === ev.id}
                        onClick={() => handleRetry(ev.id)}
                      >
                        {retryingId === ev.id ? 'Retrying...' : 'Retry'}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
