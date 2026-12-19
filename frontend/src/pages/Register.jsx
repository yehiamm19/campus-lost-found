// Registration page: full name, student ID, email and password.
// Self-registration always creates a normal user account.
import { useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { registerAccount } from '../api.js';
import { useAuth } from '../auth.jsx';
import { ErrorAlert } from '../components/Feedback.jsx';

export default function Register() {
  const { user, ready, setUser } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [form, setForm] = useState({ name: '', student_id: '', email: '', password: '', confirm: '' });
  const [errors, setErrors] = useState([]);
  const [submitting, setSubmitting] = useState(false);

  const from = location.state?.from || '/';

  if (ready && user) return <Navigate to={from} replace />;

  const update = (field) => (event) => setForm({ ...form, [field]: event.target.value });

  async function handleSubmit(event) {
    event.preventDefault();
    setErrors([]);
    const clientErrors = [];
    if (form.password.length < 8) clientErrors.push('Password must be at least 8 characters.');
    if (form.password !== form.confirm) clientErrors.push('Passwords do not match.');
    if (clientErrors.length) {
      setErrors(clientErrors);
      return;
    }
    setSubmitting(true);
    try {
      const data = await registerAccount({
        name: form.name,
        student_id: form.student_id,
        email: form.email,
        password: form.password,
      });
      setUser(data.user);
      navigate(from === '/login' || from === '/register' ? '/' : from, { replace: true });
    } catch (err) {
      setErrors(err.details?.length ? err.details : [err.message]);
      setSubmitting(false);
    }
  }

  return (
    <div className="auth-shell">
      <form className="form-panel auth-panel" onSubmit={handleSubmit}>
        <h1 className="page-title">Create account</h1>
        <p className="page-lede">Register once, then post your lost or found items and manage them from your account.</p>

        {location.state?.from === '/report' && (
          <div className="alert alert-success" role="status">Create an account to report an item.</div>
        )}
        {errors.length > 0 && (
          <ErrorAlert
            message={
              <ul className="mb-0 ps-3">
                {errors.map((e) => <li key={e}>{e}</li>)}
              </ul>
            }
          />
        )}

        <div className="mb-3">
          <label htmlFor="reg-name" className="form-label">Full name</label>
          <input id="reg-name" className="form-control" required autoComplete="name" maxLength={80}
            placeholder="e.g. Yehia Mohamed" value={form.name} onChange={update('name')} />
        </div>

        <div className="row g-3">
          <div className="col-md-6 mb-3">
            <label htmlFor="reg-student-id" className="form-label">Student ID</label>
            <input id="reg-student-id" className="form-control" required maxLength={30}
              placeholder="e.g. 23101609" value={form.student_id} onChange={update('student_id')} />
            <p className="field-hint">3 to 30 letters, numbers or hyphens.</p>
          </div>
          <div className="col-md-6 mb-3">
            <label htmlFor="reg-email" className="form-label">Email</label>
            <input id="reg-email" type="email" className="form-control" required autoComplete="email" maxLength={160}
              placeholder="you@campus.local" value={form.email} onChange={update('email')} />
          </div>
        </div>

        <div className="row g-3">
          <div className="col-md-6 mb-3">
            <label htmlFor="reg-password" className="form-label">Password</label>
            <input id="reg-password" type="password" className="form-control" required autoComplete="new-password"
              minLength={8} maxLength={100} value={form.password} onChange={update('password')} />
            <p className="field-hint">At least 8 characters.</p>
          </div>
          <div className="col-md-6 mb-3">
            <label htmlFor="reg-confirm" className="form-label">Confirm password</label>
            <input id="reg-confirm" type="password" className="form-control" required autoComplete="new-password"
              minLength={8} maxLength={100} value={form.confirm} onChange={update('confirm')} />
          </div>
        </div>

        <div className="form-actions">
          <button type="submit" className="btn btn-primary" disabled={submitting}>
            {submitting ? 'Creating account…' : 'Create account'}
          </button>
          <Link to="/login" state={{ from }} className="text-link">Already have an account? Log in</Link>
        </div>
      </form>
    </div>
  );
}
