# ConvoCX Astryx frontend (CON-832) — static PWA shell build
# Served by nginx; Sw/offline shell assets are copied into the image root.
FROM node:22-alpine AS builder
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci --ignore-scripts
COPY tsconfig.json vite.config.ts vite.widget.config.ts vitest.config.ts index.html ./
COPY public/ ./public/
COPY src/ ./src/
# Token sync runs as part of `npm run build` (prebuild) — brand.json is the
# single source of truth and the generated files must be up to date.
COPY scripts/build-tokens.mjs ./scripts/build-tokens.mjs
RUN npm run build

FROM nginx:1.27-alpine
COPY --from=builder /app/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]