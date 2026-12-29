# QueryGuard in a container. compose.yaml runs it behind a web server that takes care of
# HTTPS, which phones insist on. docs/operations.md explains both.

# ---- the pages ----
FROM node:26-slim AS pages
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build:web

# ---- the server ----
FROM node:26-slim
WORKDIR /app
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    QG_DB=/data/queryguard.db \
    QG_BACKUPS=/data/backups
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY apps/api apps/api
COPY apps/web/src/shared apps/web/src/shared
COPY packages packages
COPY circuits circuits
COPY scripts scripts
COPY --from=pages /app/apps/web/dist apps/web/dist
RUN mkdir -p /data circuits/build && chown -R node:node /data circuits
USER node

# What has to outlast the container: the database with its backups, and the keys that answers
# are checked with.
VOLUME ["/data", "/app/circuits/build"]
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=15m \
    CMD ["node", "-e", "fetch('http://127.0.0.1:3000/api/ready').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]

# The first start makes this server's own keys, which takes a few minutes. Later ones find them.
CMD ["sh", "-c", "node scripts/build.ts && exec node --disable-warning=ExperimentalWarning apps/api/src/main.ts"]
