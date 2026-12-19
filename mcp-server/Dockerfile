# Remote MCP server image (CSE363 bonus). Runs on the private Compose network only;
# Caddy publishes it at https://<host>/mcp on port 443.
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY src ./src
USER node
EXPOSE 3001
CMD ["node", "src/server.js"]
