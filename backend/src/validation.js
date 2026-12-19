// Input validation rules shared by the API routes.
// Each validator returns an array of error messages (empty array = valid).

const TYPES = ['LOST', 'FOUND'];
const STATUSES = ['OPEN', 'CLAIMED', 'RETURNED'];
const CATEGORIES = [
  'Electronics',
  'ID & Cards',
  'Keys',
  'Bags & Wallets',
  'Clothing',
  'Books & Stationery',
  'Accessories',
  'Other',
];

const LIMITS = { title: 100, description: 1000, location: 120 };
const ROLES = ['user', 'admin'];
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const STUDENT_ID_PATTERN = /^[A-Za-z0-9-]{3,30}$/;

function isValidIsoDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  // Rejects impossible dates such as 2026-02-31.
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

// Latest allowed date. One day of tolerance is added because the server clock
// uses UTC while users (e.g. in Egypt, UTC+2) may already be on the next day.
function latestAllowedIso() {
  return new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function checkText(errors, body, field, label) {
  const value = body[field];
  if (typeof value !== 'string' || value.trim() === '') {
    errors.push(`${label} is required.`);
  } else if (value.trim().length > LIMITS[field]) {
    errors.push(`${label} must be at most ${LIMITS[field]} characters.`);
  }
}

function isValidPhone(value) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (trimmed.length < 7 || trimmed.length > 30) return false;
  if (!/^[+0-9][0-9+\-() ]*$/.test(trimmed)) return false;
  const digits = trimmed.replace(/\D/g, '');
  return digits.length >= 7 && digits.length <= 15;
}

function validateNewItem(body) {
  const errors = [];
  if (!body || typeof body !== 'object') return ['Request body must be a JSON object.'];

  checkText(errors, body, 'title', 'Item name');
  checkText(errors, body, 'description', 'Description');
  checkText(errors, body, 'location', 'Location');

  if (typeof body.contact_phone !== 'string' || body.contact_phone.trim() === '') {
    errors.push('Contact phone is required.');
  } else if (!isValidPhone(body.contact_phone)) {
    errors.push('Contact phone must be a valid phone number (7 to 15 digits).');
  }

  if (!TYPES.includes(body.type)) errors.push(`Type must be one of: ${TYPES.join(', ')}.`);
  if (!CATEGORIES.includes(body.category)) errors.push(`Category must be one of: ${CATEGORIES.join(', ')}.`);

  if (!isValidIsoDate(body.date_reported)) {
    errors.push('Date must be a valid date in YYYY-MM-DD format.');
  } else if (body.date_reported > latestAllowedIso()) {
    errors.push('Date cannot be in the future.');
  }
  return errors;
}

// Registration and admin "create account" share the same rules.
function validateAccount(body) {
  const errors = [];
  if (!body || typeof body !== 'object') return ['Request body must be a JSON object.'];

  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (name.length < 2 || name.length > 80) errors.push('Full name must be between 2 and 80 characters.');

  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (email.length < 5 || email.length > 160 || !EMAIL_PATTERN.test(email)) {
    errors.push('Enter a valid email address.');
  }

  const studentId = typeof body.student_id === 'string' ? body.student_id.trim() : '';
  if (!STUDENT_ID_PATTERN.test(studentId)) {
    errors.push('Student ID must be 3 to 30 letters, numbers or hyphens.');
  }

  errors.push(...validatePassword(body.password));

  if (body.role !== undefined && !ROLES.includes(body.role)) {
    errors.push(`Role must be one of: ${ROLES.join(', ')}.`);
  }
  return errors;
}

function validatePassword(password) {
  const errors = [];
  if (typeof password !== 'string' || password.length < 8) {
    errors.push('Password must be at least 8 characters.');
  } else if (password.length > 100) {
    errors.push('Password must be at most 100 characters.');
  }
  return errors;
}

function validateLogin(body) {
  const errors = [];
  if (!body || typeof body !== 'object') return ['Request body must be a JSON object.'];
  if (typeof body.email !== 'string' || body.email.trim() === '') errors.push('Email is required.');
  if (typeof body.password !== 'string' || body.password === '') errors.push('Password is required.');
  return errors;
}

function validateStatus(body) {
  if (!body || !STATUSES.includes(body.status)) {
    return [`Status must be one of: ${STATUSES.join(', ')}.`];
  }
  return [];
}

// Returns a positive integer id, or null if the value is not a valid id.
function parseId(value) {
  if (!/^\d+$/.test(String(value))) return null;
  const id = Number(value);
  return id > 0 && id <= 2147483647 ? id : null;
}

// Detects the real image type from the first bytes of the file. The file name and the
// Content-Type header come from the browser and can be faked, so they are not trusted.
function detectImageType(buffer) {
  if (!Buffer.isBuffer(buffer)) return null;
  if (buffer.length >= 3 && buffer.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'image/jpeg';
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

module.exports = {
  detectImageType,
  TYPES,
  STATUSES,
  CATEGORIES,
  ROLES,
  validateNewItem,
  validateStatus,
  validateAccount,
  validatePassword,
  validateLogin,
  isValidPhone,
  parseId,
  isValidIsoDate,
};
