# Simulator images (sim-server/Dockerfile, sim-web/Dockerfile). The tag is the
# version plus the short commit, e.g. 0.1.0-9aea838; a dirty tree gets -dirty.
#
#   make image                         both images for the VM (linux/amd64), loaded locally
#   make image PLATFORM=linux/arm64    natively on an Apple-silicon Mac
#   make server-image / web-image      one of them
#   make push                          build and push both to Docker Hub (docker login first)

DOCKER_HUB_USER ?= chonginng
SERVER_IMAGE := $(DOCKER_HUB_USER)/feed-mapper-sim-server
WEB_IMAGE := $(DOCKER_HUB_USER)/feed-mapper-sim-web
VERSION ?= $(shell node -p "require('./sim-web/package.json').version")
SHA := $(shell git rev-parse --short HEAD)$(shell git diff --quiet HEAD -- || echo -dirty)
TAG ?= $(VERSION)-$(SHA)
PLATFORM ?= linux/amd64

.PHONY: help image server-image web-image push

help:
	@echo "make image [PLATFORM=linux/arm64]  -> $(SERVER_IMAGE):$(TAG), $(WEB_IMAGE):$(TAG) (local only)"
	@echo "make push                          -> push both to Docker Hub"

image: server-image web-image

server-image:
	docker buildx build --platform $(PLATFORM) --tag $(SERVER_IMAGE):$(TAG) --load sim-server

web-image:
	docker buildx build --platform $(PLATFORM) --tag $(WEB_IMAGE):$(TAG) --load sim-web

push:
	docker buildx build --platform $(PLATFORM) --tag $(SERVER_IMAGE):$(TAG) --push sim-server
	docker buildx build --platform $(PLATFORM) --tag $(WEB_IMAGE):$(TAG) --push sim-web
