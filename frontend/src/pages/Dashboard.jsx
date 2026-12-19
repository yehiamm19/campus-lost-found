// Dashboard: board search, totals (from PostgreSQL via GET /api/items/stats) and the 5 newest reports.
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { getStats } from '../api.js';
import { useAuth } from '../auth.jsx';
import { ErrorAlert, Loading } from '../components/Feedback.jsx';
import { StatusBadge, TypeBadge } from '../components/Badges.jsx';

function Tally({ label, value, variant }) {
  return (
    <li className={`tally-item tally-item--${variant}`}>
      <span className="tally-value" data-testid={`stat-${variant}`}>{value}</span>
      <span className="tally-label">{label}</span>
    </li>
  );
}

export default function Dashboard() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [stats, setStats] = useState(null);
  const [error, setError] = useState('');
  const [searchText, setSearchText] = useState('');

  useEffect(() => {
    getStats()
      .then(setStats)
      .catch((err) => setError(err.message));
  }, []);

  function handleSearch(event) {
    event.preventDefault();
    const query = searchText.trim();
    navigate(query ? `/items?search=${encodeURIComponent(query)}` : '/items');
  }

  if (error) return <ErrorAlert message={error} />;
  if (!stats) return <Loading />;

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">Campus board</h1>
          <p className="page-lede">Report something lost or found, then search the board to help it get back home.</p>
        </div>
      </div>

      {!user && (
        <div className="guest-callout" role="note">
          <p>
            <strong>Welcome to the campus board.</strong> Everyone can browse reported items and see the
            contact phone. Sign in with your account to report a lost or found item.
          </p>
          <div className="guest-callout__actions">
            <Link to="/login" state={{ from: '/' }} className="btn btn-primary">Log in</Link>
            <Link to="/register" state={{ from: '/' }} className="btn btn-outline-primary">Create account</Link>
          </div>
        </div>
      )}

      <section className="board-panel" aria-label="Search and totals">
        <form className="board-search" onSubmit={handleSearch} role="search">
          <div className="board-search__field">
            <label htmlFor="board-search" className="form-label">Search reported items</label>
            <div className="input-group">
              <input
                id="board-search"
                type="search"
                className="form-control"
                placeholder="e.g. wallet or backpack"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
              />
              <button className="btn btn-primary" type="submit">Search</button>
            </div>
          </div>
          <div className="board-search__links">
            <span className="quick-label">Browse by type:</span>
            <Link to="/items?type=LOST" className="chip-link chip-link--lost">Lost</Link>
            <Link to="/items?type=FOUND" className="chip-link chip-link--found">Found</Link>
          </div>
        </form>

        <ul className="board-tally" aria-label="Report totals">
          <Tally label="Total reports" value={stats.total} variant="total" />
          <Tally label="Lost items" value={stats.lost} variant="lost" />
          <Tally label="Found items" value={stats.found} variant="found" />
          <Tally label="Returned" value={stats.returned} variant="returned" />
        </ul>
      </section>

      <section className="board-section" aria-labelledby="recent-heading">
        <div className="section-head">
          <h2 id="recent-heading" className="section-title">Recently reported</h2>
          <Link to="/items" className="text-link">View all items <span aria-hidden="true">→</span></Link>
        </div>

        {stats.recent.length === 0 ? (
          <div className="empty-state">
            <p>No items have been reported yet.</p>
            {user ? (
              <Link to="/report" className="btn btn-primary">Report the first item</Link>
            ) : (
              <Link to="/login" state={{ from: '/report' }} className="btn btn-primary">Log in to report an item</Link>
            )}
          </div>
        ) : (
          <ul className="notice-list">
            {stats.recent.map((item) => (
              <li key={item.id} className={`notice-row notice-row--${item.type === 'LOST' ? 'lost' : 'found'}`}>
                {item.photo_url && (
                  <img className="notice-row__thumb" src={item.photo_url} alt="" loading="lazy" />
                )}
                <div className="notice-row__main">
                  <div className="notice-row__badges">
                    <TypeBadge type={item.type} />
                    <StatusBadge status={item.status} />
                  </div>
                  <Link to={`/items/${item.id}`} className="notice-row__title">{item.title}</Link>
                  <p className="notice-row__meta">
                    {item.category} <span aria-hidden="true">·</span> {item.location}
                  </p>
                </div>
                <time className="notice-row__date" dateTime={item.date_reported}>{item.date_reported}</time>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
