# Campus Lost & Found - application image (student-authored, multi-stage).
#
# Stage 1 builds the React frontend into static files.
# Stage 2 installs only the backend's production dependencies.
# Stage 3 is the small runtime image: Node + Express API + the built React files.
# Build tools and frontend source never reach the final image (smaller and safer).

# ---------- Stage 1: build the React frontend ----------
FROM node:22-alpine AS frontend-build
WORKDIR /build/frontend
# Copy only package files first: Docker caches this layer, so "npm ci" is
# skipped on rebuilds where only source code changed (dependency caching).
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

# ---------- Stage 2: backend production dependencies ----------
FROM node:22-alpine AS backend-deps
WORKDIR /build/backend
COPY backend/package.json backend/package-lock.json ./
RUN npm ci --omit=dev

# ---------- Stage 3: runtime image ----------
FROM node:22-alpine AS runtime
ENV NODE_ENV=production \
    PORT=3000 \
    STATIC_DIR=/app/public
WORKDIR /app

COPY --from=backend-deps --chown=node:node /build/backend/node_modules ./node_modules
COPY --chown=node:node backend/package.json backend/healthcheck.js ./
COPY --chown=node:node backend/src ./src
COPY --chown=node:node backend/db ./db
COPY --from=frontend-build --chown=node:node /build/frontend/dist ./public

# Writable folder for the local photo fallback (used only when S3_BUCKET is empty).
RUN mkdir -p /app/uploads && chown node:node /app/uploads

# Run as the unprivileged "node" user that ships with the official image (non-root execution).
USER node

EXPOSE 3000

# Docker marks the container "healthy" only when /api/health answers 200,
# which in turn requires a working database connection.
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "healthcheck.js"]

CMD ["node", "src/server.js"]
