#!/bin/sh
set -eu
exec node_modules/.bin/tsrs-lint "$@" --runExternalCode
