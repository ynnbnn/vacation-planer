# Ferien- und Überzeitplaner – SAP CAP (Node.js) with SQLite
FROM node:22.23.4-alpine

ENV NODE_ENV=production \
    TZ=Europe/Zurich \
    PORT=4004 \
    NODE_OPTIONS=--disable-warning=ExperimentalWarning

WORKDIR /app

# Dependencies first for better layer caching (runtime dependencies only)
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force

# Application sources (see .dockerignore for what is excluded)
COPY server.js ./
COPY _i18n ./_i18n
COPY db ./db
COPY srv ./srv
COPY app ./app

# Persistent SQLite database lives in a volume
RUN mkdir -p /app/data && chown -R node:node /app/data
VOLUME ["/app/data"]

USER node
EXPOSE 4004

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:4004/health || exit 1

CMD ["node_modules/.bin/cds-serve"]
