// All calls from React to the Express REST API live in this file.
// Paths are relative ("/api/..."), so the same code works in Docker and in development.
// Session cookies are sent automatically by the browser (same-origin fetch default).

async function request(path, options = {}) {
  let response;
  try {
    response = await fetch(path, {
      // For file uploads (FormData) the browser must set the Content-Type itself.
      headers: options.body instanceof FormData ? {} : { 'Content-Type': 'application/json' },
      ...options,
    });
  } catch {
    throw new Error('Cannot reach the server. Please check that the application is running.');
  }

  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const message = data?.errors?.join(' ') || `Request failed with status ${response.status}.`;
    const error = new Error(message);
    error.status = response.status;
    error.details = data?.errors || [];
    throw error;
  }
  return data;
}

// ---------- Authentication ----------

export function getMe() {
  return request('/api/auth/me');
}

export function registerAccount(account) {
  return request('/api/auth/register', { method: 'POST', body: JSON.stringify(account) });
}

export function login(email, password) {
  return request('/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) });
}

export function logout() {
  return request('/api/auth/logout', { method: 'POST' });
}

// ---------- Items ----------

export function getStats() {
  return request('/api/items/stats');
}

export function getMeta() {
  return request('/api/items/meta');
}

export function listItems(filters = {}) {
  const params = new URLSearchParams();
  Object.entries(filters).forEach(([key, value]) => {
    if (value) params.set(key, value);
  });
  const query = params.toString();
  return request(`/api/items${query ? `?${query}` : ''}`);
}

export function getItem(id) {
  return request(`/api/items/${encodeURIComponent(id)}`);
}

export function createItem(item) {
  return request('/api/items', { method: 'POST', body: JSON.stringify(item) });
}

export function updateItem(id, item) {
  return request(`/api/items/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(item) });
}

export function deleteItem(id) {
  return request(`/api/items/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export function uploadPhotos(id, files) {
  const body = new FormData();
  Array.from(files).forEach((file) => body.append('photos', file));
  return request(`/api/items/${encodeURIComponent(id)}/photos`, { method: 'POST', body });
}

export function deletePhoto(id, photoId) {
  return request(`/api/items/${encodeURIComponent(id)}/photos/${encodeURIComponent(photoId)}`, {
    method: 'DELETE',
  });
}

export function updateStatus(id, status) {
  return request(`/api/items/${encodeURIComponent(id)}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status }),
  });
}

// ---------- Bonus: in-app AI agent (Gemini + MCP) ----------

export function runAgent(message, history = []) {
  return request('/api/agent/chat', {
    method: 'POST',
    body: JSON.stringify({ message, history }),
  });
}

// ---------- Admin: account management ----------

export function adminListUsers() {
  return request('/api/admin/users');
}

export function adminCreateUser(account) {
  return request('/api/admin/users', { method: 'POST', body: JSON.stringify(account) });
}

export function adminUpdateUserRole(id, role) {
  return request(`/api/admin/users/${encodeURIComponent(id)}/role`, {
    method: 'PATCH',
    body: JSON.stringify({ role }),
  });
}

export function adminChangePassword(id, password) {
  return request(`/api/admin/users/${encodeURIComponent(id)}/password`, {
    method: 'PATCH',
    body: JSON.stringify({ password }),
  });
}

export function adminDeleteUser(id) {
  return request(`/api/admin/users/${encodeURIComponent(id)}`, { method: 'DELETE' });
}
