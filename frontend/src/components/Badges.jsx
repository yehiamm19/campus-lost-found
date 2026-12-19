// Small labels used in several pages. Each status/type is written in words, so colour
// is never the only signal.
export function TypeBadge({ type }) {
  const cls = type === 'LOST' ? 'badge-lost' : 'badge-found';
  return <span className={`badge type-badge ${cls}`}>{type}</span>;
}

const STATUS_CLASSES = {
  OPEN: 'status-badge--open',
  CLAIMED: 'status-badge--claimed',
  RETURNED: 'status-badge--returned',
};

export function StatusBadge({ status }) {
  return <span className={`badge status-badge ${STATUS_CLASSES[status] || ''}`}>{status}</span>;
}
