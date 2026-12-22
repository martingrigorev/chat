FROM node:22-alpine AS builder

WORKDIR /app

# Build tools required for native better-sqlite3 compilation
RUN apk add --no-cache python3 make g++

COPY package.json package-lock.json* bun.lock* ./
RUN npm install --legacy-peer-deps

COPY . .
RUN node scripts/generate-icons.mjs && npm run build

# ---- Production Runtime ----
FROM node:22-alpine AS runner

WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000
ENV DATA_DIR=/data
ENV PUID=1000
ENV PGID=1000

RUN apk add --no-cache libstdc++ tzdata su-exec

COPY --from=builder /app/package.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/public ./public
COPY docker-entrypoint.sh /docker-entrypoint.sh

RUN sed -i 's/\r$//' /docker-entrypoint.sh \
    && chmod +x /docker-entrypoint.sh \
    && mkdir -p /data/db /data/uploads/images /data/uploads/voice /data/uploads/video /data/uploads/files /data/uploads/avatars /data/cache/thumbnails /data/cache/temp /data/cache/downloads

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1

ENTRYPOINT ["/docker-entrypoint.sh"]
CMD ["node", "dist/server.mjs"]
