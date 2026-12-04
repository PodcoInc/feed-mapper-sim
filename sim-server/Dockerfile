# feed-mapper-sim-server: the simulator's server, static Go binary on distroless.
# State (sites, users, devices and their tokens, runs) is kept in SIM_STATE_DIR:
# mount a volume at /state.
FROM golang:1.25-alpine AS builder

WORKDIR /src

COPY go.mod go.sum ./
RUN go mod download

COPY . .
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/sim-server ./cmd/sim-server \
    && mkdir -p /out/state

FROM gcr.io/distroless/static-debian12:nonroot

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
