// One item shown as a notice card (used on the Browse page).
import { Link } from 'react-router-dom';
import { StatusBadge, TypeBadge } from './Badges.jsx';

export default function ItemCard({ item }) {
  return (
    <article className={`notice-card notice-card--${item.type === 'LOST' ? 'lost' : 'found'}`}>
      {item.photo_url && (
        <div className="notice-card__media">
          <img src={item.photo_url} alt={`Photo of ${item.title}`} loading="lazy" />
          {item.photo_count > 1 && (
            <span className="notice-card__count">{item.photo_count} photos</span>
          )}
        </div>
      )}
      <div className="notice-card__body">
        <div className="notice-card__badges">
          <TypeBadge type={item.type} />
          <StatusBadge status={item.status} />
        </div>
        <h2 className="notice-card__title">{item.title}</h2>
        <p className="notice-card__category">{item.category}</p>
        <dl className="notice-card__meta">
          <div>
            <dt>Location</dt>
            <dd>{item.location}</dd>
          </div>
          <div>
            <dt>Date</dt>
            <dd>{item.date_reported}</dd>
          </div>
        </dl>
        <Link to={`/items/${item.id}`} className="btn btn-outline-primary notice-card__link">
          View details
        </Link>
      </div>
    </article>
  );
}
