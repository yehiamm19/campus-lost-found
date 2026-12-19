// Browse page: lists items from GET /api/items with search (by name) and filters.
// Filters are kept in the URL (?search=...&type=...) so a refresh keeps them.
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { getMeta, listItems } from '../api.js';
import { ErrorAlert, Loading } from '../components/Feedback.jsx';
import ItemCard from '../components/ItemCard.jsx';

const FILTER_KEYS = ['search', 'type', 'category', 'status'];

export default function BrowseItems() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [meta, setMeta] = useState(null);
  const [items, setItems] = useState(null);
  const [error, setError] = useState('');
  const [searchText, setSearchText] = useState(searchParams.get('search') || '');

  const filters = Object.fromEntries(FILTER_KEYS.map((k) => [k, searchParams.get(k) || '']));
  const filtersKey = searchParams.toString();

  useEffect(() => {
    getMeta().then(setMeta).catch((err) => setError(err.message));
  }, []);

  useEffect(() => {
    setItems(null);
    setError('');
    listItems(Object.fromEntries(new URLSearchParams(filtersKey)))
      .then(setItems)
      .catch((err) => setError(err.message));
  }, [filtersKey]);

  function setFilter(key, value) {
    const next = new URLSearchParams(searchParams);
    if (value) next.set(key, value);
    else next.delete(key);
    setSearchParams(next);
  }

  function handleSearch(event) {
    event.preventDefault();
    setFilter('search', searchText.trim());
  }

  function clearAll() {
    setSearchText('');
    setSearchParams({});
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">Browse items</h1>
          <p className="page-lede">Search the board by item name, or narrow it down by type, category and status.</p>
        </div>
      </div>

      <section className="filter-panel" aria-label="Search and filter items">
        <form className="filter-grid" onSubmit={handleSearch} role="search">
          <div className="filter-field filter-field--search">
            <label htmlFor="search" className="form-label">Search by item name</label>
            <div className="input-group">
              <input
                id="search"
                type="search"
                className="form-control"
                placeholder="e.g. wallet"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
              />
              <button className="btn btn-primary" type="submit">Search</button>
            </div>
          </div>

          <div className="filter-field">
            <label htmlFor="type" className="form-label">Type</label>
            <select id="type" className="form-select" value={filters.type} onChange={(e) => setFilter('type', e.target.value)}>
              <option value="">All types</option>
              <option value="LOST">Lost</option>
              <option value="FOUND">Found</option>
            </select>
          </div>

          <div className="filter-field">
            <label htmlFor="category" className="form-label">Category</label>
            <select id="category" className="form-select" value={filters.category} onChange={(e) => setFilter('category', e.target.value)}>
              <option value="">All categories</option>
              {meta?.categories.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>

          <div className="filter-field">
            <label htmlFor="status" className="form-label">Status</label>
            <select id="status" className="form-select" value={filters.status} onChange={(e) => setFilter('status', e.target.value)}>
              <option value="">All statuses</option>
              {meta?.statuses.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>

          <button type="button" className="btn btn-ghost filter-clear" onClick={clearAll}>Clear filters</button>
        </form>
      </section>

      <ErrorAlert message={error} />
      {!error && !items && <Loading />}
      {items && (
        <>
          <p className="results-note" role="status">
            {items.length} item{items.length === 1 ? '' : 's'} found
          </p>
          {items.length === 0 ? (
            <div className="empty-state">
              <p>No items match your search yet.</p>
              <button type="button" className="btn btn-outline-primary" onClick={clearAll}>Clear filters</button>
            </div>
          ) : (
            <div className="card-grid">
              {items.map((item) => <ItemCard key={item.id} item={item} />)}
            </div>
          )}
        </>
      )}
    </>
  );
}
