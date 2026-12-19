#!/usr/bin/env bash
# Convenience wrapper: run the read-only AWS evidence script from the repository root.
#   bash aws-check.sh            (reads project cse363 resources; see scripts/aws-check.sh)
exec bash "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/scripts/aws-check.sh" "$@"
