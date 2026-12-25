#!/usr/bin/env bash
set -euo pipefail

# Tinkertelling — Single-Command Code Cleaning & Quality Pipeline
# Usage:
#   ./scripts/code_quality.sh          # Auto-clean + auto-format + check + test + build
#   ./scripts/code_quality.sh --check  # Read-only verification (no file mutations)

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

CHECK_ONLY=0
if [[ "${1:-}" == "--check" ]]; then
	CHECK_ONLY=1
elif [[ $# -gt 0 ]]; then
	echo "Usage: ./scripts/code_quality.sh [--check]" >&2
	exit 1
fi

step() {
	printf '\n==> %s\n' "$1"
}

if [[ "$CHECK_ONLY" -eq 0 ]]; then
	step "1/5 Cleaning empty directories under src/ and tests/"
	find src tests -type d -empty -print -delete

	step "2/5 Formatting code with Prettier (npm run format && npm run format:check)"
	npm run format
	npm run format:check
else
	step "1/5 Verifying zero empty directories under src/ and tests/"
	EMPTY_DIRS="$(find src tests -type d -empty)"
	if [[ -n "$EMPTY_DIRS" ]]; then
		printf 'Empty directories found:\n%s\n' "$EMPTY_DIRS" >&2
		exit 1
	fi

	step "2/5 Checking Prettier formatting (npm run format:check)"
	npm run format:check
fi

step "3/5 Running SvelteKit sync, strict svelte-check & Knip dead-code scan (npm run check)"
npm run check

step "4/5 Running 3-layer AST boundary, orphan-route & seek-determinism suite (npm test)"
npm test

step "5/5 Running static production build & prerender crawl (npm run build)"
npm run build

printf '\n✓ All code cleaning & quality gates passed.\n'
