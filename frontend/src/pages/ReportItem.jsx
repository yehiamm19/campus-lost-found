// Report form: sends POST /api/items, then uploads optional photos (up to 5).
// The backend validates again (never trust the browser), and its error messages are shown here.
import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { createItem, getMeta, uploadPhotos } from '../api.js';
import { useAuth } from '../auth.jsx';
import { ErrorAlert, Loading } from '../components/Feedback.jsx';
import { formatBytes, validatePhotoSelection } from '../photoFiles.js';

function todayLocalIso() {
  const now = new Date();
  now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
  return now.toISOString().slice(0, 10);
}

export default function ReportItem() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [searchParams] = useSearchParams();
  const [meta, setMeta] = useState(null);
  const [errors, setErrors] = useState([]);
  const [submitting, setSubmitting] = useState(false);
  const [photos, setPhotos] = useState([]);
  const [photoError, setPhotoError] = useState('');
  const [form, setForm] = useState({
    type: searchParams.get('type') === 'FOUND' ? 'FOUND' : 'LOST',
    title: '',
    category: '',
    description: '',
    location: '',
    contact_phone: '',
    date_reported: todayLocalIso(),
  });

  useEffect(() => {
    getMeta()
      .then(setMeta)
      .catch((err) => setErrors([err.message]));
  }, []);

  const update = (field) => (event) => setForm({ ...form, [field]: event.target.value });

  function handlePhotosChange(event) {
    const maxCount = meta?.max_photos || 5;
    const maxMb = meta?.max_photo_mb || 5;
    const result = validatePhotoSelection(event.target.files, { maxCount, maxMb });
    setPhotoError(result.error);
    setPhotos(result.files);
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setErrors([]);
    setSubmitting(true);
    try {
      const created = await createItem(form);
      // The report is already saved here, so a failed photo upload must not lose it:
      // we still open the item page, where photos can be added again.
      let uploadError = '';
      if (photos.length > 0) {
        try {
          await uploadPhotos(created.id, photos);
        } catch (err) {
          uploadError = err.message;
        }
      }
      // Go to the new item's page, which loads it back from the database by id.
      navigate(`/items/${created.id}`, { state: { justCreated: true, photoError: uploadError } });
    } catch (err) {
      setErrors(err.details?.length ? err.details : [err.message]);
      setSubmitting(false);
    }
  }

  if (!meta && errors.length === 0) return <Loading />;

  const maxPhotos = meta?.max_photos || 5;
  const maxPhotoMb = meta?.max_photo_mb || 5;
  const selectedBytes = photos.reduce((total, file) => total + file.size, 0);

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">Report an item</h1>
          <p className="page-lede">
            {user ? `Posting as ${user.name} (${user.email}). ` : ''}
            Tell the campus what you lost or found. All fields except the photos are required.
          </p>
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
              <input type="radio" className="btn-check" name="type" id="type-lost" value="LOST"
                checked={form.type === 'LOST'} onChange={update('type')} />
              <label className="type-option type-option--lost" htmlFor="type-lost">Lost item</label>
              <input type="radio" className="btn-check" name="type" id="type-found" value="FOUND"
                checked={form.type === 'FOUND'} onChange={update('type')} />
              <label className="type-option type-option--found" htmlFor="type-found">Found item</label>
            </div>
          </fieldset>

          <div className="mb-3">
            <label htmlFor="title" className="form-label">Item name</label>
            <input id="title" className="form-control" maxLength={100} required
              placeholder="e.g. Black backpack" value={form.title} onChange={update('title')} />
          </div>

          <div className="row g-3">
            <div className="col-md-6 mb-3">
              <label htmlFor="category" className="form-label">Category</label>
              <select id="category" className="form-select" required value={form.category} onChange={update('category')}>
                <option value="">Select a category…</option>
                {meta?.categories.map((c) => <option key={c} value={c}>{c}</option>)}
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
              placeholder="e.g. Library, 2nd floor" value={form.location} onChange={update('location')} />
          </div>

          <div className="mb-3">
            <label htmlFor="contact_phone" className="form-label">Contact phone (shown publicly)</label>
            <input id="contact_phone" type="tel" inputMode="tel" autoComplete="tel" className="form-control"
              maxLength={30} required placeholder="e.g. +20 100 123 4567"
              aria-describedby="contact-phone-help"
              value={form.contact_phone} onChange={update('contact_phone')} />
            <p id="contact-phone-help" className="field-hint">
              People who find or recognise the item will use this number to contact you. It appears on the public
              item page next to your name.
            </p>
          </div>

          <div className="mb-4">
            <label htmlFor="description" className="form-label">Description</label>
            <textarea id="description" className="form-control" rows={4} maxLength={1000} required
              placeholder="Colour, brand, distinguishing marks…" value={form.description} onChange={update('description')} />
          </div>

          {meta?.photos_enabled && (
            <div className="mb-4">
              <label htmlFor="photos" className="form-label">Photos (optional)</label>
              <input
                id="photos"
                type="file"
                className="form-control"
                accept="image/jpeg,image/png,image/webp"
                multiple
                aria-describedby="photos-help"
                onChange={handlePhotosChange}
              />
              <p id="photos-help" className="field-hint">
                Up to {maxPhotos} photos, JPEG, PNG or WebP, max {maxPhotoMb} MB each. They are converted to WebP
                and shown as thumbnails on the board. You can add or remove photos later on the item page.
              </p>
              {photoError && <p className="field-error" role="alert">{photoError}</p>}
              {photos.length > 0 && (
                <p className="field-selected" role="status">
                  {photos.length} photo{photos.length === 1 ? '' : 's'} selected ({formatBytes(selectedBytes)}).
                </p>
              )}
            </div>
          )}

          <div className="form-actions">
            <button type="submit" className="btn btn-primary" disabled={submitting}>
              {submitting ? 'Saving report…' : 'Post report'}
            </button>
            <span className="field-hint">Your report appears on the board immediately.</span>
          </div>
        </form>

        <aside className="tips-panel" aria-labelledby="tips-heading">
          <h2 id="tips-heading" className="tips-title">What makes a useful report?</h2>
          <ul className="tips-list">
            <li><strong>Be specific in the description.</strong> Colour, brand, stickers or scratches help the owner recognise it.</li>
            <li><strong>Name the place clearly.</strong> Building and floor, e.g. “Library, 2nd floor”, saves follow-up questions.</li>
            <li><strong>Use the right date.</strong> Enter the day the item was lost or found, not today if it was earlier.</li>
            <li><strong>Add clear photos when you can.</strong> You can attach up to {maxPhotos} images; each one must be {maxPhotoMb} MB or smaller.</li>
          </ul>
        </aside>
      </div>
    </>
  );
}
