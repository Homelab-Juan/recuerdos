FROM node:22-alpine AS build

WORKDIR /app

ENV CI=1 \
    EXPO_NO_TELEMETRY=1 \
    NPM_CONFIG_UPDATE_NOTIFIER=false \
    NODE_ENV=production

COPY package.json package-lock.json ./
COPY .npmrc* ./

RUN npm ci --no-audit --no-fund

COPY app.json app.json.bak 2>/dev/null || true
COPY app.json app.json
COPY tsconfig.json tsconfig.json
COPY metro.config.js metro.config.js
COPY babel.config.js babel.config.js 2>/dev/null || true
COPY global.css global.css 2>/dev/null || true
COPY postcss.config.mjs postcss.config.mjs 2>/dev/null || true
COPY nativewind-env.d.ts nativewind-env.d.ts 2>/dev/null || true
COPY expo-env.d.ts expo-env.d.ts 2>/dev/null || true
COPY tailwind.config.* tailwind.config.js 2>/dev/null || true
COPY index.ts index.ts 2>/dev/null || true
COPY index.web.ts index.web.ts 2>/dev/null || true

COPY assets assets
COPY components components
COPY convex convex
COPY domains domains
COPY hooks hooks
COPY i18n i18n
COPY lib lib
COPY ui ui
COPY utils utils
COPY app app

ARG EXPO_PUBLIC_CONVEX_URL
ARG EXPO_PUBLIC_CONVEX_SITE_URL
ENV EXPO_PUBLIC_CONVEX_URL=${EXPO_PUBLIC_CONVEX_URL} \
    EXPO_PUBLIC_CONVEX_SITE_URL=${EXPO_PUBLIC_CONVEX_SITE_URL}

RUN npx expo export --platform web --output-dir dist

FROM nginxinc/nginx-unprivileged:1.29-alpine AS runtime

RUN rm -f /etc/nginx/conf.d/default.conf

COPY nginx.conf /etc/nginx/conf.d/default.conf

COPY --from=build /app/dist /usr/share/nginx/html

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
    CMD wget -q -O- http://127.0.0.1:8080/healthz >/dev/null 2>&1 || exit 1
