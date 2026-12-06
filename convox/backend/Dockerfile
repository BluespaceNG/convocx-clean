FROM node:20-alpine AS builder
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci --ignore-scripts
COPY tsconfig.json ./
COPY src/ ./src/
RUN npm run build && cp src/db/migrations/*.sql dist/db/migrations/

FROM node:20-alpine
WORKDIR /app
RUN addgroup -g 1001 convox && adduser -u 1001 -G convox -s /bin/sh -D convox
RUN apk add --no-cache docker-cli docker-cli-compose
COPY package.json package-lock.json* ./
RUN npm ci --omit=dev --ignore-scripts
COPY --from=builder /app/dist ./dist
COPY docker-entrypoint.sh /usr/local/bin/
RUN chmod +x /usr/local/bin/docker-entrypoint.sh
EXPOSE 3001
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD wget -qO- http://127.0.0.1:3001/api/health/live || exit 1
ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]
