# Simulator images (sim-server/Dockerfile, sim-web/Dockerfile). The tag is the
# version plus the short commit, e.g. 0.1.0-9aea838; a dirty tree gets -dirty.
# Both images carry it: labels (org.opencontainers.image.version / .revision),
# sim-server's GET /sim/v1/version, and sim-web's sidebar.
#
#   make image                         both images for the VM (linux/amd64), loaded locally
#   make image PLATFORM=linux/arm64    natively on an Apple-silicon Mac
#   make server-image / web-image      one of them
#   make version                       the tag an image built now gets
#   make push                          log in (.env) and push both to Docker Hub
#
# push logs in with DOCKER_HUB_USER and DOCKER_HUB_TOKEN from .env (copy
# .env.example; .env is not committed).

-include .env

DOCKER_HUB_USER ?= chonginng
SERVER_IMAGE := $(DOCKER_HUB_USER)/feed-simulator-server
WEB_IMAGE := $(DOCKER_HUB_USER)/feed-simulator-portal
VERSION ?= $(shell node -p "require('./sim-web/package.json').version")
SHA := $(shell git rev-parse --short HEAD)$(shell git diff --quiet HEAD -- || echo -dirty)
TAG ?= $(VERSION)-$(SHA)
PLATFORM ?= linux/amd64
BUILD = docker buildx build --platform $(PLATFORM) --build-arg VERSION=$(VERSION) --build-arg REVISION=$(SHA)

.PHONY: help image server-image web-image push login version

help:
	@echo "make image [PLATFORM=linux/arm64]  -> $(SERVER_IMAGE):$(TAG), $(WEB_IMAGE):$(TAG) (local only)"
	@echo "make server-image / web-image      -> one of them"
	@echo "make version                       -> the tag an image built now gets ($(TAG))"
	@echo "make login                         -> docker login with DOCKER_HUB_USER / DOCKER_HUB_TOKEN from .env"
	@echo "make push                          -> log in, then build and push both to Docker Hub"

image: server-image web-image

server-image:
	$(BUILD) --tag $(SERVER_IMAGE):$(TAG) --load sim-server

web-image:
	$(BUILD) --tag $(WEB_IMAGE):$(TAG) --load sim-web

version:
	@echo $(TAG)

login:
	@if [ -z "$(DOCKER_HUB_TOKEN)" ]; then \
		echo "Error: DOCKER_HUB_TOKEN not set"; \
		echo "Copy .env.example to .env and put your Docker Hub token in it:"; \
		echo "  DOCKER_HUB_USER=chonginng"; \
		echo "  DOCKER_HUB_TOKEN=your-token"; \
		exit 1; \
	fi
	@echo "Logging in to Docker Hub as $(DOCKER_HUB_USER)..."
	@echo "$(DOCKER_HUB_TOKEN)" | docker login -u $(DOCKER_HUB_USER) --password-stdin

push: login
	$(BUILD) --tag $(SERVER_IMAGE):$(TAG) --push sim-server
	$(BUILD) --tag $(WEB_IMAGE):$(TAG) --push sim-web
