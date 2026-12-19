import { useEffect, useMemo, useState } from 'react';
import { Link, Navigate, NavLink, Route, Routes, useLocation } from 'react-router-dom';
import logo from '../logo.png';
import { AuthContext, useAuth } from './auth.jsx';
import { getMe, logout as logoutRequest } from './api.js';
import { Loading } from './components/Feedback.jsx';
import Dashboard from './pages/Dashboard.jsx';
import ReportItem from './pages/ReportItem.jsx';
import BrowseItems from './pages/BrowseItems.jsx';
import ItemDetails from './pages/ItemDetails.jsx';
import EditItem from './pages/EditItem.jsx';
import Login from './pages/Login.jsx';
import Register from './pages/Register.jsx';
import Admin from './pages/Admin.jsx';
import Agent from './pages/Agent.jsx';
import NotFound from './pages/NotFound.jsx';

const navClass = ({ isActive }) => `site-nav__link${isActive ? ' is-active' : ''}`;
const ctaClass = ({ isActive }) => `site-nav__link site-nav__link--cta${isActive ? ' is-active' : ''}`;

function RequireAuth({ children }) {
  const { user, ready } = useAuth();
  const location = useLocation();
  if (!ready) return <Loading />;
  if (!user) {
    return <Navigate to="/login" state={{ from: location.pathname + location.search }} replace />;
  }
  return children;
}

function RequireAdmin({ children }) {
  const { user, ready } = useAuth();
  const location = useLocation();
  if (!ready) return <Loading />;
  if (!user) {
    return <Navigate to="/login" state={{ from: location.pathname + location.search }} replace />;
  }
  if (user.role !== 'admin') {
    return (
      <div className="empty-state not-found">
        <h1 className="page-title">Admin access only</h1>
        <p className="page-lede">Your account does not have permission to open this page.</p>
        <Link to="/" className="btn btn-primary">Back to the campus board</Link>
      </div>
    );
  }
  return children;
}

export default function App() {
  const [user, setUser] = useState(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    getMe()
      .then((data) => setUser(data.user || null))
      .catch(() => setUser(null))
      .finally(() => setReady(true));
  }, []);

  const authValue = useMemo(() => ({
    user,
    ready,
    setUser,
    logout: async () => {
      try {
        await logoutRequest();
      } catch {
        // Even if the request fails, clear the local state.
      }
      setUser(null);
    },
  }), [user, ready]);

  return (
    <AuthContext.Provider value={authValue}>
      <header className="site-header">
        <div className="container site-header__inner">
          <NavLink className="brand" to="/" aria-label="Campus Lost and Found home">
            <img className="brand-logo" src={logo} alt="" />
          </NavLink>

          <nav aria-label="Main navigation">
            <ul className="site-nav">
              <li><NavLink className={navClass} to="/" end>Dashboard</NavLink></li>
              <li><NavLink className={navClass} to="/items">Browse items</NavLink></li>
              <li><NavLink className={ctaClass} to="/report">Report an item</NavLink></li>
              {user && (
                <li><NavLink className={navClass} to="/agent">AI agent</NavLink></li>
              )}
              {user?.role === 'admin' && (
                <li><NavLink className={navClass} to="/admin">Admin</NavLink></li>
              )}
              {user ? (
                <li className="site-nav__account">
                  <span className="site-nav__user" title={user.email}>
                    {user.name}
                    <span className="site-nav__role">{user.role}</span>
                  </span>
                  <button type="button" className="site-nav__logout" onClick={authValue.logout}>Log out</button>
                </li>
              ) : (
                <>
                  <li><NavLink className={navClass} to="/login">Log in</NavLink></li>
                  <li><NavLink className={navClass} to="/register">Create account</NavLink></li>
                </>
              )}
            </ul>
          </nav>
        </div>
      </header>

      <main className="container app-main">
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/login" element={<Login />} />
          <Route path="/register" element={<Register />} />
          <Route path="/items" element={<BrowseItems />} />
          <Route path="/items/:id" element={<ItemDetails />} />
          <Route path="/items/:id/edit" element={<RequireAuth><EditItem /></RequireAuth>} />
          <Route path="/report" element={<RequireAuth><ReportItem /></RequireAuth>} />
          <Route path="/admin" element={<RequireAdmin><Admin /></RequireAdmin>} />
          <Route path="/agent" element={<RequireAuth><Agent /></RequireAuth>} />
          <Route path="*" element={<NotFound />} />
        </Routes>
      </main>

      <footer className="site-footer">
        CSE363 Cloud Computing · Alamein International University
      </footer>
    </AuthContext.Provider>
  );
}
