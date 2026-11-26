# Use Debian slim (glibc) so native bindings for @lancedb/lancedb and better-sqlite3 work cleanly
FROM node:22-bookworm-slim AS builder

WORKDIR /app

# Build tools in case better-sqlite3 falls back to compiling native addon
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 make g++ \
    && rm -rf /var/lib/apt/lists/*

COPY package*.json ./
RUN npm ci

COPY . .
RUN npm run build

# --- Production image ---
FROM node:22-bookworm-slim

WORKDIR /app
ENV NODE_ENV=production

COPY package*.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist

RUN mkdir -p /app/data /app/notes

EXPOSE 3001

CMD ["node", "dist/main.js"]
