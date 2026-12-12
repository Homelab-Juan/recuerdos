# Recuerdos single-binary image: web build embedded in the Go server.
# Build: docker build -t ghcr.io/moto999999/recuerdos-web:<tag> .
# (Works with any Docker-compatible builder, e.g. kiri/docker/podman.)

# --- web ---
FROM node:24-bookworm-slim AS web
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ ./
RUN npm run build

# --- server (embeds web/dist via server/internal/static/dist) ---
FROM golang:1.27-bookworm AS server
WORKDIR /src
COPY server/ ./server/
COPY --from=web /web/dist ./web/dist
RUN mkdir -p server/internal/static/dist \
 && cp -R web/dist/. server/internal/static/dist/
WORKDIR /src/server
RUN CGO_ENABLED=0 go build -trimpath -o /out/recuerdos ./cmd/recuerdos

# --- runtime ---
FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=server /out/recuerdos /recuerdos
EXPOSE 8080
ENTRYPOINT ["/recuerdos"]
