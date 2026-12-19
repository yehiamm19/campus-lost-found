// Item details: public view with contact phone and photo gallery. The owner or an admin
// can update the recovery status, add/remove photos, edit or delete the report.
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { deleteItem, deletePhoto, getItem, getMeta, updateStatus, uploadPhotos } from '../api.js';
import { useAuth } from '../auth.jsx';
import { ErrorAlert, Loading } from '../components/Feedback.jsx';
import { StatusBadge, TypeBadge } from '../components/Badges.jsx';
import { formatBytes, validatePhotoSelection } from '../photoFiles.js';

const STATUS_HELP = {
  OPEN: 'Still lost or not yet collected.',
  CLAIMED: 'Someone has claimed the item; hand-over pending.',
  RETURNED: 'The item is back with its owner.',
};

const STATUS_STEPS = ['OPEN', 'CLAIMED', 'RETURNED'];

function formatDateTime(value) {
  return new Date(value).toLocaleString();
}

export default function ItemDetails() {
  const { id } = useParams();
  const { user } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const viewerRef = useRef(null);
  const [item, setItem] = useState(null);
  const [error, setError] = useState('');
  const [newStatus, setNewStatus] = useState('');
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [meta, setMeta] = useState(null);
  const [photoFiles, setPhotoFiles] = useState([]);
  const [photoError, setPhotoError] = useState('');
  const [uploading, setUploading] = useState(false);
  const [removingId, setRemovingId] = useState(null);
  const [viewerIndex, setViewerIndex] = useState(null);
  const [message, setMessage] = useState(
    location.state?.justCreated
      ? 'Your report was saved successfully.'
      : (location.state?.edited ? 'Report updated.' : ''),
  );

  useEffect(() => {
    setItem(null);
    setError('');
    setViewerIndex(null);
    getItem(id)
      .then((data) => {
        setItem(data);
        setNewStatus(data.status);
        if (location.state?.photoError) setError(`The report was saved, but not the photos: ${location.state.photoError}`);
      })
      .catch((err) => setError(err.message));
  }, [id]);

  useEffect(() => {
    getMeta().then(setMeta).catch(() => {});
  }, []);

  // Keep the native <dialog> in sync with the selected photo.
  useEffect(() => {
    const dialog = viewerRef.current;
    if (!dialog) return;
    if (viewerIndex !== null && !dialog.open) dialog.showModal();
    if (viewerIndex === null && dialog.open) dialog.close();
  }, [viewerIndex]);

  const photos = item?.photos || [];
  const photosEnabled = Boolean(meta?.photos_enabled);
  const maxPhotos = meta?.max_photos || 5;
  const maxPhotoMb = meta?.max_photo_mb || 5;
  const canManage = Boolean(item && user && (user.role === 'admin' || item.owner_id === user.id));

  function handlePhotoChange(event) {
    const remaining = Math.max(0, maxPhotos - photos.length);
    const result = validatePhotoSelection(event.target.files, { maxCount: remaining, maxMb: maxPhotoMb });
    setPhotoError(result.error);
    setPhotoFiles(result.files);
  }

  async function handlePhotoSubmit(event) {
    event.preventDefault();
    const form = event.target;
    setUploading(true);
    setError('');
    setPhotoError('');
    setMessage('');
    try {
      const updated = await uploadPhotos(item.id, photoFiles);
      setItem(updated);
      setMessage(photoFiles.length === 1 ? 'Photo saved.' : 'Photos saved.');
      setPhotoFiles([]);
      form.reset();
    } catch (err) {
      setError(err.message);
    } finally {
      setUploading(false);
    }
  }

  async function handleRemovePhoto(photo, position) {
    const confirmed = window.confirm(`Remove photo ${position + 1}? It will be deleted permanently.`);
    if (!confirmed) return;
    setRemovingId(photo.id);
    setError('');
    setMessage('');
    try {
      setItem(await deletePhoto(item.id, photo.id));
      setMessage('Photo removed.');
      if (viewerIndex !== null) setViewerIndex(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setRemovingId(null);
    }
  }

  async function handleStatusSubmit(event) {
    event.preventDefault();
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const updated = await updateStatus(item.id, newStatus);
      setItem(updated);
      setMessage(`Status updated to ${updated.status}.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteItem() {
    const confirmed = window.confirm(`Delete the report "${item.title}" and its photos permanently?`);
    if (!confirmed) return;
    setDeleting(true);
    setError('');
    try {
      await deleteItem(item.id);
      navigate('/items', { replace: true });
    } catch (err) {
      setError(err.message);
      setDeleting(false);
    }
  }

  if (error && !item) {
    return (
      <>
        <ErrorAlert message={error} />
        <Link to="/items" className="text-link">← Back to all items</Link>
      </>
    );
  }
  if (!item) return <Loading />;

  const currentStep = STATUS_STEPS.indexOf(newStatus);
  const remainingSlots = Math.max(0, maxPhotos - photos.length);
  const canUpload = photosEnabled && remainingSlots > 0 && canManage;
  const selectedBytes = photoFiles.reduce((total, file) => total + file.size, 0);
  const phoneDigits = (item.contact_phone || '').replace(/[^+\d]/g, '');

  return (
    <>
      <Link to="/items" className="text-link back-link">← Back to all items</Link>
      {message && <div className="alert alert-success mt-3" role="status">{message}</div>}
      <ErrorAlert message={error} />

      <div className="detail-layout mt-3">
        <article className={`detail-card detail-card--${item.type === 'LOST' ? 'lost' : 'found'}`}>
          <div className="detail-card__badges">
            <TypeBadge type={item.type} />
            <StatusBadge status={item.status} />
          </div>
          <h1 className="detail-title">{item.title}</h1>

          {(item.contact_phone || item.owner_name) && (
            <div className="contact-strip">
              {item.contact_phone ? (
                <p className="contact-line">
                  <span className="contact-line__label">Contact phone</span>
                  <a className="contact-line__phone" href={`tel:${phoneDigits}`}>{item.contact_phone}</a>
                </p>
              ) : (
                <p className="contact-line">
                  <span className="contact-line__label">Contact phone</span>
                  <span>Not provided</span>
                </p>
              )}
              <p className="contact-owner">
                Reported by <strong>{item.owner_name || 'Campus desk'}</strong>
              </p>
            </div>
          )}

          {photos.length > 0 && (
            <section className="photo-gallery" aria-label="Item photos">
              <div className="photo-gallery__head">
                <h2 className="gallery-title">Photos</h2>
                <span className="gallery-count">{photos.length} of {maxPhotos}</span>
              </div>
              <ul className="photo-grid">
                {photos.map((photo, index) => (
                  <li className="photo-tile" key={photo.id}>
                    <button
                      type="button"
                      className="photo-tile__open"
                      onClick={() => setViewerIndex(index)}
                      aria-label={`Open photo ${index + 1} of ${photos.length} at full size`}
                    >
                      <img src={photo.url} alt={`${item.title} photo ${index + 1}`} loading="lazy" />
                    </button>
                    <div className="photo-tile__bar">
                      <span className="photo-tile__meta">{formatBytes(photo.bytes)}</span>
                      {canManage && (
                        <button
                          type="button"
                          className="photo-tile__remove"
                          onClick={() => handleRemovePhoto(photo, index)}
                          disabled={removingId === photo.id}
                        >
                          {removingId === photo.id ? 'Removing…' : 'Remove'}
                        </button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <dl className="detail-grid">
            <dt>Item ID</dt>
            <dd>#{item.id}</dd>
            <dt>Category</dt>
            <dd>{item.category}</dd>
            <dt>Location {item.type === 'LOST' ? 'lost' : 'found'}</dt>
            <dd>{item.location}</dd>
            <dt>Date {item.type === 'LOST' ? 'lost' : 'found'}</dt>
            <dd>{item.date_reported}</dd>
            <dt>Description</dt>
            <dd className="text-pre-wrap">{item.description}</dd>
            <dt>Reported by</dt>
            <dd>{item.owner_name || 'Campus desk'}</dd>
            <dt>Reported at</dt>
            <dd>{formatDateTime(item.created_at)}</dd>
            <dt>Last updated</dt>
            <dd>{formatDateTime(item.updated_at)}</dd>
          </dl>

          {canManage && (
            <div className="detail-actions">
              <Link to={`/items/${item.id}/edit`} className="btn btn-outline-primary">Edit report</Link>
              <button type="button" className="btn btn-danger-soft" onClick={handleDeleteItem} disabled={deleting}>
                {deleting ? 'Deleting…' : 'Delete report'}
              </button>
            </div>
          )}
        </article>

        <aside className="detail-side">
          {canManage ? (
            <form className="side-panel" onSubmit={handleStatusSubmit}>
              <h2 className="side-title">Recovery status</h2>
              <p className="side-note">Keep the board accurate as the item moves back to its owner.</p>

              <ol className="status-track" aria-hidden="true">
                {STATUS_STEPS.map((step, index) => (
                  <li
                    key={step}
                    className={`status-track__step${index === currentStep ? ' is-current' : ''}${index < currentStep ? ' is-done' : ''}`}
                  >
                    {step}
                  </li>
                ))}
              </ol>

              <fieldset>
                <legend className="visually-hidden">Choose recovery status</legend>
                <div className="status-options">
                  {Object.entries(STATUS_HELP).map(([value, help]) => (
                    <label
                      className={`status-option${newStatus === value ? ' is-selected' : ''}`}
                      htmlFor={`status-${value}`}
                      key={value}
                    >
                      <input
                        className="form-check-input"
                        type="radio"
                        name="status"
                        id={`status-${value}`}
                        value={value}
                        checked={newStatus === value}
                        onChange={(e) => setNewStatus(e.target.value)}
                      />
                      <span className="status-option__body">
                        <span className="status-option__name">{value}</span>
                        <span className="status-option__help">{help}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>

              <button type="submit" className="btn btn-primary w-100 mt-3" disabled={saving || newStatus === item.status}>
                {saving ? 'Saving…' : 'Save status'}
              </button>
            </form>
          ) : (
            <section className="side-panel">
              <h2 className="side-title">Recovery status</h2>
              <p className="side-note">Only the person who reported this item or an admin can change it.</p>
              <div className="status-readonly">
                <StatusBadge status={item.status} />
                <p>{STATUS_HELP[item.status]}</p>
              </div>
              {!user && (
                <p className="field-hint">
                  <Link to="/login" state={{ from: `/items/${item.id}` }}>Log in</Link> to report your own items and manage them.
                </p>
              )}
            </section>
          )}

          {canManage && photosEnabled && (
            <form className="side-panel" onSubmit={handlePhotoSubmit}>
              <h2 className="side-title">Photos</h2>
              <p className="side-note">
                {photos.length === 0
                  ? `Add up to ${maxPhotos} photos so the owner can recognise the item.`
                  : `${photos.length} of ${maxPhotos} photos added.`}
              </p>
              {canUpload ? (
                <>
                  <label htmlFor="photos" className="form-label">
                    Add photo{remainingSlots === 1 ? '' : 's'} ({remainingSlots} slot{remainingSlots === 1 ? '' : 's'} left)
                  </label>
                  <input
                    id="photos"
                    type="file"
                    className="form-control"
                    accept="image/jpeg,image/png,image/webp"
                    multiple
                    aria-describedby="photos-help"
                    onChange={handlePhotoChange}
                  />
                  <p id="photos-help" className="field-hint">
                    JPEG, PNG or WebP, max {maxPhotoMb} MB each. Converted to WebP automatically.
                  </p>
                  {photoError && <p className="field-error" role="alert">{photoError}</p>}
                  {photoFiles.length > 0 && (
                    <p className="field-selected" role="status">
                      {photoFiles.length} photo{photoFiles.length === 1 ? '' : 's'} selected ({formatBytes(selectedBytes)}).
                    </p>
                  )}
                  <button type="submit" className="btn btn-outline-primary w-100 mt-2" disabled={uploading || photoFiles.length === 0}>
                    {uploading ? 'Uploading…' : (photoFiles.length > 1 ? 'Upload photos' : 'Upload photo')}
                  </button>
                </>
              ) : (
                <p className="field-hint">Maximum of {maxPhotos} photos reached. Remove one to add another.</p>
              )}
            </form>
          )}
        </aside>
      </div>

      <dialog
        ref={viewerRef}
        className="photo-viewer"
        aria-label={`Photo viewer for ${item.title}`}
        onClose={() => setViewerIndex(null)}
        onClick={(event) => { if (event.target === viewerRef.current) setViewerIndex(null); }}
      >
        {viewerIndex !== null && photos[viewerIndex] && (
          <div className="photo-viewer__inner">
            <div className="photo-viewer__top">
              <span className="photo-viewer__counter">Photo {viewerIndex + 1} of {photos.length}</span>
              <button type="button" className="photo-viewer__close" onClick={() => setViewerIndex(null)}>
                Close
              </button>
            </div>
            <img
              src={photos[viewerIndex].url}
              alt={`${item.title} photo ${viewerIndex + 1} enlarged`}
              className="photo-viewer__image"
            />
            {photos.length > 1 && (
              <div className="photo-viewer__nav">
                <button
                  type="button"
                  className="btn btn-outline-primary"
                  onClick={() => setViewerIndex((viewerIndex - 1 + photos.length) % photos.length)}
                >
                  ← Previous
                </button>
                <button
                  type="button"
                  className="btn btn-outline-primary"
                  onClick={() => setViewerIndex((viewerIndex + 1) % photos.length)}
                >
                  Next →
                </button>
              </div>
            )}
          </div>
        )}
      </dialog>
    </>
  );
}
