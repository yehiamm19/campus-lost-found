// Login page: signs in with email + password and starts the session cookie.
import { useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { login } from '../api.js';
import { useAuth } from '../auth.jsx';
import { ErrorAlert } from '../components/Feedback.jsx';

export default function Login() {
  const { user, ready, setUser } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState([]);
  const [submitting, setSubmitting] = useState(false);

  const from = location.state?.from || '/';

  if (ready && user) return <Navigate to={from} replace />;

  async function handleSubmit(event) {
    event.preventDefault();
    setErrors([]);
    setSubmitting(true);
    try {
      const data = await login(email, password);
      setUser(data.user);
      navigate(from, { replace: true });
    } catch (err) {
      setErrors(err.details?.length ? err.details : [err.message]);
      setSubmitting(false);
    }
  }

  return (
    <div className="auth-shell">
      <form className="form-panel auth-panel" onSubmit={handleSubmit}>
        <h1 className="page-title">Log in</h1>
        <p className="page-lede">Sign in to report items, manage your own reports and update their status.</p>

        {location.state?.from === '/report' && (
          <div className="alert alert-success" role="status">Please sign in first to report an item.</div>
        )}
        {location.state?.from === '/admin' && (
          <div className="alert alert-success" role="status">Please sign in with an admin account to open the admin page.</div>
        )}

        {errors.length > 0 && (
          <ErrorAlert
            message={errors.length === 1 ? errors[0] : (
              <ul className="mb-0 ps-3">
                {errors.map((e) => <li key={e}>{e}</li>)}
              </ul>
            )}
          />
        )}

        <div className="mb-3">
          <label htmlFor="login-email" className="form-label">Email</label>
          <input id="login-email" type="email" className="form-control" required autoComplete="email"
            placeholder="you@campus.local" value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>

        <div className="mb-4">
          <label htmlFor="login-password" className="form-label">Password</label>
          <input id="login-password" type="password" className="form-control" required autoComplete="current-password"
            value={password} onChange={(e) => setPassword(e.target.value)} />
        </div>

        <div className="form-actions">
          <button type="submit" className="btn btn-primary" disabled={submitting}>
            {submitting ? 'Signing in…' : 'Log in'}
          </button>
          <Link to="/register" state={{ from }} className="text-link">Create an account</Link>
        </div>
      </form>
    </div>
  );
}
