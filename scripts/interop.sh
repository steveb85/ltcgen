#!/usr/bin/env bash
# Differential interoperability tests against x42/ltc-tools (optional oracle).
# Skips cleanly when ltcgen/ltcdump are not installed. See docs/INTEROP.md.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
node scripts/interop.mjs
