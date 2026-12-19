// Admin page (admins only): manage accounts (create, change role, delete)
// and manage all reported items (view, edit, delete).
import { Fragment, useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  adminChangePassword,
  adminCreateUser,
  adminDeleteUser,
  adminListUsers,
  adminUpdateUserRole,
  deleteItem,
  listItems,
} from '../api.js';
import { useAuth } from '../auth.jsx';
import { ErrorAlert, Loading } from '../components/Feedback.jsx';
import { StatusBadge, TypeBadge } from '../components/Badges.jsx';

const EMPTY_ACCOUNT = { name: '', email: '', student_id: '', password: '', role: 'user' };

export default function Admin() {
  const { user } = useAuth();
  const [users, setUsers] = useState(null);
  const [items, setItems] = useState(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [accountForm, setAccountForm] = useState(EMPTY_ACCOUNT);
  const [accountErrors, setAccountErrors] = useState([]);
  const [creating, setCreating] = useState(false);
  const [busyId, setBusyId] = useState(null);
  const [passwordTarget, setPasswordTarget] = useState(null);
  const [passwordForm, setPasswordForm] = useState({ password: '', confirm: '' });
  const [passwordErrors, setPasswordErrors] = useState([]);
  const [passwordBusy, setPasswordBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [userList, itemList] = await Promise.all([adminListUsers(), listItems()]);
      setUsers(userList);
      setItems(itemList);
    } catch (err) {
      setError(err.message);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const updateField = (field) => (event) => setAccountForm({ ...accountForm, [field]: event.target.value });

  async function handleCreateAccount(event) {
    event.preventDefault();
    setAccountErrors([]);
    setMessage('');
    setCreating(true);
    try {
      const data = await adminCreateUser(accountForm);
      setMessage(`Account created for ${data.user.name} (${data.user.role}).`);
      setAccountForm(EMPTY_ACCOUNT);
      await load();
    } catch (err) {
      setAccountErrors(err.details?.length ? err.details : [err.message]);
    } finally {
      setCreating(false);
    }
  }

  function openPasswordForm(account) {
    setPasswordTarget(account);
    setPasswordForm({ password: '', confirm: '' });
    setPasswordErrors([]);
    setError('');
    setMessage('');
  }

  function closePasswordForm() {
    setPasswordTarget(null);
    setPasswordForm({ password: '', confirm: '' });
    setPasswordErrors([]);
  }

  async function handlePasswordSubmit(event) {
    event.preventDefault();
    const clientErrors = [];
    if (passwordForm.password.length < 8) clientErrors.push('New password must be at least 8 characters.');
    if (passwordForm.password !== passwordForm.confirm) clientErrors.push('The two passwords do not match.');
    if (clientErrors.length) {
      setPasswordErrors(clientErrors);
      return;
    }
    setPasswordErrors([]);
    setPasswordBusy(true);
    const target = passwordTarget;
    try {
      await adminChangePassword(target.id, passwordForm.password);
      const isSelf = target.id === user.id;
      setMessage(
        isSelf
          ? 'Your password was updated. Other sessions of your account were signed out.'
          : `Password updated for ${target.name}. Their existing sessions were signed out.`,
      );
      closePasswordForm();
    } catch (err) {
      setPasswordErrors(err.details?.length ? err.details : [err.message]);
    } finally {
      setPasswordBusy(false);
    }
  }

  async function handleRoleChange(target, role) {
    setError('');
    setMessage('');
    setBusyId(target.id);
    try {
      await adminUpdateUserRole(target.id, role);
      setMessage(`${target.name} is now ${role === 'admin' ? 'an admin' : 'a normal user'}.`);
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId(null);
    }
  }

  async function handleDeleteUser(target) {
    const ok = window.confirm(
      `Delete the account "${target.name}"? Their reports and photos will also be deleted permanently.`,
    );
    if (!ok) return;
    setError('');
    setMessage('');
    setBusyId(target.id);
    try {
      await adminDeleteUser(target.id);
      setMessage(`Account "${target.name}" was deleted.`);
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId(null);
    }
  }

  async function handleDeleteItem(item) {
    const ok = window.confirm(`Delete the report "${item.title}" and its photos permanently?`);
    if (!ok) return;
    setError('');
    setMessage('');
    setBusyId(`item-${item.id}`);
    try {
      await deleteItem(item.id);
      setMessage(`Report "${item.title}" was deleted.`);
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId(null);
    }
  }

  if (!users || !items) {
    return error ? <ErrorAlert message={error} /> : <Loading />;
  }

  const adminCount = users.filter((u) => u.role === 'admin').length;

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">Admin</h1>
          <p className="page-lede">Manage campus accounts and every report on the board. Signed in as {user.name}.</p>
        </div>
      </div>

      {message && <div className="alert alert-success" role="status">{message}</div>}
      <ErrorAlert message={error} />

      <section className="admin-section" aria-labelledby="accounts-heading">
        <div className="section-head">
          <h2 id="accounts-heading" className="section-title">Accounts ({users.length})</h2>
          <span className="results-note">{adminCount} admin{adminCount === 1 ? '' : 's'}</span>
        </div>

        <form className="form-panel admin-create" onSubmit={handleCreateAccount}>
          <h3 className="admin-subtitle">Create a new account</h3>
          {accountErrors.length > 0 && (
            <ErrorAlert
              message={
                <ul className="mb-0 ps-3">
                  {accountErrors.map((e) => <li key={e}>{e}</li>)}
                </ul>
              }
            />
          )}
          <div className="admin-create__grid">
            <div>
              <label htmlFor="admin-name" className="form-label">Full name</label>
              <input id="admin-name" className="form-control" required maxLength={80} value={accountForm.name} onChange={updateField('name')} />
            </div>
            <div>
              <label htmlFor="admin-email" className="form-label">Email</label>
              <input id="admin-email" type="email" className="form-control" required maxLength={160} value={accountForm.email} onChange={updateField('email')} />
            </div>
            <div>
              <label htmlFor="admin-student-id" className="form-label">Student ID</label>
              <input id="admin-student-id" className="form-control" required maxLength={30} value={accountForm.student_id} onChange={updateField('student_id')} />
            </div>
            <div>
              <label htmlFor="admin-password" className="form-label">Temporary password</label>
              <input id="admin-password" type="password" className="form-control" required minLength={8} maxLength={100} autoComplete="new-password" value={accountForm.password} onChange={updateField('password')} />
            </div>
            <div>
              <label htmlFor="admin-role" className="form-label">Role</label>
              <select id="admin-role" className="form-select" value={accountForm.role} onChange={updateField('role')}>
                <option value="user">Normal user</option>
                <option value="admin">Admin</option>
              </select>
            </div>
            <button type="submit" className="btn btn-primary admin-create__submit" disabled={creating}>
              {creating ? 'Creating…' : 'Create account'}
            </button>
          </div>
        </form>

        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Email</th>
                <th>Student ID</th>
                <th>Role</th>
                <th>Reports</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {users.map((account) => {
                const isSelf = account.id === user.id;
                const editingPassword = passwordTarget && passwordTarget.id === account.id;
                return (
                  <Fragment key={account.id}>
                    <tr>
                      <td>
                        <strong>{account.name}</strong>{isSelf && <span className="you-tag">you</span>}
                      </td>
                      <td>{account.email}</td>
                      <td>{account.student_id}</td>
                      <td>
                        <select
                          className="form-select form-select-sm admin-role-select"
                          aria-label={`Role for ${account.name}`}
                          value={account.role}
                          disabled={isSelf || busyId === account.id}
                          onChange={(e) => handleRoleChange(account, e.target.value)}
                        >
                          <option value="user">user</option>
                          <option value="admin">admin</option>
                        </select>
                      </td>
                      <td>{account.item_count}</td>
                      <td>
                        <div className="admin-actions-cell">
                          <button
                            type="button"
                            className="btn btn-outline-primary btn-sm"
                            aria-expanded={editingPassword}
                            onClick={() => (editingPassword ? closePasswordForm() : openPasswordForm(account))}
                          >
                            Change password
                          </button>
                          <button
                            type="button"
                            className="btn btn-danger-soft btn-sm"
                            disabled={isSelf || busyId === account.id}
                            onClick={() => handleDeleteUser(account)}
                          >
                            {busyId === account.id ? 'Working…' : 'Delete'}
                          </button>
                        </div>
                      </td>
                    </tr>
                    {editingPassword && (
                      <tr className="admin-password-row">
                        <td colSpan={6}>
                          <form className="admin-password-form" onSubmit={handlePasswordSubmit}>
                            <div className="admin-password-form__head">
                              <strong>Change password for {account.name}</strong>
                              <span className="field-hint">
                                {isSelf
                                  ? 'Minimum 8 characters. Your other sessions will be signed out; you stay signed in here.'
                                  : 'Minimum 8 characters. The account\'s existing sessions will be signed out.'}
                              </span>
                            </div>
                            {passwordErrors.length > 0 && (
                              <ErrorAlert
                                message={
                                  <ul className="mb-0 ps-3">
                                    {passwordErrors.map((e) => <li key={e}>{e}</li>)}
                                  </ul>
                                }
                              />
                            )}
                            <div className="admin-password-form__fields">
                              <div>
                                <label htmlFor={`new-password-${account.id}`} className="form-label">New password</label>
                                <input
                                  id={`new-password-${account.id}`}
                                  type="password"
                                  className="form-control"
                                  required
                                  minLength={8}
                                  maxLength={100}
                                  autoComplete="new-password"
                                  value={passwordForm.password}
                                  onChange={(e) => setPasswordForm({ ...passwordForm, password: e.target.value })}
                                />
                              </div>
                              <div>
                                <label htmlFor={`confirm-password-${account.id}`} className="form-label">Confirm new password</label>
                                <input
                                  id={`confirm-password-${account.id}`}
                                  type="password"
                                  className="form-control"
                                  required
                                  minLength={8}
                                  maxLength={100}
                                  autoComplete="new-password"
                                  value={passwordForm.confirm}
                                  onChange={(e) => setPasswordForm({ ...passwordForm, confirm: e.target.value })}
                                />
                              </div>
                              <div className="admin-password-form__buttons">
                                <button type="submit" className="btn btn-primary" disabled={passwordBusy}>
                                  {passwordBusy ? 'Saving…' : 'Save password'}
                                </button>
                                <button type="button" className="btn btn-ghost" onClick={closePasswordForm}>
                                  Cancel
                                </button>
                              </div>
                            </div>
                          </form>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <section className="admin-section" aria-labelledby="items-heading">
        <div className="section-head">
          <h2 id="items-heading" className="section-title">All reports ({items.length})</h2>
          <Link to="/items" className="text-link">Open public board <span aria-hidden="true">→</span></Link>
        </div>

        {items.length === 0 ? (
          <div className="empty-state"><p>No reports yet.</p></div>
        ) : (
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Item</th>
                  <th>Type</th>
                  <th>Status</th>
                  <th>Owner</th>
                  <th>Contact phone</th>
                  <th>Location</th>
                  <th>Date</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.id}>
                    <td>
                      <Link to={`/items/${item.id}`} className="admin-item-link">{item.title}</Link>
                      <div className="admin-item-meta">{item.category} · {item.photo_count} photo{item.photo_count === 1 ? '' : 's'}</div>
                    </td>
                    <td><TypeBadge type={item.type} /></td>
                    <td><StatusBadge status={item.status} /></td>
                    <td>{item.owner_name || 'Campus desk'}</td>
                    <td>{item.contact_phone || '—'}</td>
                    <td>{item.location}</td>
                    <td>{item.date_reported}</td>
                    <td className="admin-actions-cell">
                      <Link to={`/items/${item.id}/edit`} className="btn btn-outline-primary btn-sm">Edit</Link>
                      <button
                        type="button"
                        className="btn btn-danger-soft btn-sm"
                        disabled={busyId === `item-${item.id}`}
                        onClick={() => handleDeleteItem(item)}
                      >
                        {busyId === `item-${item.id}` ? 'Deleting…' : 'Delete'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
