import { Link } from 'react-router-dom';

export default function NotFound() {
  return (
    <div className="empty-state not-found">
      <h1 className="page-title">Page not found</h1>
      <p className="page-lede">The page you are looking for does not exist or may have moved.</p>
      <Link to="/" className="btn btn-primary">Go to the campus board</Link>
    </div>
  );
}
