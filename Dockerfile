FROM node:22-alpine AS build

WORKDIR /build

ENV CI=1 \
    EXPO_NO_TELEMETRY=1 \
    NPM_CONFIG_UPDATE_NOTIFIER=false

# Install deps first for better layer caching.
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

# Copy the rest of the source. Only files that exist are listed; missing
# entries below are intentional and skipped at runtime by Metro.
COPY app.json ./
COPY tsconfig.json ./
COPY metro.config.js ./
COPY global.css ./
COPY postcss.config.mjs ./
COPY nativewind-env.d.ts ./
COPY expo-env.d.ts ./
COPY .npmrc* ./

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

COPY --from=build /build/dist /usr/share/nginx/html

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
    CMD wget -q -O- http://127.0.0.1:8080/healthz >/dev/null 2>&1 || exit 1
