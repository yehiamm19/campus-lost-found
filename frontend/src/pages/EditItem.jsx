// Edit an existing report (owner or admin). Loads the item, edits all fields incl. status.
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { getItem, getMeta, updateItem } from '../api.js';
import { useAuth } from '../auth.jsx';
import { ErrorAlert, Loading } from '../components/Feedback.jsx';

function todayLocalIso() {
  const now = new Date();
  now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
  return now.toISOString().slice(0, 10);
}

export default function EditItem() {
  const { id } = useParams();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [meta, setMeta] = useState(null);
  const [item, setItem] = useState(null);
  const [form, setForm] = useState(null);
  const [errors, setErrors] = useState([]);
  const [loadError, setLoadError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    Promise.all([getMeta(), getItem(id)])
      .then(([metaData, itemData]) => {
        setMeta(metaData);
        setItem(itemData);
        setForm({
          title: itemData.title,
          type: itemData.type,
          category: itemData.category,
          date_reported: itemData.date_reported,
          location: itemData.location,
          contact_phone: itemData.contact_phone || '',
          description: itemData.description,
          status: itemData.status,
        });
      })
      .catch((err) => setLoadError(err.message));
  }, [id]);

  const update = (field) => (event) => setForm({ ...form, [field]: event.target.value });

  async function handleSubmit(event) {
    event.preventDefault();
    setErrors([]);
    setSaving(true);
    try {
      await updateItem(id, form);
      navigate(`/items/${id}`, { replace: true, state: { edited: true } });
    } catch (err) {
      setErrors(err.details?.length ? err.details : [err.message]);
      setSaving(false);
    }
  }

  if (loadError) {
    return (
      <>
        <ErrorAlert message={loadError} />
        <Link to="/items" className="text-link">← Back to all items</Link>
      </>
    );
  }
  if (!meta || !item || !form) return <Loading />;

  const canManage = user && (user.role === 'admin' || item.owner_id === user.id);
  if (!canManage) {
    return (
      <div className="empty-state not-found">
        <h1 className="page-title">Not allowed</h1>
        <p className="page-lede">Only the person who reported this item or an admin can edit it.</p>
        <Link to={`/items/${id}`} className="btn btn-primary">Back to the item</Link>
      </div>
    );
  }

  return (
    <>
      <Link to={`/items/${id}`} className="text-link back-link">← Back to the item</Link>
      <div className="page-head mt-3">
        <div>
          <h1 className="page-title">Edit report</h1>
          <p className="page-lede">Update the details of “{item.title}”. Changes appear on the board immediately.</p>
        </div>
      </div>

      <div className="report-layout">
        <form className="form-panel" onSubmit={handleSubmit}>
          {errors.length > 0 && (
            <ErrorAlert
              message={
                <ul className="mb-0 ps-3">
                  {errors.map((e) => <li key={e}>{e}</li>)}
                </ul>
              }
            />
          )}

          <fieldset className="mb-4">
            <legend className="form-label fs-6 mb-2">I want to report a…</legend>
            <div className="type-toggle">
              <input type="radio" className="btn-check" name="type" id="edit-type-lost" value="LOST"
                checked={form.type === 'LOST'} onChange={update('type')} />
              <label className="type-option type-option--lost" htmlFor="edit-type-lost">Lost item</label>
              <input type="radio" className="btn-check" name="type" id="edit-type-found" value="FOUND"
                checked={form.type === 'FOUND'} onChange={update('type')} />
              <label className="type-option type-option--found" htmlFor="edit-type-found">Found item</label>
            </div>
          </fieldset>

          <div className="mb-3">
            <label htmlFor="title" className="form-label">Item name</label>
            <input id="title" className="form-control" maxLength={100} required
              value={form.title} onChange={update('title')} />
          </div>

          <div className="row g-3">
            <div className="col-md-6 mb-3">
              <label htmlFor="category" className="form-label">Category</label>
              <select id="category" className="form-select" required value={form.category} onChange={update('category')}>
                {meta.categories.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <div className="col-md-6 mb-3">
              <label htmlFor="date_reported" className="form-label">
                Date {form.type === 'LOST' ? 'lost' : 'found'}
              </label>
              <input id="date_reported" type="date" className="form-control" required
                max={todayLocalIso()} value={form.date_reported} onChange={update('date_reported')} />
            </div>
          </div>

          <div className="mb-3">
            <label htmlFor="location" className="form-label">
              Location where it was {form.type === 'LOST' ? 'lost' : 'found'}
            </label>
            <input id="location" className="form-control" maxLength={120} required
              value={form.location} onChange={update('location')} />
          </div>

          <div className="mb-3">
            <label htmlFor="contact_phone" className="form-label">Contact phone (shown publicly)</label>
            <input id="contact_phone" type="tel" inputMode="tel" autoComplete="tel" className="form-control"
              maxLength={30} required value={form.contact_phone} onChange={update('contact_phone')} />
          </div>

          <div className="mb-3">
            <label htmlFor="description" className="form-label">Description</label>
            <textarea id="description" className="form-control" rows={4} maxLength={1000} required
              value={form.description} onChange={update('description')} />
          </div>

          {(user.role === 'admin' || item.owner_id === user.id) && (
            <div className="mb-4">
              <label htmlFor="status" className="form-label">Recovery status</label>
              <select id="status" className="form-select" value={form.status} onChange={update('status')}>
                {meta.statuses.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
          )}

          <div className="form-actions">
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? 'Saving…' : 'Save changes'}
            </button>
            <Link to={`/items/${id}`} className="btn btn-ghost">Cancel</Link>
          </div>
        </form>
      </div>
    </>
  );
}
