# Recuerdos single-binary image: web build embedded in the Go server.
# Build: docker build -t ghcr.io/homelab-juan/recuerdos-web:<tag> .
# (Works with any Docker-compatible builder, e.g. kiri/docker/podman.)
# Base images are digest-pinned (M10.10): refresh deliberately, with CI green.

# --- web ---
FROM node:24-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8 AS web
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ ./
RUN npm run build

# --- server (embeds web/dist via server/internal/static/dist) ---
FROM golang:1.27-bookworm@sha256:d4287285014a0f2664e06158c254c19ac707abbdc2120e66cf6a5b6b6d29ed8f AS server
WORKDIR /src
COPY server/ ./server/
COPY --from=web /web/dist ./web/dist
RUN mkdir -p server/internal/static/dist \
 && cp -R web/dist/. server/internal/static/dist/
WORKDIR /src/server
RUN CGO_ENABLED=0 go build -trimpath -o /out/recuerdos ./cmd/recuerdos

# --- runtime ---
FROM gcr.io/distroless/static-debian12:nonroot@sha256:afa5c872c891853ca7fcf1f12c3edb23f7eeef36189728842dd51042ff57f7ab
COPY --from=server /out/recuerdos /recuerdos
EXPOSE 8080
ENTRYPOINT ["/recuerdos"]
