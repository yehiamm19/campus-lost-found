-- Campus Lost & Found - database schema
-- This file is executed by the backend every time it starts (see src/db.js).
-- Every statement uses "IF NOT EXISTS", so running it again is safe and never
-- deletes existing data. This makes database initialization reproducible.

CREATE TABLE IF NOT EXISTS users (
    id             SERIAL PRIMARY KEY,
    name           VARCHAR(80)  NOT NULL,
    email          VARCHAR(160) NOT NULL UNIQUE,
    student_id     VARCHAR(30)  NOT NULL UNIQUE,
    password_hash  VARCHAR(255) NOT NULL,
    role           VARCHAR(10)  NOT NULL DEFAULT 'user'
                                 CHECK (role IN ('user', 'admin')),
    created_at     TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

-- Server-side sessions: only a SHA-256 hash of the cookie token is stored.
CREATE TABLE IF NOT EXISTS sessions (
    id             SERIAL PRIMARY KEY,
    user_id        INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash     CHAR(64) NOT NULL UNIQUE,
    expires_at     TIMESTAMPTZ NOT NULL,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions (user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions (expires_at);

CREATE TABLE IF NOT EXISTS items (
    id             SERIAL PRIMARY KEY,
    user_id        INTEGER REFERENCES users(id) ON DELETE CASCADE,
    title          VARCHAR(100)  NOT NULL,
    description    VARCHAR(1000) NOT NULL,
    category       VARCHAR(40)   NOT NULL,
    type           VARCHAR(5)    NOT NULL CHECK (type IN ('LOST', 'FOUND')),
    location       VARCHAR(120)  NOT NULL,
    contact_phone  VARCHAR(30),
    -- The date on which the item was lost or found (entered by the student).
    date_reported  DATE          NOT NULL,
    status         VARCHAR(10)   NOT NULL DEFAULT 'OPEN'
                                 CHECK (status IN ('OPEN', 'CLAIMED', 'RETURNED')),
    -- When the report was submitted to the system (set automatically).
    created_at     TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    -- When the record was last changed (e.g. status update).
    updated_at     TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

-- Upgrade path for databases created before accounts were added.
ALTER TABLE items ADD COLUMN IF NOT EXISTS user_id INTEGER REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE items ADD COLUMN IF NOT EXISTS contact_phone VARCHAR(30);

-- Legacy single-photo key kept only for the one-time migration below.
ALTER TABLE items ADD COLUMN IF NOT EXISTS photo_key VARCHAR(200);

-- Photos: only the storage key and small metadata are kept in PostgreSQL.
-- Image bytes are stored in S3 on AWS (or the local uploads folder on a laptop).
CREATE TABLE IF NOT EXISTS item_photos (
    id            SERIAL PRIMARY KEY,
    item_id       INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    s3_key        VARCHAR(300) NOT NULL UNIQUE,
    content_type  VARCHAR(50),
    width         INTEGER,
    height        INTEGER,
    bytes         INTEGER,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_item_photos_item_id ON item_photos (item_id);

-- One-time migration of an old single-photo item into the photos table.
INSERT INTO item_photos (item_id, s3_key)
SELECT i.id, i.photo_key
FROM items i
WHERE i.photo_key IS NOT NULL
  AND i.photo_key <> ''
  AND NOT EXISTS (
      SELECT 1 FROM item_photos p WHERE p.item_id = i.id AND p.s3_key = i.photo_key
  );

-- Indexes make filtering by type/category/owner and sorting by newest faster.
CREATE INDEX IF NOT EXISTS idx_items_user_id      ON items (user_id);
CREATE INDEX IF NOT EXISTS idx_items_type         ON items (type);
CREATE INDEX IF NOT EXISTS idx_items_category     ON items (category);
CREATE INDEX IF NOT EXISTS idx_items_created_at   ON items (created_at DESC);
