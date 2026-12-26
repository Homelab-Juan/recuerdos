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

# --- pinned Speediance capability binaries ---
FROM golang:1.27-bookworm@sha256:d4287285014a0f2664e06158c254c19ac707abbdc2120e66cf6a5b6b6d29ed8f AS cli-artifacts
WORKDIR /src/tools/speediance-cli
ARG SPEEDIANCE_CLI_REVISION=a4b5ed2f219f863145c590563d56765b6a052763
COPY tools/speediance-cli/ ./
RUN test "$(cat RECORDER_SOURCE_REVISION)" = "${SPEEDIANCE_CLI_REVISION}"
RUN CGO_ENABLED=0 go build -trimpath -buildvcs=false -ldflags='-s -w' -tags recuerdos_readonly -o /out/speediance-sync ./cmd/speediance-cli \
 && CGO_ENABLED=0 go build -trimpath -buildvcs=false -ldflags='-s -w' -o /out/recuerdos-provision ./cmd/recuerdos-provision \
 && CGO_ENABLED=0 go build -trimpath -buildvcs=false -ldflags='-s -w' -o /out/recuerdos-publish ./cmd/recuerdos-publish \
 && cd /out && sha256sum --check /src/tools/speediance-cli/RECORDER_BINARIES.sha256
RUN cd /out && sha256sum speediance-sync recuerdos-provision recuerdos-publish > /tmp/speediance-binaries.sha256

FROM scratch AS cli-artifact-export
COPY --from=cli-artifacts /out/speediance-sync /
COPY --from=cli-artifacts /out/recuerdos-provision /
COPY --from=cli-artifacts /out/recuerdos-publish /
COPY --from=cli-artifacts /tmp/speediance-binaries.sha256 /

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
COPY --from=cli-artifacts /out/speediance-sync /usr/local/bin/speediance-sync
COPY --from=cli-artifacts /out/recuerdos-provision /usr/local/bin/recuerdos-provision
COPY --from=cli-artifacts /out/recuerdos-publish /usr/local/bin/recuerdos-publish
EXPOSE 8080
ENTRYPOINT ["/recuerdos"]
