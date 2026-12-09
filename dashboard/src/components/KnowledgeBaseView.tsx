import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  createKBEntry,
  deleteKBEntry,
  fetchKBEntries,
  updateKBEntry,
  type KBEntry,
} from '../api';

export function KnowledgeBaseView({ refreshKey }: { refreshKey: number }) {
  const [entries, setEntries] = useState<KBEntry[]>([]);
  const [sectionFilter, setSectionFilter] = useState<string>('all');
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editForm, setEditForm] = useState({ section: '', title: '', content: '' });
  const [newForm, setNewForm] = useState({ section: '', title: '', content: '' });
  const [showNew, setShowNew] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    fetchKBEntries()
      .then((rows) => {
        if (!cancelled) setEntries(rows);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load KB');
      });
    return () => {
      cancelled = true;
    };
  }, [refreshKey]);

  const sections = useMemo(
    () => Array.from(new Set(entries.map((e) => e.section))).sort(),
    [entries],
  );

  const visibleEntries = useMemo(
    () =>
      sectionFilter === 'all'
        ? entries
        : entries.filter((e) => e.section === sectionFilter),
    [entries, sectionFilter],
  );

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const created = await createKBEntry(newForm);
      setEntries((prev) => [...prev, created]);
      setNewForm({ section: '', title: '', content: '' });
      setShowNew(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create entry');
    } finally {
      setSaving(false);
    }
  }

  function startEdit(entry: KBEntry) {
    setEditingId(entry.id);
    setEditForm({ section: entry.section, title: entry.title, content: entry.content });
  }

  async function handleUpdate(e: FormEvent, id: number) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const updated = await updateKBEntry(id, editForm);
      setEntries((prev) => prev.map((item) => (item.id === id ? updated : item)));
      setEditingId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update entry');
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(id: number) {
    setError(null);
    try {
      await deleteKBEntry(id);
      setEntries((prev) => prev.filter((item) => item.id !== id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete entry');
    }
  }

  return (
    <div>
      <div className="filter-bar">
        <div className="filter-pills">
          <button
            type="button"
            className={`pill ${sectionFilter === 'all' ? 'active' : ''}`}
            onClick={() => setSectionFilter('all')}
          >
            All ({entries.length})
          </button>
          {sections.map((sec) => (
            <button
              key={sec}
              type="button"
              className={`pill ${sectionFilter === sec ? 'active' : ''}`}
              onClick={() => setSectionFilter(sec)}
            >
              {sec}
            </button>
          ))}
        </div>

        <button
          type="button"
          className="btn btn-primary"
          onClick={() => setShowNew((v) => !v)}
        >
          {showNew ? 'Cancel' : '+ New Entry'}
        </button>
      </div>

      {error && <div className="error-banner">{error}</div>}

      {showNew && (
        <form className="card kb-card" style={{ marginBottom: 16 }} onSubmit={handleCreate}>
          <div className="form-field">
            Section (e.g. shipping, paddle-boards)
            <input
              className="input"
              value={newForm.section}
              onChange={(e) => setNewForm({ ...newForm, section: e.target.value })}
              required
            />
          </div>
          <div className="form-field">
            Title
            <input
              className="input"
              value={newForm.title}
              onChange={(e) => setNewForm({ ...newForm, title: e.target.value })}
              required
            />
          </div>
          <div className="form-field">
            Content
            <textarea
              className="textarea"
              value={newForm.content}
              onChange={(e) => setNewForm({ ...newForm, content: e.target.value })}
              required
            />
          </div>
          <button className="btn btn-primary" disabled={saving}>
            {saving ? 'Saving...' : 'Create Entry'}
          </button>
        </form>
      )}

      <div className="kb-grid">
        {visibleEntries.map((entry) => (
          <div key={entry.id} className="card kb-card">
            {editingId === entry.id ? (
              <form onSubmit={(e) => handleUpdate(e, entry.id)}>
                <div className="form-field">
                  Section
                  <input
                    className="input"
                    value={editForm.section}
                    onChange={(e) => setEditForm({ ...editForm, section: e.target.value })}
                    required
                  />
                </div>
                <div className="form-field">
                  Title
                  <input
                    className="input"
                    value={editForm.title}
                    onChange={(e) => setEditForm({ ...editForm, title: e.target.value })}
                    required
                  />
                </div>
                <div className="form-field">
                  Content
                  <textarea
                    className="textarea"
                    value={editForm.content}
                    onChange={(e) => setEditForm({ ...editForm, content: e.target.value })}
                    required
                  />
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button className="btn btn-primary" type="submit" disabled={saving}>
                    Save
                  </button>
                  <button
                    className="btn"
                    type="button"
                    onClick={() => setEditingId(null)}
                  >
                    Cancel
                  </button>
                </div>
              </form>
            ) : (
              <>
                <div className="kb-card-header">
                  <div>
                    <span className="badge badge-neutral" style={{ marginRight: 8 }}>
                      {entry.section}
                    </span>
                    <strong>{entry.title}</strong>
                  </div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button
                      type="button"
                      className="btn"
                      onClick={() => startEdit(entry)}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      className="btn btn-danger"
                      onClick={() => handleDelete(entry.id)}
                    >
                      Delete
                    </button>
                  </div>
                </div>
                <div className="kb-content">{entry.content}</div>
              </>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
