#!/usr/bin/env bash
# HERDR-ADR-0019
set -euo pipefail
node --test test/tools/scripts/tag-release.node-test.ts
