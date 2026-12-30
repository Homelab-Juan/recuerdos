.PHONY: help web-install web-dev web-build web-typecheck web-lint web-test \
	server-build server-test server-vet server-run check cross static-sync \
	poc-e2e auth-e2e finance-e2e offline-finance-e2e credit-e2e commitments-e2e \
	health-e2e shell-e2e chat-e2e litestream-poc docs-check

help: ## Show available targets
	@grep -E '^[a-z0-9-]+:.*?## ' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "}; {printf "  %-16s %s\n", $$1, $$2}'

# --- Web (web/) ---
web-install: ## Install web dependencies (pinned, from lockfile)
	cd web && npm ci

web-dev: ## Start Vite dev server (proxies /api to Go on :8080)
	cd web && npm run dev

web-build: ## Typecheck + production build of the web app into web/dist
	cd web && npm run build

web-typecheck: ## TypeScript check only
	cd web && npm run typecheck

web-lint: ## Lint web sources
	cd web && npm run lint

web-test: ## Run web unit tests
	cd web && npm test

static-sync: ## Copy web/dist into the Go embed dir (server/internal/static/dist)
	rm -rf server/internal/static/dist
	mkdir -p server/internal/static/dist
	cp -R web/dist/. server/internal/static/dist/
	touch server/internal/static/dist/.gitkeep

# --- Server (server/) ---
server-build: ## Build the Go server (CGO-free) into server/bin/recuerdos
	cd server && CGO_ENABLED=0 go build -o bin/recuerdos ./cmd/recuerdos

server-test: ## Run Go tests
	cd server && CGO_ENABLED=0 go test ./...

server-vet: ## go vet
	cd server && go vet ./...

server-run: ## Run the Go server locally with a throwaway dev data dir
	cd server && CGO_ENABLED=0 go run ./cmd/recuerdos

# --- Cross-platform CGO-free builds (linux/amd64 + linux/arm64) ---
cross: ## Build CGO_ENABLED=0 binaries for linux/amd64 and linux/arm64
	cd server && CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -o bin/recuerdos-linux-amd64 ./cmd/recuerdos
	cd server && CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go build -o bin/recuerdos-linux-arm64 ./cmd/recuerdos

poc-e2e: ## Slice-2 browser PoC: build+embed+serve, then Playwright (system Chrome)
	./web/e2e/run-e2e.sh

auth-e2e: ## M6 auth e2e: CLI bootstrap + serve (APP_ENV=test), then Playwright auth spec
	./web/e2e/run-auth-e2e.sh

finance-e2e: ## M7 finance e2e: CLI bootstrap + serve (APP_ENV=test), then Playwright finance spec
	./web/e2e/run-finance-e2e.sh

credit-e2e: ## M11 credit e2e: CLI bootstrap + serve (APP_ENV=test), then Playwright credit spec
	./web/e2e/run-credit-e2e.sh

commitments-e2e: ## M12 commitments e2e: CLI bootstrap + serve (APP_ENV=test), then Playwright commitments spec
	./web/e2e/run-commitments-e2e.sh

health-e2e: ## M10.9 health e2e: CLI bootstrap + serve (APP_ENV=test), then Playwright health spec
	./web/e2e/run-health-e2e.sh

shell-e2e: ## Shell/navigation e2e: CLI bootstrap + serve (APP_ENV=test), then Playwright shell spec
	./web/e2e/run-shell-e2e.sh

chat-e2e: ## M1b chat e2e: CLI bootstrap + hermetic stub tool-loop provider + serve, then Playwright chat spec
	./web/e2e/run-chat-e2e.sh

training-e2e: ## Training e2e (walker-audit emulations): CLI bootstrap + serve (APP_ENV=test), then Playwright training spec
	./web/e2e/run-training-e2e.sh

offline-finance-e2e: ## M9 offline finance e2e: CLI bootstrap + serve (APP_ENV=test), then Playwright offline spec
	./web/e2e/run-offline-finance-e2e.sh

litestream-poc: ## Slice-3 Litestream backup/restore demonstrator (local only)
	./scripts/litestream-poc.sh

check: web-typecheck web-lint web-test web-build server-vet server-test docs-check ## Full local check suite

docs-check: ## Validate internal Markdown links/anchors (stdlib Python, no deps)
	python3 scripts/check_docs.py
