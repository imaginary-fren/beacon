.PHONY: dev build lint typecheck docker-build docker-push clean cap-sync cap-ios cap-android

IMAGE ?= $(shell awk '/^image:/ {print $$2}' beacon/config.yaml)
TAG   ?= $(shell awk '/^version:/ {gsub(/"/, "", $$2); print $$2}' beacon/config.yaml)

## Development server
dev:
	npm run dev

## Production build
build:
	npm run build

## Lint (add eslint when configured)
lint:
	@echo "No linter configured yet"

## TypeScript type-check (no emit)
typecheck:
	npx tsc --noEmit

## Build Docker image locally
docker-build:
	docker buildx build \
		--platform linux/amd64 \
		--tag $(IMAGE):$(TAG) \
		--tag $(IMAGE):latest \
		--load \
		beacon/

## Push Docker image to GHCR
docker-push:
	IMAGE_NAME="$(IMAGE)" bash scripts/publish-addon-image.sh "$(TAG)"

## Sync web build to native platforms
cap-sync:
	npm run cap:sync

## Open iOS project in Xcode
cap-ios:
	npm run cap:ios

## Open Android project in Android Studio
cap-android:
	npm run cap:android

## Remove build artifacts
clean:
	rm -rf dist node_modules
