# feed-mapper-sim-server: the simulator's server, static Go binary on distroless.
# State (sites, users, devices and their tokens, runs) is kept in SIM_STATE_DIR:
# mount a volume at /state.
FROM golang:1.25-alpine AS builder

WORKDIR /src

COPY go.mod go.sum ./
RUN go mod download

COPY . .
# VERSION and REVISION (the short commit) go into the binary (GET /sim/v1/version, the start log).
ARG VERSION=dev
ARG REVISION=dev
RUN CGO_ENABLED=0 go build -trimpath \
      -ldflags="-s -w -X feed-mapper-sim/internal/version.Version=${VERSION} -X feed-mapper-sim/internal/version.Commit=${REVISION}" \
      -o /out/sim-server ./cmd/sim-server \
    && mkdir -p /out/state

FROM gcr.io/distroless/static-debian12:nonroot

ARG VERSION=dev
ARG REVISION=dev
LABEL org.opencontainers.image.title="feed-mapper-sim-server" \
      org.opencontainers.image.version="$VERSION" \
      org.opencontainers.image.revision="$REVISION" \
      org.opencontainers.image.source="https://github.com/PodcoInc/feed-mapper-sim"

COPY --from=builder /out/sim-server /usr/local/bin/sim-server
# nonroot is uid 65532; an empty volume mounted here takes this ownership
COPY --from=builder --chown=65532:65532 /out/state /state

# Listening on all interfaces requires SIM_AUTH=on (with SIM_USERS); the
# server refuses to start otherwise. SIM_API_KEY and SIM_TARGET come from
# the deployment.
ENV SIM_LISTEN=0.0.0.0:8090 \
    SIM_STATE_DIR=/state

EXPOSE 8090
VOLUME ["/state"]

ENTRYPOINT ["/usr/local/bin/sim-server"]
