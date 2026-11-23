# sim-server against a local mapper-server (feed-mapper/crates/mapper-server: make up).
# The dev mapping key is mapper-server's docker-compose default.

SIM_API_KEY ?= dev-mapping-key-0001
SIM_TARGET ?= http://localhost:8081
SIM_STATE_DIR ?= ../state
export SIM_API_KEY SIM_TARGET SIM_STATE_DIR

.PHONY: run build test e2e vet

run:
	go run ./cmd/sim-server

build:
	go build -o bin/sim-server ./cmd/sim-server

test:
	go test ./...

# The protocol check against the running mapper-server (approves its devices with the dev admin key).
e2e:
	go test -tags e2e -count=1 -v ./e2e/

vet:
	gofmt -l . && go vet ./... && go vet -tags e2e ./...
