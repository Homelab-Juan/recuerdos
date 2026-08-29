FROM node:26.3.1-alpine3.23 AS build

WORKDIR /build

ENV CI=1 \
    EXPO_NO_TELEMETRY=1 \
    NPM_CONFIG_UPDATE_NOTIFIER=false

# Install deps first for better layer caching.
COPY package.json package-lock.json ./
# The root postinstall runs before the rest of the source tree is copied.
# Copy its build-tool patch up front so npm ci can execute it successfully.
COPY scripts/patch-expo-worker-chunks.js ./scripts/patch-expo-worker-chunks.js
RUN npm ci --no-audit --no-fund

# Copy the entire source tree in one layer. .dockerignore filters out
# everything that isn't needed (node_modules, dist, .git, .expo, etc.).
# This avoids BuildKit per-file cache-key failures for optional config
# files that may not always be present in every CI context.
COPY . .

ARG EXPO_PUBLIC_CONVEX_URL
ARG EXPO_PUBLIC_CONVEX_SITE_URL
ENV EXPO_PUBLIC_CONVEX_URL=${EXPO_PUBLIC_CONVEX_URL} \
    EXPO_PUBLIC_CONVEX_SITE_URL=${EXPO_PUBLIC_CONVEX_SITE_URL}

RUN npx expo export --platform web --output-dir dist

FROM nginxinc/nginx-unprivileged:1.31.2-alpine3.23-perl AS runtime

RUN rm -f /etc/nginx/conf.d/default.conf

COPY --from=build /build/nginx.conf /etc/nginx/conf.d/default.conf

COPY --from=build /build/dist /usr/share/nginx/html

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
    CMD wget -q -O- http://127.0.0.1:8080/healthz >/dev/null 2>&1 || exit 1
