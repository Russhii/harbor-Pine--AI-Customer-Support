import { useEffect, useState } from 'react';
import './App.css';
import { clearStoredToken, fetchMe, getStoredToken } from './api';
import { EventsView } from './components/EventsView';
import { KnowledgeBaseView } from './components/KnowledgeBaseView';
import { LoginView } from './components/LoginView';
import { TicketsView } from './components/TicketsView';

type Tab = 'tickets' | 'events' | 'kb';

export function App() {
  const [username, setUsername] = useState<string | null>(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [tab, setTab] = useState<Tab>('tickets');
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    const token = getStoredToken();
    if (!token) {
      setCheckingAuth(false);
      return;
    }
    fetchMe()
      .then((u) => setUsername(u.username))
      .catch(() => clearStoredToken())
      .finally(() => setCheckingAuth(false));
  }, []);

  function handleLogout() {
    clearStoredToken();
    setUsername(null);
  }

  if (checkingAuth) {
    return <div className="empty-state">Checking session...</div>;
  }

  if (!username) {
    return <LoginView onSuccess={(u) => setUsername(u)} />;
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-dot" />
          Harbor &amp; Pine Support
        </div>

        <nav className="nav-tabs">
          <button
            type="button"
            className={`nav-tab ${tab === 'tickets' ? 'active' : ''}`}
            onClick={() => setTab('tickets')}
          >
            Tickets
          </button>
          <button
            type="button"
            className={`nav-tab ${tab === 'events' ? 'active' : ''}`}
            onClick={() => setTab('events')}
          >
            Events
          </button>
          <button
            type="button"
            className={`nav-tab ${tab === 'kb' ? 'active' : ''}`}
            onClick={() => setTab('kb')}
          >
            Knowledge Base
          </button>
        </nav>

        <div className="topbar-actions">
          <span className="user-pill">Signed in as {username}</span>
          <button
            type="button"
            className="btn"
            onClick={() => setRefreshKey((k) => k + 1)}
          >
            Refresh
          </button>
          <button type="button" className="btn" onClick={handleLogout}>
            Sign out
          </button>
        </div>
      </header>

      <main className="main-content">
        {tab === 'tickets' && <TicketsView refreshKey={refreshKey} />}
        {tab === 'events' && <EventsView refreshKey={refreshKey} />}
        {tab === 'kb' && <KnowledgeBaseView refreshKey={refreshKey} />}
      </main>
    </div>
  );
}

export default App;
