#!/usr/bin/env bash
# The project's checks, run by the CI before building the images.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
npm ci --no-audit --no-fund
npm run typecheck
npm test
