#!/bin/sh
set -eu
exec "$(dirname "$0")/../node_modules/.bin/tsrs-lint" "$@" --runExternalCode
